#!/usr/bin/env python3
"""Version and device manager for the Ultra-herdr desktop mode."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import device as agent
import release_artifact

SHARED = agent.SHARED
SHARED_MODS = agent.SHARED_MODS


def generated(path):
    """Only the two known editor-generated files inside a mod are ignored."""
    parts = path.parts
    return (len(parts) == 4 and parts[:2] == ('src', 'mods')
            and parts[2] in (*agent.MODS, *agent.OVERLAY_MODS, 'skillshare') and parts[3] in ('gpui-kit.d.ts', 'jsconfig.json'))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def effective_devices(root, published):
    """Combine sealed examples with this checkout's ignored, machine-local registrations."""
    local = root / '.state/devices.local.json'
    if not local.exists():
        return published
    if local.is_symlink():
        raise RuntimeError('Refusing symlinked local device configuration')
    overrides = json.loads(local.read_text(encoding='utf-8'))
    if not isinstance(overrides, dict) or set(overrides) - set(published):
        raise ValueError('Invalid local device configuration')
    devices = dict(published)
    for name, config in overrides.items():
        if not isinstance(config, dict) or not configured(config):
            raise ValueError('Invalid local device configuration: ' + name)
        devices[name] = config
    return devices


def configured(config):
    if not isinstance(config, dict) or not isinstance(config.get('core_id'), str) or not config['core_id'].strip() or config['core_id'] == 'UNCONFIGURED':
        return False
    if not isinstance(config.get('app_home'), str) or not config['app_home'].strip():
        return False
    transport = config.get('transport')
    if transport == 'local':
        return True
    key = {'core': 'machine', 'ssh-core': 'host'}.get(transport)
    return bool(key and isinstance(config.get(key), str) and config[key].strip()
                and not config[key].startswith('CONFIGURE_WITH_'))


def inputs(root=None):
    root = root or ROOT
    paths = [root / 'VERSION', root / 'devices.json']
    for directory in ('src', 'profiles', 'tools'):
        paths += [p for p in (root / directory).rglob('*')
                  if p.is_file() and '__pycache__' not in p.parts and p.suffix != '.pyc'
                  and not generated(p.relative_to(root))]
    return {p.relative_to(root).as_posix(): agent.digest(p.read_bytes()) for p in sorted(paths)}


def version(root=None):
    root = root or ROOT
    value = (root / 'VERSION').read_text(encoding='utf-8').strip()
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', value):
        raise ValueError('VERSION must be MAJOR.MINOR.PATCH')
    return value


def verify(root=None):
    root = root or ROOT
    manifest = json.loads((root / 'release.json').read_text(encoding='utf-8'))
    release_artifact.validate_manifest(manifest)
    if manifest != {'schema': 1, 'version': version(root), 'inputs': inputs(root)}:
        raise RuntimeError('Source differs from release.json; bump VERSION and run seal')
    for helper in SHARED:
        if (root / 'src/shared' / helper).exists():
            continue
        if helper == 'project-identity.js' and not any((root / 'src/mods' / name / helper).exists() for name in SHARED_MODS):
            continue
        values = {(root / 'src/mods' / name / helper).read_bytes()
                  for name in SHARED_MODS}
        if len(values) != 1:
            raise RuntimeError('Shared helper copies differ: ' + helper)
    return manifest


def seal(root=None):
    root = root or ROOT
    desired = {'schema': 1, 'version': version(root), 'inputs': inputs(root)}
    path = root / 'release.json'
    if path.exists():
        old = json.loads(path.read_text(encoding='utf-8'))
        if old['version'] == desired['version'] and old != desired:
            raise RuntimeError('Changed source requires a new VERSION before seal')
        if tuple(map(int, desired['version'].split('.'))) < tuple(map(int, old['version'].split('.'))):
            raise RuntimeError('Version must increase; use an old Git checkout for rollback')
    write_json(path, desired)
    verify(root)
    release_artifact.capture(root, desired)
    return desired


def file_hashes(files):
    return {p: None if v is None else agent.digest(agent.encoded(v) if p == 'keys.json' else base64.b64decode(v)) for p, v in files.items()}


def layout_bytes(name, read):
    """Build a layout from its sealed inputs; old releases keep their complete layout."""
    original = read('profiles/' + name + '/layout.json')
    if b'"$sidebar"' not in original:
        return original
    layout = json.loads(original)
    refs = [i for i, child in enumerate(layout['children']) if '$sidebar' in child]
    if len(refs) != 1 or set(layout['children'][refs[0]]) != {'$sidebar'}:
        raise ValueError('Invalid sidebar reference: ' + name)
    overrides = layout['children'][refs[0]]['$sidebar']
    if not isinstance(overrides, dict) or set(overrides) - {'size_px','list_weights','content_before_size'}:
        raise ValueError('Unknown sidebar override: ' + name)
    sidebar = json.loads(read('profiles/common/sidebar.json'))
    nodes = {child['id']: child for child in sidebar['children']}
    if 'size_px' in overrides:
        sidebar['size']['px'] = overrides['size_px']
    if 'list_weights' in overrides:
        lists = {child['id']: child for child in nodes['ultra-lists']['children']}
        for key, weight in overrides['list_weights'].items():
            if key not in lists or not isinstance(weight, (float, int)) or weight <= 0:
                raise ValueError('Invalid sidebar list weight: ' + name)
            lists[key]['size']['weight'] = weight
    if overrides.get('content_before_size'):
        # Mac's existing file fingerprint includes object key order.
        for key in ('usage-side', 'sidebar-views'):
            node = nodes[key]
            node['size'] = node.pop('size')
    layout['children'][refs[0]] = sidebar
    return (json.dumps(layout, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def bundle(name, root=None, *, source='strict', frozen=None):
    root = root or ROOT
    if source == 'strict':
        manifest = verify(root)
        read = lambda path: (root / path).read_bytes()
        source_names = manifest['inputs']
    elif source == 'release':
        manifest = json.loads((root / 'release.json').read_text(encoding='utf-8'))
        frozen = frozen if frozen is not None else release_artifact.load(root, manifest)
        read = frozen.__getitem__
        source_names = frozen
    elif source == 'development':
        manifest = {'schema': 1, 'version': version(root), 'inputs': inputs(root)}
        read = lambda path: (root / path).read_bytes()
        source_names = manifest['inputs']
    else:
        raise ValueError('Unknown bundle source')
    devices = effective_devices(root, json.loads(read('devices.json')))
    common = {}
    canonical = {helper: 'src/shared/' + helper for helper in agent.SHARED_TARGETS if 'src/shared/' + helper in source_names}
    for path in sorted(source_names):
        if not path.startswith('src/') or generated(Path(path)):
            continue
        key = path[4:]
        if key.startswith('shared/'):
            if key[7:] not in agent.SHARED_TARGETS:
                raise ValueError('Invalid shared source path: ' + key)
            continue
        if not agent.allowed(key):
            raise ValueError('Invalid source path: ' + key)
        if any(key in agent.SHARED_TARGETS[helper] for helper in canonical):
            continue
        common[key] = base64.b64encode(read(path)).decode()
    for helper, path in canonical.items():
        encoded = base64.b64encode(read(path)).decode()
        for dest in agent.shared_targets(helper, common):
            if not agent.allowed(dest):
                raise ValueError('Invalid shared destination: ' + dest)
            common[dest] = encoded

    if 'themes/ultra-ray.json' in common and agent.RETIRED not in common:
        common[agent.RETIRED] = None  # Verified deletion is part of the backup and read-back.

    def for_device(name):
        files = dict(common)
        if name not in agent.SKILLSHARE_DEVICES:
            for path in agent.SKILLSHARE:
                files.pop(path, None)
        for mod in agent.MODS:
            release = f'export const VERSION = {json.dumps(manifest["version"])};\nexport const DEVICE = {json.dumps(name)};\n'
            files[f'mods/{mod}/release.js'] = base64.b64encode(release.encode()).decode()
        files['layouts/ultra-herdr.json'] = base64.b64encode(layout_bytes(name, read)).decode()
        files['keys.json'] = json.loads(read('profiles/' + name + '/keys.json'))
        return files

    profile = devices[name]
    if 'tools/fleet_status.py' in source_names:
        for helper in ('device.py', 'fleet_status.py'):
            common['mods/ultra-chrome/' + helper] = base64.b64encode(read('tools/' + helper)).decode()
        baselines = {}
        for peer, config in devices.items():
            target = for_device(peer)
            baselines[peer] = {
                'core_id': config['core_id'], 'app_home': config['app_home'],
                'ssh_host': config.get('host'),
                'hashes': file_hashes(target),
                'keys': {key: {'hash': agent.digest(agent.encoded(value)), 'action': agent.binding_action(value)}
                         for key, value in target['keys.json'].items()},
            }
            if peer == name:
                files = target
        # Identical on every device. Its own digest is added by the reader to avoid a cyclic hash.
        baseline = agent.encoded({'version': manifest['version'], 'devices': baselines})
        files[agent.BASELINE] = base64.b64encode(baseline).decode()
    else:
        files = for_device(name)
    hashes = file_hashes(files)
    return {'device': name, 'version': manifest['version'], 'core_id': profile['core_id'], 'app_home': profile['app_home'],
            'bundle': agent.digest(agent.encoded(hashes)), 'files': files, 'desired_hashes': hashes}


def transport(name, request, config=None, source_code=None):
    config = config if config is not None else effective_devices(ROOT, json.loads((ROOT / 'devices.json').read_text(encoding='utf-8')))[name]
    if not configured(config) or request.get('core_id') != config['core_id'] or request.get('app_home') != config['app_home']:
        raise RuntimeError('Device not configured or plan target differs: ' + name)
    source = source_code if source_code is not None else (ROOT / 'tools/device.py').read_text(encoding='utf-8')
    payload = base64.b64encode(agent.encoded(request)).decode()
    script = source + '\nmain(json.loads(base64.b64decode(' + repr(payload) + ')))\n'
    if config['transport'] == 'local':
        command = [sys.executable, '-X', 'utf8', '-']
    elif config['transport'] == 'core':
        command = agent.core_exec(config['machine'], ['python', '-'])
    else:
        command = agent.ssh_core(config['host'], 5)
    try:
        result = subprocess.run(command, input=script, capture_output=True, text=True, encoding='utf-8', timeout=180)
        response = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        details = result.stderr.strip() if 'result' in locals() else str(error)
        raise RuntimeError(details or str(error)) from error
    if not response['ok']:
        raise RuntimeError(response['error'])
    if result.returncode:
        raise RuntimeError(result.stderr)
    return response['result']


def inspect(name, check=False, desired=None, config=None, source_code=None):
    desired = desired if desired is not None else bundle(name)
    current = transport(name, {'action': 'inspect', 'core_id': desired['core_id'],
                               'app_home': desired['app_home'], 'paths': list(desired['files']), 'check': check}, config, source_code)
    return {**agent.compare_installation(name, desired, current, check), 'current': current}



def git_commit(require_clean=False):
    result = subprocess.run(['git', '-C', str(ROOT), 'rev-parse', 'HEAD'], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError('Commit the release before making an apply plan')
    if require_clean:
        dirty = subprocess.run(['git', '-C', str(ROOT), 'status', '--porcelain'], capture_output=True, text=True, check=True)
        if dirty.stdout.strip():
            raise RuntimeError('Commit source changes before making/applying a plan')
    return result.stdout.strip()


def plan(name):
    commit = git_commit(True)
    observed = inspect(name)
    desired = bundle(name)
    current = observed['current']
    if desired['files'].get(agent.RETIRED) is None and current['files'].get(agent.RETIRED) not in (None, agent.RED_SHA):
        raise RuntimeError('Review modified RED theme before applying')
    if current['extra_files']:
        raise RuntimeError('Review untracked mod files first: ' + ', '.join(current['extra_files']))
    # Never replace a newer community release or a local edit without reviewing it.
    original = {
        'mods/skillshare/main.js': 'da64687c7c7a4e9ab37139d8f133837f9fc9f6b87d36746c7a95233f541e8d16',
        'mods/skillshare/loader.js': 'f05f2a969caf0b78807cb308a29156f92256bdaa23a9f8d0ececf1dd423b33d3',
    }
    recorded = (current.get('receipt') or {}).get('files', {})
    for path, original_hash in agent.POWER_PROTECTED.items():
        if path in desired['files'] and current['files'][path] not in (
                original_hash, recorded.get(path, original_hash), desired['desired_hashes'][path]):
            raise RuntimeError('Review Power Tools version before applying: ' + path)
    for path in agent.SKILLSHARE.intersection(desired['files']):
        if current['files'][path] not in (recorded.get(path, original.get(path)), desired['desired_hashes'][path]):
            raise RuntimeError('Review installed skillshare file before applying: ' + path)
    request = {**desired, 'action': 'apply', 'commit': commit, 'expected': current['files'],
               'receipt_hash': current['receipt_hash']}
    path = ROOT / '.state/plans' / (name + '.json')
    write_json(path, request)
    return {'device': name, 'version': desired['version'], 'commit': commit,
            'changed': observed['mismatches'], 'plan': str(path)}


def apply(name):
    commit = git_commit(True)
    request = json.loads((ROOT / '.state/plans' / (name + '.json')).read_text(encoding='utf-8'))
    desired = bundle(name)
    for key in ('device', 'version', 'core_id', 'app_home', 'bundle', 'files', 'desired_hashes'):
        if request[key] != desired[key]:
            raise RuntimeError('Plan differs from current release; create a new plan')
    if request['commit'] != commit:
        raise RuntimeError('Plan commit changed; create a new plan')
    # A plan cannot redirect the operation or target through a modified request.
    request['action'] = 'apply'
    return transport(name, request)


def status(names, check=False):
    try:
        manifest = json.loads((ROOT / 'release.json').read_text(encoding='utf-8'))
        frozen = release_artifact.load(ROOT, manifest)
        configs = effective_devices(ROOT, json.loads(frozen['devices.json']))
        source_code = frozen['tools/device.py'].decode()
    except Exception as error:
        reports = [{'device': name, 'target': None, 'installed': None, 'state': 'SOURCE_INVALID',
                    'runtime': 'unknown', 'error': str(error)} for name in names]
        write_json(ROOT / '.state/latest.json', reports)
        return reports
    def one(name):
        try:
            desired = bundle(name, source='release', frozen=frozen)
            config = configs[name]
        except Exception as error:
            return {'device': name, 'target': None, 'installed': None, 'state': 'SOURCE_INVALID',
                    'runtime': 'unknown', 'error': str(error)}
        try:
            return inspect(name, check, desired, config, source_code)
        except Exception as error:
            if not configured(config) and str(error).startswith('Device not configured'):
                return {'device': name, 'target': desired['version'], 'installed': None,
                        'state': 'UNCONFIGURED', 'runtime': 'unknown', 'error': 'Run tools/configure.py for this profile'}
            cache = ROOT / '.state/status.json'
            previous = json.loads(cache.read_text(encoding='utf-8')).get(name, {}) if cache.exists() else {}
            return {'device': name, 'target': desired['version'], 'installed': None, 'state': 'UNREACHABLE',
                    'runtime': 'unknown', 'error': str(error),
                    'last_verified': {k: previous.get(k) for k in ('installed', 'state', 'observed_at')}}
    with ThreadPoolExecutor(max_workers=3) as pool:
        reports = list(pool.map(one, names))
    cache = ROOT / '.state/status.json'
    values = json.loads(cache.read_text(encoding='utf-8')) if cache.exists() else {}
    for result in reports:
        if result['state'] not in ('UNREACHABLE', 'SOURCE_INVALID'):
            values[result['device']] = result
    write_json(cache, values)
    write_json(ROOT / '.state/latest.json', reports)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    device_names = agent_devices()
    for verb in ('seal', 'verify'):
        sub.add_parser(verb)
    build = sub.add_parser('build')
    build.add_argument('device', choices=device_names)
    build.add_argument('--out', type=Path, required=True)
    s = sub.add_parser('status')
    s.add_argument('devices', nargs='*')
    s.add_argument('--check', action='store_true')
    s.add_argument('--json', action='store_true')
    for verb in ('plan', 'apply', 'rollback'):
        p = sub.add_parser(verb)
        p.add_argument('device', choices=device_names)
        if verb == 'rollback':
            p.add_argument('--backup', required=True)
    args = parser.parse_args()
    try:
        if args.command in ('seal', 'verify'):
            value = seal() if args.command == 'seal' else verify()
            print(f'OK {value["version"]}: {len(value["inputs"])} source files')
        elif args.command == 'build':
            if args.out.exists() and any(args.out.iterdir()):
                raise ValueError('Build output must be a new or empty directory')
            for name, content in bundle(args.device)['files'].items():
                if content is None:
                    continue
                p = args.out / name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(agent.encoded({agent.KEY: content}) if name == 'keys.json' else base64.b64decode(content))
            print(args.out)
        elif args.command == 'status':
            if set(args.devices) - set(device_names):
                raise ValueError('Unknown device: ' + ', '.join(set(args.devices) - set(device_names)))
            reports = status(args.devices or device_names, args.check)
            if args.json:
                print(json.dumps(reports, ensure_ascii=False, indent=2))
            else:
                print('DEVICE  TARGET  INSTALLED  FILES          RUNTIME      REQUIRED  LOADING')
                for r in reports:
                    print(f'{r["device"]:7} {r["target"] or "?":7} {r["installed"] or "?":10} {r["state"]:14} '
                          f'{r["runtime"]:12} {r.get("prerequisites", "unknown"):9} {r.get("loading", "unknown")}')
                    if r.get('observed_at'):
                        print('  observed ' + r['observed_at'] + '  app=' + r.get('app_state', 'unknown')
                              + '  layout=' + {True:'active', False:'inactive'}.get(r.get('layout_active'), 'unknown'))
                    if r.get('install_checked_at'):
                        print('  checked at install ' + r['install_checked_at'])
                    if r.get('last_verified', {}).get('observed_at'):
                        print('  last observation (offline) ' + r['last_verified']['observed_at'])
                    if r.get('missing_required'):
                        print('  missing prerequisites: ' + ', '.join(r['missing_required']))
                    if r.get('failed_mods'):
                        print('  failed checks: ' + ', '.join(r['failed_mods']))
                    if r.get('mismatches'):
                        print('  changed: ' + ', '.join(r['mismatches']))
                    if r.get('extra_files'):
                        print('  extra: ' + ', '.join(r['extra_files']))
                    if r.get('error'):
                        print('  ' + r['error'])
            if any(r['state'] != 'APPLIED' or r['runtime'] != 'active' for r in reports):
                return 2
        else:
            if args.command == 'plan':
                result = plan(args.device)
            elif args.command == 'apply':
                result = apply(args.device)
            else:
                profile = effective_devices(ROOT, json.loads((ROOT / 'devices.json').read_text(encoding='utf-8')))[args.device]
                result = transport(args.device, {'action': 'rollback', 'device': args.device,
                                                  'core_id': profile['core_id'], 'app_home': profile['app_home'], 'backup': args.backup})
            write_json(ROOT / '.state' / (args.command + '-' + args.device + '.json'), result)
            print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except Exception as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        return 1


def agent_devices():
    try:
        manifest = json.loads((ROOT / 'release.json').read_text(encoding='utf-8'))
        return list(json.loads(release_artifact.load(ROOT, manifest)['devices.json']))
    except (RuntimeError, ValueError, OSError):
        # Names only, never a fallback transport. status still returns
        # SOURCE_INVALID, while seal/verify remain available to repair a release.
        try:
            return list(json.loads((ROOT / 'devices.json').read_text(encoding='utf-8')))
        except (ValueError, OSError):
            return []


if __name__ == '__main__':
    sys.exit(main())
