import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import configure
import ultra

spec = importlib.util.spec_from_file_location('public_provider_snapshot', ROOT / 'src/mods/ultra-tools/provider_snapshot.py')
provider = importlib.util.module_from_spec(spec)
spec.loader.exec_module(provider)


class PublicSetupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'devices.json').write_bytes((ROOT / 'devices.json').read_bytes())

    def test_idle_core_and_duplicate_profile(self):
        status = json.dumps({'core': {'id': 'idle-core'}, 'live': 0})
        with patch.object(configure, 'run', side_effect=[status, str(self.root)] * 2):
            configure.configure('HOME', root=self.root)
            with self.assertRaisesRegex(ValueError, 'already has a profile'):
                configure.configure('SV', root=self.root)
        values = json.loads((self.root / '.state/devices.local.json').read_text(encoding='utf-8'))
        self.assertEqual(list(values), ['HOME'])
        self.assertEqual(values['HOME']['core_id'], 'idle-core')

    def test_unregistered_profile_never_starts_transport(self):
        examples = json.loads((self.root / 'devices.json').read_text())
        self.assertEqual(set(examples), {'Mac', 'SV', 'HOME'})
        for name, config in examples.items():
            self.assertFalse(ultra.configured(config))
            request = {'core_id': config['core_id'], 'app_home': config['app_home']}
            with patch.object(ultra, 'ROOT', self.root), patch.object(ultra.subprocess, 'run') as run:
                with self.assertRaisesRegex(RuntimeError, 'not configured'):
                    ultra.transport(name, request)
                run.assert_not_called()

    def test_configure_registers_only_requested_profile_and_checks_existing_core(self):
        with patch.object(configure, 'probe', return_value=('test-core', '/test/app')) as probe:
            configure.configure('SV', 'core', 'sv', root=self.root)
            probe.assert_called_once_with('core', 'sv')
        local = self.root / '.state/devices.local.json'
        values = json.loads(local.read_text())
        self.assertEqual(set(values), {'SV'})
        self.assertEqual(values['SV']['machine'], 'sv')
        self.assertEqual(ultra.effective_devices(self.root, json.loads((self.root / 'devices.json').read_text()))['SV']['core_id'], 'test-core')
        with patch.object(configure, 'probe', side_effect=RuntimeError('unreachable')):
            with self.assertRaisesRegex(RuntimeError, 'unreachable'):
                configure.configure('HOME', 'ssh-core', 'home', root=self.root)
        self.assertEqual(set(json.loads(local.read_text())), {'SV'})

    def test_codex_needs_one_local_email_and_has_no_other_account_fallback(self):
        home = self.root
        self.assertIsNone(provider.selection_digest(home))
        self.assertFalse(provider.selected('chosen@example.invalid', provider.selection_digest(home)))
        path = home / '.config/herdr-app/ultra-codex-account.txt'
        path.parent.mkdir(parents=True)
        path.write_text('Chosen@Example.invalid\n')
        wanted = provider.selection_digest(home)
        self.assertTrue(provider.selected('chosen@example.invalid', wanted))
        self.assertFalse(provider.selected('other@example.invalid', wanted))
        path.write_text('chosen@example.invalid\nother@example.invalid\n')
        self.assertIsNone(provider.selection_digest(home))


if __name__ == '__main__':
    unittest.main()
