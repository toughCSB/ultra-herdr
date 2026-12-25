import base64
import copy
import hashlib
import io
import json
import os
from contextlib import redirect_stdout
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import device
import ultra
import release_artifact


def profile_layout(name):
    return json.loads(ultra.layout_bytes(name, lambda path: (ROOT / path).read_bytes()))


class DeviceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name) / 'app'
        self.home.mkdir()
        self.state = Path(self.temp.name) / 'releases'
        self.desired = ultra.bundle('Mac', source='development')
        self.desired['app_home'] = str(self.home)
        self.keys = {'global': {'cmd-t': 'custom.command'}, 'terminal': {'shift-enter': 'send:custom'},
                     'layout:other': {'x': 'keep'}, device.KEY: {'old-key': 'old-action'}}
        (self.home / 'keys.json').write_text(json.dumps(self.keys, ensure_ascii=False))
        folder = self.home / 'mods/skillshare'
        folder.mkdir(parents=True)
        for name in ('model.js', 'jobs.js', 'channel.js', 'operations.js', 'version.js', 'mod.json'):
            (folder / name).write_text('{}')
        self.original_keys = (self.home / 'keys.json').read_bytes()
        for name in ('settings.json', 'shared.json', 'view.json', 'seen.json', 'data/private.json'):
            p = self.home / name
            p.parent.mkdir(exist_ok=True)
            p.write_text('{"must_preserve":"보관함과 현재 세션"}')
        self.preserved = self.snapshot()
        self.patch = patch.object(device, 'command', side_effect=self.command)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def snapshot(self):
        return {p.relative_to(self.home).as_posix(): p.read_bytes()
                for p in self.home.rglob('*') if p.is_file()}

    def command(self, argv, timeout=25):
        if argv == ['hc', 'server', 'status']:
            return {'code': 0, 'stdout': json.dumps({'core': {'id': self.desired['core_id']}, 'version': 'test'})}
        if argv == ['herdr-app', 'status']:
            return {'code': 0, 'stdout': '{"layout":"ultra-herdr","errors":[]}'}
        return {'code': 0, 'stdout': 'OK', 'stderr': ''}

    def request(self):
        return {**self.desired, 'action': 'apply', 'commit': 'a' * 40,
                'expected': {p: device.fingerprint(self.home, p) for p in self.desired['files']},
                'receipt_hash': device.digest(device.read(self.state / 'installed.json'))}

    def dispatch(self, request):
        return device.dispatch(request, self.home, self.state)

    def test_ultra_theme_choice_survives_apply_without_masking_unrelated_drift(self):
        self.dispatch(self.request())
        path = self.home / device.LAYOUT
        brown = path.read_bytes()
        nova = brown.replace(b'"ultra-brown"', b'"ultra-nova"')
        self.assertNotEqual(nova, brown)
        path.write_bytes(nova)
        expected = self.desired['desired_hashes'][device.LAYOUT]
        self.assertEqual(device.fingerprint(self.home, device.LAYOUT), expected)
        self.dispatch(self.request())
        self.assertEqual(path.read_bytes(), nova)
        for changed in [nova.replace(b'ultra-nova', b'custom'), nova+b' ', nova.replace(b'"root"', b'"other"')]:
            path.write_bytes(changed)
            self.assertNotEqual(device.fingerprint(self.home, device.LAYOUT), expected)

    def test_ray_frame_and_retirement_guard(self):
        self.dispatch(self.request())
        path = self.home / device.LAYOUT
        brown = path.read_bytes()
        ray = device.ray_frame(brown.replace(b'ultra-brown', b'ultra-ray'), True)
        path.write_bytes(ray)
        self.assertIn(b'"veil": 0.28', ray)
        self.assertEqual(device.fingerprint(self.home, device.LAYOUT), self.desired['desired_hashes'][device.LAYOUT])
        self.dispatch(self.request())
        self.assertEqual(path.read_bytes(), ray)
        retired = self.home / device.RETIRED
        retired.write_bytes(b'custom')
        with self.assertRaisesRegex(RuntimeError, 'retired'):
            self.dispatch(self.request())
        self.assertEqual(retired.read_bytes(), b'custom')
        with patch.object(device, 'RED_SHA', device.digest(b'custom')):
            r = self.dispatch(self.request())
            self.assertFalse(retired.exists())
            self.dispatch({**self.request(), 'action':'rollback', 'backup':r['receipt']['backup']})
            self.assertEqual(retired.read_bytes(), b'custom')

    def test_apply_hashes_checks_keys_preservation_and_exact_rollback(self):
        result = self.dispatch(self.request())
        receipt = result['receipt']
        self.assertEqual(receipt['version'], ultra.version())
        self.assertEqual(receipt['files'], self.desired['desired_hashes'])
        self.assertEqual(set(receipt['health']['checks']),
                         set(device.MODS) | set(device.OVERLAY_MODS) | set(device.POWER_MODS) | {'skillshare'})
        keys = json.loads((self.home / 'keys.json').read_text())
        self.assertEqual(keys[device.KEY], self.desired['files']['keys.json'])
        for key in ('global', 'terminal', 'layout:other'):
            self.assertEqual(keys[key], self.keys[key])
        for name, value in self.preserved.items():
            if name != 'keys.json':
                self.assertEqual((self.home / name).read_bytes(), value)
        self.dispatch({'action': 'rollback', 'device': 'Mac', 'core_id': self.desired['core_id'],
                       'app_home': str(self.home), 'backup': receipt['backup']})
        self.assertEqual(self.snapshot(), self.preserved)
        self.assertFalse((self.state / 'installed.json').exists())

    def test_rollback_checks_restored_mods_but_not_removed_entrypoints(self):
        original = self.home / 'mods/ultra-picker/main.js'
        original.parent.mkdir(parents=True)
        original.write_text('export default class PreviousPicker {}')
        receipt = self.dispatch(self.request())['receipt']
        calls = []

        def check_existing(argv, timeout=25):
            if argv[:2] == ['herdr-app', 'check']:
                folder = Path(argv[2])
                self.assertTrue((folder / 'main.js').is_file(), folder.name)
                calls.append(folder.name)
            return self.command(argv, timeout)

        with patch.object(device, 'command', side_effect=check_existing):
            self.dispatch({**self.request(), 'action': 'rollback', 'backup': receipt['backup']})
        self.assertEqual(calls, ['ultra-picker'])
        self.assertEqual(original.read_text(), 'export default class PreviousPicker {}')
        self.assertFalse((self.home / 'mods/ultra-agents/main.js').exists())

    def test_fleet_baseline_and_key_diff_are_per_device(self):
        self.dispatch(self.request())
        raw = (self.home / device.BASELINE).read_bytes()
        fleet = json.loads(raw)
        for name, expected in fleet['devices'].items():
            bundle = ultra.bundle(name, source='development')
            hashes = {**expected['hashes'], device.BASELINE: device.digest(raw)}
            self.assertEqual(bundle['desired_hashes'], hashes)
        record = fleet['devices']['Mac']
        request = dict(name='Mac', app_home=str(self.home), core_id=self.desired['core_id'],
                       version=fleet['version'], keys=record['keys'], hashes=self.desired['desired_hashes'])
        # Only the receipt location is outside the temporary app home.
        with patch.dict('os.environ', {'HERDR_APP_HOME': str(self.home)}), patch.object(Path, 'home', return_value=self.home):
            receipt = self.home / '.local/state/ultra-herdr/releases/installed.json'
            receipt.parent.mkdir(parents=True)
            shutil.copyfile(self.state / 'installed.json', receipt)
            self.assertEqual(device.panel_report(request)['state'], 'APPLIED')
            path = self.home / 'keys.json'
            keys = json.loads(path.read_text())
            keys['global']['ignored'] = 'private'
            path.write_text(json.dumps(keys))
            self.assertEqual(device.panel_report(request)['changes'], [])
            keys[device.KEY]['cmd-d'] = 'send:private'
            path.write_text(json.dumps(keys))
            report = device.panel_report(request)
            self.assertIn({'kind': '동작 변경', 'name': 'cmd-d', 'expected_action': 'ultra-archive.split-right',
                           'actual_action': 'send:'}, report['changes'])
            self.assertNotIn('send:private', str(report))

    def test_prerequisites_do_not_change_managed_file_state_or_imply_a_live_check(self):
        self.dispatch(self.request())
        request = {'paths': list(self.desired['files'])}
        def probe(check=False):
            current = device.inspect(self.home, self.state, dict(request, check=check), {})
            return device.compare_installation('Mac', self.desired, current, check)
        before = probe()
        self.assertEqual((before['state'], before['runtime'], before['loading']), ('APPLIED','active','unchecked'))
        self.assertEqual(before['prerequisites'], 'ok')
        self.assertIsNotNone(before['install_checked_at'])
        self.assertEqual(probe(True)['loading'], 'passed')
        (self.home / 'mods/skillshare/model.js').unlink()
        report = probe()
        self.assertEqual(report['state'], 'APPLIED')
        self.assertTrue(report['layout_active'])
        self.assertEqual(report['app_state'], 'running')
        self.assertEqual(report['runtime'], 'error')
        self.assertEqual(report['prerequisites'], 'missing')
        self.assertEqual(report['missing_required'], ['mods/skillshare/model.js'])
        self.assertEqual(probe(True)['loading'], 'failed')
        self.assertEqual(device.prerequisites(self.home, ultra.bundle('HOME', source='development')['files'])['prerequisites'], 'n/a')
        old = self.snapshot()
        with self.assertRaisesRegex(RuntimeError, 'model.js'):
            self.dispatch(self.request())
        self.assertEqual(old, self.snapshot())

    def test_stale_plan_changes_nothing(self):
        request = self.request()
        (self.home / 'keys.json').write_text('{"layout:ultra-herdr":{"new":"user edit"}}')
        before = self.snapshot()
        with self.assertRaisesRegex(RuntimeError, 'stale'):
            self.dispatch(request)
        self.assertEqual(before, self.snapshot())
        self.assertFalse((self.state / 'backups').exists())

    def test_passive_node_tests_do_not_block_install_and_are_preserved(self):
        test_file = self.home / 'mods/ultra-agents/main.test.mjs'
        test_file.parent.mkdir(parents=True)
        original = b"import {test} from 'node:test'; // existing developer test\n"
        test_file.write_bytes(original)
        request = {'action': 'inspect', 'core_id': self.desired['core_id'],
                   'app_home': str(self.home), 'paths': list(self.desired['files'])}
        self.assertEqual(self.dispatch(request)['extra_files'], [])
        result = self.dispatch(self.request())
        self.assertEqual(test_file.read_bytes(), original)
        self.assertNotIn('mods/ultra-agents/main.test.mjs', result['changed'])
        unexpected = test_file.with_name('unregistered-runtime.js')
        unexpected.write_bytes(b'// unknown runtime module')
        self.assertEqual(self.dispatch(request)['extra_files'], ['mods/ultra-agents/unregistered-runtime.js'])

    def test_unrelated_key_edit_after_plan_is_preserved(self):
        request = self.request()
        keys = copy.deepcopy(self.keys)
        keys['global']['new-user-key'] = 'keep.this'
        (self.home / 'keys.json').write_text(json.dumps(keys))
        self.dispatch(request)
        actual = json.loads((self.home / 'keys.json').read_text())
        self.assertEqual(actual['global'], keys['global'])

    def test_failed_check_restores_every_file_and_no_receipt(self):
        original = self.command
        def failing(argv, timeout=25):
            if argv[:2] == ['herdr-app', 'check'] and argv[-1].endswith('ultra-picker'):
                return {'code': 1, 'stdout': '', 'stderr': 'invalid mod'}
            return original(argv, timeout)
        with patch.object(device, 'command', side_effect=failing):
            with self.assertRaisesRegex(RuntimeError, 'Mod check failed'):
                self.dispatch(self.request())
        self.assertEqual(self.snapshot(), self.preserved)
        self.assertFalse((self.state / 'installed.json').exists())

    def test_failed_write_restores_only_successful_writes(self):
        original = device.atomic
        failed = False
        def failing(path, raw):
            nonlocal failed
            if not failed and path == self.home / 'mods/ultra-picker/main.js':
                failed = True
                raise OSError('simulated disk failure')
            return original(path, raw)
        with patch.object(device, 'atomic', side_effect=failing):
            with self.assertRaisesRegex(OSError, 'disk failure'):
                self.dispatch(self.request())
        self.assertTrue(failed)
        self.assertEqual(self.snapshot(), self.preserved)

    def test_wrong_core_refuses_before_writing(self):
        request = self.request()
        request['core_id'] = 'another-device'
        with self.assertRaisesRegex(RuntimeError, 'identity mismatch'):
            self.dispatch(request)
        self.assertEqual(self.snapshot(), self.preserved)
        self.assertFalse(self.state.exists())

    def test_missing_foreign_pane_is_preserved_and_still_reported(self):
        error = 'mod other.devices: no mod folder ~/.config/herdr-app/mods/other.devices'
        def command(argv,timeout=25):
            if argv == ['herdr-app','status']:
                return {'code':0,'stdout':json.dumps({'layout':'ultra-herdr','errors':[error]})}
            return self.command(argv,timeout)
        with patch.object(device,'command',side_effect=command):
            result = self.dispatch(self.request())
            self.assertEqual(result['receipt']['health']['app']['errors'],[error])
            previous = device.external_missing_mods(self.home)
            self.assertEqual(previous,{error:'other.devices'})
            for errors,layout in [([error],b'"other.devices"'),([error,'new error'],b''),
                                  (['mod ultra-tools: no mod folder ~/.config/herdr-app/mods/ultra-tools'],b'')]:
                with self.assertRaisesRegex(RuntimeError,'App reports errors'):
                    device.ensure_healthy({'app':{'errors':errors}},previous,layout)
            with self.assertRaisesRegex(RuntimeError,'Mod check failed'):
                device.ensure_healthy({'checks':{'ultra-tools':{'code':1}}},previous)

    def test_rollback_does_not_discard_later_edits_or_installation(self):
        result = self.dispatch(self.request())
        request = {'action': 'rollback', 'device': 'Mac', 'core_id': self.desired['core_id'],
                   'app_home': str(self.home), 'backup': result['receipt']['backup']}
        p = self.home / 'mods/ultra-agents/main.js'
        p.write_text('user edit after installation')
        before = self.snapshot()
        with self.assertRaisesRegex(RuntimeError, 'Concurrent edit'):
            self.dispatch(request)
        self.assertEqual(self.snapshot(), before)
        p.write_bytes(base64.b64decode(self.desired['files']['mods/ultra-agents/main.js']))
        (self.state / 'installed.json').write_text('{"newer":"installation"}')
        with self.assertRaisesRegex(RuntimeError, 'newer installation'):
            self.dispatch(request)

    def test_unmanaged_paths_and_symlink_escape_are_rejected(self):
        for name in ('../settings.json', 'settings.json', 'mods/other/main.js', '/tmp/file', 'mods/ultra-agents/../../view.json'):
            with self.assertRaises(ValueError):
                device.target(self.home, name)
        outside = Path(self.temp.name) / 'outside'
        outside.mkdir()
        (self.home / 'mods').mkdir(exist_ok=True)
        (self.home / 'mods/ultra-agents').symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'Symlink'):
            device.target(self.home, 'mods/ultra-agents/main.js')

    def test_wrong_app_home_refuses_before_writing(self):
        request = self.request()
        request['app_home'] = str(self.home / 'another-window')
        with self.assertRaisesRegex(RuntimeError, 'App home mismatch'):
            self.dispatch(request)
        self.assertEqual(self.snapshot(), self.preserved)
        self.assertFalse(self.state.exists())

    def test_concurrent_edit_prevents_automatic_overwrite_on_failure(self):
        p = self.home / 'mods/ultra-agents/main.js'
        def failing_health(home, check=False):
            p.write_text('concurrent user edit')
            raise RuntimeError('check failed')
        with patch.object(device, 'health', side_effect=failing_health):
            with self.assertRaisesRegex(RuntimeError, 'Concurrent edit prevents restore'):
                self.dispatch(self.request())
        self.assertEqual(p.read_text(), 'concurrent user edit')
        self.assertFalse((self.state / 'installed.json').exists())


class ManagerTests(unittest.TestCase):
    def test_skillshare_only_updates_integrated_profiles(self):
        for name in ('Mac', 'SV', 'HOME'):
            paths = ultra.bundle(name, source='development')['files']
            self.assertEqual(device.SKILLSHARE.intersection(paths),
                             set() if name == 'HOME' else device.SKILLSHARE)
        self.assertFalse(device.allowed('mods/skillshare/jobs.js'))
        self.assertFalse(device.allowed('mods/skillshare/config.yaml'))

    def test_mac_power_tools_and_archive_share_the_ultra_layout(self):
        layout = profile_layout('Mac')
        keys = json.loads((ROOT / 'profiles/Mac/keys.json').read_text())
        def walk(node):
            yield node
            for child in node.get('children', []):
                yield from walk(child)
        all_nodes = list(walk(layout))
        nodes = {node['id']: node for node in all_nodes}
        self.assertEqual(len(nodes), len(all_nodes))
        self.assertFalse({'sidebar-lists','power-lists','power-agents','power-spaces'} & nodes.keys())
        for choice, expected in [('ultra-lists', ['ultra-spaces', 'ultra-agents']),
                                 ('panel-body', ['file-explorer', 'git-panel', 'project-search', 'cockpit-browser', 'ultra-tools', 'ultra-tools']),
                                 ('panel-low', ['file-explorer','git-panel','project-search','ultra-tools','ultra-tools'])]:
            self.assertEqual([c['content']['mod'] for c in nodes[choice]['children']], expected)
        route = nodes['search-keys']['content']['props']['show']
        self.assertIn(nodes[route['child']], nodes[route['stack']]['children'])
        self.assertEqual(layout['link_handlers'], ['editor-links', 'cockpit-browser'])
        self.assertTrue(nodes['web-follower']['content']['props']['ultraFollower'])
        self.assertEqual(keys['cmd-alt-b'], 'cockpit-browser.toggle-web')
        self.assertNotIn('cmd-shift-o', keys)
        self.assertNotIn('mod.open:open-with', keys.values())
        self.assertEqual(keys['cmd-alt-s'], 'layout.toggle:skillshare-panel')
        self.assertEqual(nodes['archive-launcher']['content']['mod'], 'ultra-archive')
        self.assertEqual(keys['cmd-d'], 'ultra-archive.split-right')
        self.assertEqual(keys['cmd-shift-e'], 'tabs-names.toggle-editor')

    def test_sv_power_tools_keeps_omo_and_ultra_split(self):
        sv_layout = profile_layout('SV')
        sv_keys = json.loads((ROOT / 'profiles/SV/keys.json').read_text())
        def mods(node):
            yield node.get('content', {}).get('mod')
            for child in node.get('children', []):
                yield from mods(child)
        installed = set(mods(sv_layout))
        self.assertTrue({'ultra-archive', 'omo-newline', 'file-explorer', 'project-search',
                         'git-panel', 'ultra-spaces', 'ultra-agents'} <= installed)
        self.assertFalse({'spaces-sidebar','mark-agents-unread'} & installed)
        self.assertNotIn('spotify-mini', installed)
        self.assertNotIn('cockpit-browser', installed)
        self.assertIn('agenttrail', installed)
        self.assertIn('skillshare', installed)
        self.assertEqual(sv_keys['ctrl-shift-f'], 'mod.open:omnisearch')
        self.assertNotIn('alt-shift-o', sv_keys)
        self.assertNotIn('mod.open:open-with', sv_keys.values())
        self.assertEqual(sv_keys['alt-shift-s'], 'layout.toggle:skillshare-panel')
        self.assertEqual(sv_keys['alt-shift-f'], 'project-search.toggle')
        self.assertIn('editor-links', sv_layout['link_handlers'])
        self.assertEqual(sv_keys['alt-e'], 'tabs-names.toggle-editor')
        self.assertEqual(sv_keys['ctrl-shift-e'], 'ultra-archive.split-down')

    def test_home_power_tools_match_sv_without_uninstalled_panels(self):
        def index(device):
            def walk(node):
                yield node
                for child in node.get('children', []):
                    yield from walk(child)
            nodes = list(walk(profile_layout(device)))
            self.assertEqual(len(nodes), len({n['id'] for n in nodes}))
            return {n['id']:n for n in nodes}
        home, sv = index('HOME'), index('SV')
        for key in ('usage-side','sidebar-views','ultra-lists','panel-body','search-keys','predictions-bar','status-row'):
            self.assertEqual(home[key],sv[key])
        self.assertEqual(home['tabs']['content']['mod'],'tabs-names')
        self.assertTrue(home['sidebar-views']['content']['props']['tools'])
        self.assertNotIn('tools',home['brand']['content'].get('props',{}))
        self.assertFalse({'agenttrail','skillshare','omo-newline'} & set(home))
        keys = json.loads((ROOT/'profiles/HOME/keys.json').read_text())
        sv_keys = json.loads((ROOT/'profiles/SV/keys.json').read_text())
        for chord in ('alt-e','alt-o','alt-shift-f','alt-g','alt-shift-u','ctrl-shift-e','ctrl-shift-a'):
            self.assertEqual(keys[chord],sv_keys[chord])
        self.assertIn('mods/ultra-tools/timeline.py',ultra.bundle('HOME',source='development')['files'])

    def test_profiles_supply_local_device_name_and_preserve_layouts(self):
        prior_layout_hashes = {
            'Mac': 'caa60319f85b9a9959ea6b0e65dfb4fab8a075717b13afe3c900c3619ca25980',
            'SV': 'b8ddf99b931208467f0af902b1b8e50f79edb2798392dd7ed0d92761fefe033c',
            'HOME': '236e9e5c030685a22b09bd6c8fb621ee127f07aa027cf3e0ecf40737a088849a',
        }
        for name in ('Mac', 'SV', 'HOME'):
            bundle = ultra.bundle(name, source='development')
            module = base64.b64decode(bundle['files']['mods/ultra-chrome/release.js']).decode()
            self.assertIn(f'export const DEVICE = "{name}"', module)
            self.assertIn(f'export const VERSION = "{ultra.version()}"', module)
            layout = base64.b64decode(bundle['files']['layouts/ultra-herdr.json'])
            self.assertEqual(hashlib.sha256(layout).hexdigest(), prior_layout_hashes[name])
            parsed_layout = json.loads(layout)
            self.assertEqual(parsed_layout, profile_layout(name))
            work_node = next(n for n in parsed_layout['children'] if n.get('id') == 'work')
            work_ids = [n['id'] for n in work_node['children']]
            self.assertIn('predictions-bar', work_ids)
            status_node = next(n for n in work_node['children'] if n['id'] == 'status-row')
            self.assertIn('predictions-toggle', [n['id'] for n in status_node['children']])
            for path in bundle['files']:
                self.assertTrue(device.allowed(path))
        sv = profile_layout('SV')
        self.assertIn('omo-newline', [node['id'] for node in sv['children']])
        self.assertNotEqual(ultra.bundle('Mac', source='development')['bundle'],
                            ultra.bundle('SV', source='development')['bundle'])

    def test_legacy_layout_without_sidebar_reference_is_unchanged(self):
        legacy = b'{"children": [{"id": "sidebar"}]}\n'
        def read(path):
            self.assertEqual(path, 'profiles/Mac/layout.json')
            return legacy
        self.assertEqual(ultra.layout_bytes('Mac', read), legacy)

    def test_drift_is_detected_even_when_receipt_claims_correct_version(self):
        desired = ultra.bundle('Mac', source='development')
        receipt = {k: desired[k] for k in ('bundle', 'device', 'version', 'core_id')}
        current = {'files': dict(desired['desired_hashes']), 'receipt': receipt, 'receipt_hash': 'test',
                   'extra_files': [], 'observed_at': 'now', 'health': {'app': {'layout': 'ultra-herdr', 'errors': []}}}
        with patch.object(ultra, 'transport', return_value=current):
            self.assertEqual(ultra.inspect('Mac', desired=desired)['state'], 'APPLIED')
            current['files']['mods/ultra-agents/main.js'] = 'a modified file'
            self.assertEqual(ultra.inspect('Mac', desired=desired)['state'], 'DRIFT')
            current['files'] = dict(desired['desired_hashes'])
            current['extra_files'] = ['mods/ultra-agents/unknown.js']
            self.assertEqual(ultra.inspect('Mac', desired=desired)['state'], 'DRIFT')

    def test_offline_does_not_present_cached_version_as_current(self):
        root = self.sealed_root()
        ultra.write_json(root / '.state/status.json', {'HOME': {'installed': '0.9.0', 'state': 'APPLIED', 'observed_at': 'yesterday'}})
        with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'inspect', side_effect=RuntimeError('offline')):
            reports = ultra.status(['HOME'])
        self.assertEqual(reports[0]['state'], 'UNREACHABLE')
        self.assertIsNone(reports[0]['installed'])
        self.assertEqual(reports[0]['last_verified']['installed'], '0.9.0')

    def sealed_root(self, *, canonical=False):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        for name in ('src', 'profiles', 'tools'):
            shutil.copytree(ROOT / name, root / name, ignore=shutil.ignore_patterns('__pycache__'))
        for name in ('VERSION', 'devices.json', 'release.json'):
            shutil.copyfile(ROOT / name, root / name)
        if canonical:
            shared = root / 'src/shared'
            shared.mkdir(exist_ok=True)
            for helper in ('attention-state.js', 'archive-state.js'):
                if not (shared / helper).exists():
                    (shared / helper).write_bytes((root / 'src/mods/ultra-agents' / helper).read_bytes())
            if not (shared / 'project-identity.js').exists():
                (shared / 'project-identity.js').write_text('export const identity = value => value;\n')
            for mod in ultra.SHARED_MODS:
                for helper in ('attention-state.js', 'archive-state.js'):
                    (root / 'src/mods' / mod / helper).unlink(missing_ok=True)
        parts = list(max(tuple(map(int, ultra.version(root).split('.'))),
                         tuple(map(int, json.loads((root / 'release.json').read_text())['version'].split('.')))))
        parts[-1] += 1
        (root / 'VERSION').write_text('.'.join(map(str, parts)) + '\n')
        ultra.seal(root)
        return root

    def test_sealed_status_uses_frozen_inputs_with_dirty_source_and_generated_files(self):
        root = self.sealed_root()
        expected = ultra.bundle('Mac', root, source='release')
        ultra.write_json(root / '.state/plans/Mac.json', {**expected, 'commit': 'a' * 40})
        (root / 'src/mods/ultra-chrome/main.js').write_text('// unsealed edit')
        generated = root / 'src/mods/ultra-agents/gpui-kit.d.ts'
        generated.write_text('generated')
        (root / 'src/mods/ultra-agents/jsconfig.json').write_text('{}')
        self.assertEqual(ultra.bundle('Mac', root, source='release'), expected)
        self.assertNotIn('src/mods/ultra-agents/gpui-kit.d.ts', ultra.inputs(root))
        self.assertNotIn('src/mods/ultra-agents/jsconfig.json', ultra.inputs(root))
        with self.assertRaisesRegex(RuntimeError, 'Source differs'):
            ultra.verify(root)
        current = {'files': dict(expected['desired_hashes']), 'receipt': {k: expected[k] for k in ('bundle', 'device', 'version', 'core_id')},
                   'receipt_hash': 'test', 'extra_files': [], 'observed_at': 'now',
                   'health': {'app': {'layout': 'ultra-herdr', 'errors': []}}}
        with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'transport', return_value=current) as transport:
            report = ultra.status(['Mac'])[0]
            self.assertEqual(report['state'], 'APPLIED')
            self.assertEqual(transport.call_args.args[2]['transport'], 'local')
            self.assertIn('def dispatch', transport.call_args.args[3])
            with patch.object(ultra, 'git_commit', return_value='a' * 40):
                with self.assertRaisesRegex(RuntimeError, 'Source differs'):
                    ultra.plan('Mac')
                with self.assertRaisesRegex(RuntimeError, 'Source differs'):
                    ultra.apply('Mac')

    def test_artifact_tamper_is_source_error_without_contacting_host(self):
        root = self.sealed_root()
        manifest = json.loads((root / 'release.json').read_text())
        path = release_artifact.artifact_path(root, manifest)
        artifact = json.loads(path.read_text())
        artifact['files']['src/mods/ultra-chrome/main.js'] = base64.b64encode(b'tampered').decode()
        ultra.write_json(path, artifact)
        with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'transport') as transport:
            report = ultra.status(['Mac'])[0]
            self.assertEqual(report['state'], 'SOURCE_INVALID')
            self.assertIn('hash mismatch', report['error'])
            output = io.StringIO()
            with patch.object(sys, 'argv', ['ultra.py', 'status', 'Mac']), redirect_stdout(output):
                self.assertEqual(ultra.main(), 2)
            self.assertIn('SOURCE_INVALID', output.getvalue())
            transport.assert_not_called()

    def test_canonical_shared_sources_are_replicated_without_shared_install_path(self):
        root = self.sealed_root(canonical=True)
        strict = ultra.bundle('Mac', root)
        self.assertEqual(strict, ultra.bundle('Mac', root, source='release'))
        for helper in ultra.SHARED:
            expected = (root / 'src/shared' / helper).read_bytes()
            for mod in ultra.SHARED_MODS:
                self.assertEqual(base64.b64decode(strict['files'][f'mods/{mod}/{helper}']), expected)
        self.assertFalse(any(path.startswith('shared/') for path in strict['files']))
        self.assertEqual(strict, ultra.bundle('Mac', root))

    def test_old_schema_one_release_reads_committed_head(self):
        root = self.sealed_root()
        manifest = json.loads((root / 'release.json').read_text())
        self.assertEqual(manifest['schema'], 1)
        for args in [('init', '-q'), ('config', 'user.name', 'Test'), ('config', 'user.email', 'test@example.invalid'),
                     ('add', 'VERSION', 'devices.json', 'release.json', 'src', 'profiles', 'tools'), ('commit', '-qm', 'sealed')]:
            subprocess.run(['git', '-C', str(root), *args], check=True, capture_output=True)
        release_artifact.artifact_path(root, manifest).unlink()
        frozen = release_artifact.load(root, manifest)
        self.assertEqual(set(frozen), set(manifest['inputs']))
        self.assertEqual(ultra.bundle('Mac', root, source='release')['version'], manifest['version'])

    def test_history_fallback_skips_unsealed_committed_head_and_dirty_edits(self):
        root = self.sealed_root()
        expected = ultra.bundle('Mac', root, source='release')
        def git(*args):
            subprocess.run(['git', '-C', str(root), *args], check=True, capture_output=True)
        git('init', '-q')
        git('config', 'user.name', 'Test')
        git('config', 'user.email', 'test@example.invalid')
        git('add', 'VERSION', 'devices.json', 'release.json', 'src', 'profiles', 'tools')
        git('commit', '-qm', 'sealed')
        main = root / 'src/mods/ultra-chrome/main.js'
        main.write_text('// committed but unsealed')
        git('add', 'src/mods/ultra-chrome/main.js')
        git('commit', '-qm', 'unsealed source')
        main.write_text('// dirty after unsealed commit')
        manifest = json.loads((root / 'release.json').read_text())
        release_artifact.artifact_path(root, manifest).unlink()
        self.assertEqual(ultra.bundle('Mac', root, source='release'), expected)
        current = {'files': dict(expected['desired_hashes']), 'receipt': {k: expected[k] for k in ('bundle', 'device', 'version', 'core_id')},
                   'receipt_hash': 'test', 'extra_files': [], 'observed_at': 'now',
                   'health': {'app': {'layout': 'ultra-herdr', 'errors': []}}}
        with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'transport', return_value=current):
            self.assertEqual(ultra.status(['Mac'])[0]['state'], 'APPLIED')

    def test_missing_artifact_and_sealed_history_is_source_invalid(self):
        root = self.sealed_root()
        manifest = json.loads((root / 'release.json').read_text())
        release_artifact.artifact_path(root, manifest).unlink()
        with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'transport') as transport:
            report = ultra.status(['Mac'])[0]
        self.assertEqual(report['state'], 'SOURCE_INVALID')
        self.assertIn('Committed release history unavailable', report['error'])
        transport.assert_not_called()

    def test_manifest_refuses_source_changes_under_same_version(self):
        root = self.sealed_root()
        (root / 'src/mods/ultra-chrome/main.js').write_text('// changed')
        with self.assertRaisesRegex(RuntimeError, 'Source differs'):
            ultra.verify(root)
        with self.assertRaisesRegex(RuntimeError, 'new VERSION'):
            ultra.seal(root)
        parts = [int(v) for v in ultra.version(root).split('.')]
        parts[-1] += 1
        newer = '.'.join(map(str, parts))
        (root / 'VERSION').write_text(newer)
        ultra.seal(root)
        self.assertEqual(ultra.verify(root)['version'], newer)

    def test_plan_requires_exact_committed_release_and_unchanged_payload(self):
        request = {**ultra.bundle('Mac', source='development'), 'commit': 'old-commit'}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            ultra.write_json(root / '.state/plans/Mac.json', request)
            desired = ultra.bundle('Mac', source='development')
            with patch.object(ultra, 'ROOT', root), patch.object(ultra, 'git_commit', return_value='new-commit'), \
                    patch.object(ultra, 'bundle', return_value=desired), patch.object(ultra, 'transport') as transport:
                with self.assertRaisesRegex(RuntimeError, 'commit changed'):
                    ultra.apply('Mac')
                request['commit'] = 'new-commit'
                request['files']['mods/ultra-chrome/main.js'] = 'tampered'
                ultra.write_json(root / '.state/plans/Mac.json', request)
                with self.assertRaisesRegex(RuntimeError, 'differs from current release'):
                    ultra.apply('Mac')
                transport.assert_not_called()


class ModRegressionTests(unittest.TestCase):
    def test_actual_mod_behavior(self):
        scripts = sorted((ROOT / 'tests').glob('*.mjs'))
        self.assertTrue(scripts)
        for device_name in ('Mac', 'SV', 'HOME'):
            with tempfile.TemporaryDirectory() as temp:
                home = Path(temp)
                bundle = ultra.bundle(device_name, source='development')
                for name, content in bundle['files'].items():
                    if name == 'keys.json' or content is None:
                        continue
                    p = home / name
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_bytes(base64.b64decode(content))
                env = {**os.environ, 'TEST_DEVICE': device_name,
                       'MOD_HOME': str(home / 'mods/ultra-agents'),
                       'ARCHIVE_HOME': str(home / 'mods/ultra-archive'),
                       'CHROME_HOME': str(home / 'mods/ultra-chrome'),
                       'SPACES_HOME': str(home / 'mods/ultra-spaces')}
                for script in scripts:
                    with self.subTest(device=device_name, script=script.name):
                        result = subprocess.run(['node', '--experimental-vm-modules', str(script)],
                                                env=env, capture_output=True, text=True, timeout=20)
                        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                print(f'{device_name} · {len(scripts)} JS checks')

    def test_composer_colors(self):
        hud = Path(os.environ.get('CODEX_HUD_HOME') or Path.home() / (
            'AppData/Local/CodexHudIntegration/current' if os.name == 'nt'
            else '.local/share/codex-hud-integration/current'))
        if not (hud / 'node_modules/@xterm/headless').exists():
            self.skipTest('Optional Codex HUD @xterm/headless runtime unavailable')
        result = subprocess.run(['node', '--test', str(ROOT / 'tools/test_composer_colors.cjs')],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
