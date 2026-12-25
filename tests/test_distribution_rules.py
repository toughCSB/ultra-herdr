"""Distribution rules shared by the manager and the standalone device probe."""
import base64
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import device
import fleet_status
import ultra


class DistributionRulesTests(unittest.TestCase):
    def test_shared_targets_and_managed_paths_match_each_bundle(self):
        for name in ('Mac', 'SV', 'HOME'):
            files = ultra.bundle(name, source='development')['files']
            for helper in device.SHARED_TARGETS:
                source = ROOT / 'src/shared' / helper
                if source.exists():
                    for path in device.shared_targets(helper, files):
                        self.assertTrue(device.allowed(path), path)
                        self.assertEqual(base64.b64decode(files[path]), source.read_bytes(), path)
            self.assertEqual(set(device.managed_mods(files)),
                             set(device.MODS) | set(device.OVERLAY_MODS) | set(device.POWER_MODS) |
                             ({'skillshare'} if name in ('Mac', 'SV') else set()))
            self.assertEqual(set(files), set(ultra.file_hashes(files)))

    def test_allowlist_stays_independent_of_distribution_rules(self):
        for path in (*device.POWER_PROTECTED, *device.SHARED_TARGETS['nova.js']):
            self.assertTrue(device.allowed(path), path)
        for path in ('../mods/ultra-tools/main.js', 'mods/skillshare/jobs.js',
                     'mods/ultra-tools/main.test.mjs', 'mods/ultra-tools/evil/extra.js'):
            self.assertFalse(device.allowed(path), path)

    def test_installed_check_markers_preserve_old_bundle_behavior(self):
        marker = device.POWER_INSTALLED_MARKERS['git-panel']
        self.assertNotIn('git-panel', device.managed_mods([marker]))
        self.assertIn('git-panel', device.managed_mods([marker], installed=True))
        self.assertIn('git-panel', device.managed_mods(['mods/git-panel/main.js']))

    def test_fleet_routes_keep_status_fallback_separate_from_deployment(self):
        configs = {
            'Mac': {'core_id': 'mac'},
            'SV': {'core_id': 'sv'},
            'HOME': {'core_id': 'home', 'ssh_host': 'home'},
        }
        ssh = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', 'home', 'hc exec -i python -']
        self.assertEqual(fleet_status.routes('Mac', {'sv': 'sv'}, configs),
                         {'SV': device.core_exec('sv', ['python', '-']), 'HOME': ssh})
        self.assertEqual(fleet_status.routes('SV', {'mac': 'mac'}, configs),
                         {'Mac': device.core_exec('mac', ['python3', '-']),
                          'HOME': device.core_exec('mac', ssh)})
        self.assertEqual(fleet_status.routes('SV', {}, configs), {})


if __name__ == '__main__':
    unittest.main()
