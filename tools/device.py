"""Target-side operations, sent through Core exec; Python standard library only."""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import uuid

MODS = ('ultra-agents', 'ultra-archive', 'ultra-chrome', 'ultra-picker', 'ultra-spaces', 'ultra-tools')
OVERLAY_MODS = ('ultra-new-menu',)
KEY = 'layout:ultra-herdr'
LAYOUT = 'layouts/ultra-herdr.json'
THEMES = ('blue', 'pink', 'brown', 'nova', 'ray')
RETIRED = 'themes/ultra-red.json'
RED_SHA = '91e9ae1ee94f60844becddb3b8b2784d62c411e678d7ff32de39528651253aad'
# Existing Power Tools 2905ddac. Never replace an unrecognised local edit.
POWER_VIEWS = {
    'mods/tabs-names/main.js': '5da4eed7fc0d69e19d9286635a7d83bfab18552d8d696bc0ed2bf28f82c2f786',
    'mods/pane-names/main.js': 'f84fdb33ff678ca00c7d4b98d3f84c1236ae0109cfcfbe53de5ea142c7c0d680',
    'mods/agent-usage/glance.js': '183937be315eb6ce84d27262b2af450de9a37210516c130e71ecad43020d77c5',
    'mods/agent-usage/main.js': '3e130429fa2bd15cfbf0b1d440eef4f0ffcb16166e63a05a13e20a7533070e37',
    'mods/agent-usage/reduce.js': '9d240471d4b61ee8014403d33f14bf1240d4d5cd44b9f0860775d4f0d47a23c9',
    'mods/agent-usage/collect.mjs': '7ea51cdd88889e397bbd5fcda898500fe4d91eb051dc3a1ecc58b9eb59c18c56',
}
POWER_FOLDERS = {
    'git-panel': '22346e9ca7df9cee2323b44091ce5e98e77afeea2d1d1669d4d2b5751af9d610',
    'file-explorer': '931f61f8336029d0d2c1d402db08e2ce3fa2d868c8c2b881e9e70824bd6e6011',
    'go-to-file': '348c8449578c6fbcf2c980b7daf69c7e2962cd6248d79801e7deeb4301e65d54',
    'project-search': '1888fdb4dfb6075735c4900411fd15365d9a7a4a00f81838073ced23d881b805',
}
POWER_VIEWS.update({f'mods/{mod}/main.js': sha for mod, sha in POWER_FOLDERS.items()})
POWER_MODS = tuple(dict.fromkeys(path.split('/')[1] for path in POWER_VIEWS))
POWER_NOVA = tuple(f'mods/{mod}/ultra-nova.js' for mod in POWER_MODS if mod not in POWER_FOLDERS)
POWER_ROOTS = tuple(f'mods/{mod}/project-identity.js' for mod in (*POWER_FOLDERS, 'tabs-names'))
POWER_QUOTA = ('mods/agent-usage/quota-policy.js','mods/agent-usage/quota-ui.js')
POWER_HELPERS = POWER_NOVA + POWER_ROOTS + POWER_QUOTA
POWER_PROTECTED = {**POWER_VIEWS, **dict.fromkeys(POWER_HELPERS)}
POWER_CHECK_FILES = {mod: (f'mods/{mod}/main.js', f'mods/{mod}/ultra-nova.js') for mod in POWER_MODS}
POWER_INSTALLED_MARKERS = {
    mod: f'mods/{mod}/' + ('project-identity.js' if mod in POWER_FOLDERS else 'ultra-nova.js')
    for mod in POWER_MODS
}
BASELINE = 'mods/ultra-chrome/fleet-baseline.json'
SKILLSHARE = frozenset('mods/skillshare/' + file for file in (
    'main.js', 'loader.js', 'inventory.py', 'overview.js', 'extensions.py'))
SKILLSHARE_REQUIRED = ('mod.json', 'model.js', 'jobs.js', 'channel.js', 'operations.js', 'version.js')
SHARED = ('attention-state.js', 'archive-state.js', 'project-identity.js', 'work-roster.js', 'nova.js')
SHARED_MODS = tuple(mod for mod in MODS if mod != 'ultra-chrome')
SHARED_TARGETS = {
    helper: tuple(f'mods/{mod}/{helper}' for mod in (MODS if helper == 'nova.js' else SHARED_MODS))
    for helper in SHARED
}
SHARED_TARGETS.update({
    'project-favorites.js': ('mods/ultra-spaces/project-favorites.js','mods/ultra-tools/project-favorites.js'),
    'sidebar-state.js': ('mods/ultra-spaces/sidebar-state.js','mods/ultra-tools/sidebar-state.js','mods/ultra-archive/sidebar-state.js'),
    'quota-policy.js': ('mods/ultra-chrome/quota-policy.js','mods/ultra-tools/quota-policy.js'),
    'quota-ui.js': ('mods/ultra-tools/quota-ui.js',),
})
POWER_SHARED_TARGETS = {'nova.js': POWER_NOVA, 'project-identity.js': POWER_ROOTS,
                        'quota-policy.js': POWER_QUOTA[:1], 'quota-ui.js': POWER_QUOTA[1:]}
SKILLSHARE_DEVICES = ('Mac', 'SV')


def shared_targets(helper, files):
    """Destinations for one canonical shared source, including installed Power Tools."""
    targets = list(SHARED_TARGETS[helper])
    if helper == 'attention-state.js' and 'mods/ultra-agents/attention.js' in files:
        targets.append('mods/ultra-chrome/attention-state.mjs')
    for path in POWER_SHARED_TARGETS.get(helper, ()):
        folder = path.rsplit('/', 1)[0]
        if folder + '/main.js' in files or folder + '/glance.js' in files:
            targets.append(path)
    return targets


def managed_mods(paths, *, installed=False):
    """Check targets from managed file names, also used by the installed reader."""
    paths = set(paths)
    names = list(MODS)
    names.extend(mod for mod in OVERLAY_MODS if f'mods/{mod}/main.js' in paths)
    names.extend(mod for mod in POWER_MODS if (
        POWER_INSTALLED_MARKERS[mod] in paths if installed
        else any(path in paths for path in POWER_CHECK_FILES[mod])))
    if ('mods/skillshare/inventory.py' in paths if installed else SKILLSHARE.intersection(paths)):
        names.append('skillshare')
    return tuple(names)


def ssh_core(host, timeout):
    return ['ssh', '-o', 'BatchMode=yes', '-o', f'ConnectTimeout={timeout}', host, 'hc exec -i python -']


def core_exec(machine, argv):
    """Run a single stdin-fed command through a configured Core machine."""
    return ['hc', 'exec', '-i', '--on', machine, *argv]


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def digest(raw):
    return hashlib.sha256(raw).hexdigest() if raw is not None else None


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def read(path):
    return path.read_bytes() if path.exists() else None


def parse(raw):
    return json.loads(raw.decode('utf-8-sig')) if raw is not None else {}


def allowed(name):
    p = PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts or '\\' in name:
        return False
    if name in ('keys.json', LAYOUT, RETIRED):
        return True
    if len(p.parts) == 2 and p.parts[0] == 'themes':
        return p.name in {f'ultra-{x}.json' for x in THEMES}
    if name in POWER_PROTECTED:
        return True
    if len(p.parts) == 3 and p.parts[:2] == ('mods', 'ultra-tools') and re.fullmatch(r'[a-z][a-z0-9_-]*\.py', p.name):
        return True
    if name in SKILLSHARE or name in ('mods/ultra-chrome/device.py', 'mods/ultra-chrome/fleet_status.py',
                                     'mods/ultra-tools/timeline.py'):
        return True
    return (len(p.parts) == 3 and p.parts[0] == 'mods' and p.parts[1] in (*MODS, *OVERLAY_MODS)
            and p.suffix in ('.js', '.mjs', '.cjs', '.json', '.svg') and p.name != 'jsconfig.json'
            and not p.name.endswith('.test.mjs'))


def target(home, name):
    if not allowed(name):
        raise ValueError('Unmanaged path: ' + name)
    path = home / name
    # Do not follow a local override outside the selected app home.
    if path.is_symlink() or not path.resolve().is_relative_to(home.resolve()):
        raise ValueError('Symlink target refused: ' + name)
    return path


def theme_slot(raw):
    # Only the exact choices written by the Ultra footer are user preferences.
    # Keep checking every other byte of the layout, including user edits.
    if not raw:
        return None
    choices = [f'ultra-{k}' for k in THEMES]
    allowed = choices + [dict(light=name, dark=name) for name in choices] + [dict(light='paper', dark='graphite')]
    try:
        layout = parse(raw)
        if layout.get('id') != 'root':
            return None
        value = layout.get('theme')
    except (ValueError, AttributeError):
        return None
    if value not in allowed:
        return None
    token = b'  "theme": ' + json.dumps(value, indent=2).replace('\n', '\n  ').encode() + b','
    return token if raw.count(token) == 1 else None


def ray_frame(raw, enabled):
    # Normalize only the exact companion setting made by theme-choice.js.
    anchor = rb'^( +)"lone": true$'
    if enabled:
        return re.sub(anchor, rb'\1"veil": 0.28,\n\1"lone": true', raw, flags=re.M)
    return re.sub(rb'^( +)"veil": 0\.28,\n(?=\1"lone": true$)', b'', raw, flags=re.M)


def fingerprint(home, name):
    raw = read(target(home, name))
    if name == LAYOUT and (slot := theme_slot(raw)):
        if b'ultra-ray' in slot:
            raw = ray_frame(raw, False)
        raw = raw.replace(slot, b'  "theme": {\n    "light": "ultra-brown",\n    "dark": "ultra-brown"\n  },')
    return digest(encoded(parse(raw).get(KEY))) if name == 'keys.json' else digest(raw)


def atomic(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name('.' + path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        temp.write_bytes(raw)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def command(argv, timeout=25):
    try:
        result = subprocess.run(argv, capture_output=True, text=True, encoding='utf-8',
                                errors='replace', timeout=timeout)
        return {'code': result.returncode, 'stdout': result.stdout, 'stderr': result.stderr}
    except (OSError, subprocess.TimeoutExpired) as error:
        return {'code': -1, 'stderr': str(error)}


def identity(expected):
    result = command(['hc', 'server', 'status'])
    if result['code']:
        raise RuntimeError('Core identity unavailable: ' + result['stderr'])
    data = json.loads(result['stdout'])
    if data['core']['id'] != expected:
        raise RuntimeError('Core identity mismatch; no files changed')
    return {'id': data['core']['id'], 'version': data.get('version')}


def app_status():
    status = command(['herdr-app', 'status'])
    return {'app': json.loads(status['stdout']) if status['code'] == 0 else None,
            'app_error': status.get('stderr') if status['code'] else None}


def health(home, check=False, *, removed=()):
    markers = (*POWER_INSTALLED_MARKERS.values(), 'mods/skillshare/inventory.py',
               *(f'mods/{mod}/main.js' for mod in OVERLAY_MODS))
    names = managed_mods((path for path in markers if (home / path).is_file()), installed=True)
    checks = {name: command(['herdr-app', 'check', str(home / 'mods' / name)])
              for name in names if f'mods/{name}/main.js' not in removed} if check else None
    result = app_status()
    result['file_errors'] = [p.name for p in home.glob('*.error') if p.stat().st_size]
    if check:
        result['checks'] = checks
    return result


def external_missing_mods(home):
    """A saved pane can refer to an external mod absent before this operation."""
    previous = app_status().get('app') or {}
    layout = read(home / 'layouts/ultra-herdr.json') or b''
    missing = {}
    for message in previous.get('errors', []):
        match = re.fullmatch(r'mod ([\w.-]+): no mod folder ~/\.config/herdr-app/mods/\1', message)
        if (match and match[1] not in (*MODS, *OVERLAY_MODS, 'skillshare') and match[1].encode() not in layout
                and not (home/'mods'/match[1]).exists()):
            missing[message] = match[1]
    return missing


def ensure_healthy(result, previous=None, layout=b''):
    if any(r['code'] for r in result.get('checks', {}).values()):
        raise RuntimeError('Mod check failed: ' + json.dumps(result['checks'], ensure_ascii=False))
    # Keep all errors in the receipt and runtime report, including unrelated ones.
    errors = (result.get('app') or {}).get('errors', [])
    for error in errors:
        if not previous or error not in previous or previous[error].encode() in layout:
            raise RuntimeError('App reports errors: ' + json.dumps(errors))
    if result.get('file_errors'):
        raise RuntimeError('App configuration error files: ' + str(result['file_errors']))


def prerequisites(home, paths):
    # Owned by the existing community installation. Never take ownership of them.
    if not SKILLSHARE.intersection(paths):
        return {'prerequisites': 'n/a', 'missing_required': []}
    missing = ['mods/skillshare/' + name for name in SKILLSHARE_REQUIRED
               if not (home / 'mods/skillshare' / name).is_file()]
    return {'prerequisites': 'missing' if missing else 'ok', 'missing_required': missing}


def inspect(home, state, request, core):
    files = {name: fingerprint(home, name) for name in request['paths']}
    receipt = read(state / 'installed.json')
    extras = []
    for mod in (*MODS, *OVERLAY_MODS):
        for p in (home / 'mods' / mod).glob('*'):
            rel = p.relative_to(home).as_posix()
            if p.is_file() and allowed(rel) and rel not in files:
                extras.append(rel)
    required = prerequisites(home, files)
    result = health(home, request.get('check', False))
    return {'core': core, 'home': str(home), 'observed_at': stamp(), 'files': files,
            'receipt': parse(receipt), 'receipt_hash': digest(receipt), 'extra_files': extras,
            'health': result, **required}


def compare_installation(name, desired, current, check=False):
    mismatches = [p for p, h in desired['desired_hashes'].items() if current['files'][p] != h]
    receipt = current['receipt'] or {}
    if mismatches or current['extra_files']:
        state = 'DRIFT' if receipt else 'UNMANAGED'
    elif (receipt.get('bundle') != desired['bundle'] or receipt.get('version') != desired['version']
          or receipt.get('device') != name or receipt.get('core_id') != desired['core_id']):
        state = 'UNREGISTERED'
    else:
        state = 'APPLIED'
    health = current['health']
    app = health.get('app')
    app_state = 'unavailable' if app is None else 'error' if app.get('errors') or health.get('file_errors') else 'running'
    layout_active = None if app is None else app.get('layout') == 'ultra-herdr'
    runtime = ('active' if layout_active else 'inactive') if app_state == 'running' else app_state
    required = current.get('prerequisites', 'unknown')
    expected = set(managed_mods(desired['desired_hashes']))
    checks = health.get('checks', {})
    failed = sorted(mod for mod in expected if check and checks.get(mod, {}).get('code') != 0)
    loading = 'unchecked'
    if check:
        loading = 'failed' if failed or required == 'missing' else 'passed'
    if loading == 'failed' or required == 'missing':
        runtime = 'error'
    installed_checks = receipt.get('health', {}).get('checks', {})
    install_ok = all(installed_checks.get(mod, {}).get('code') == 0 for mod in expected)
    return {'device': name, 'target': desired['version'], 'installed': receipt.get('version'),
            'state': state, 'runtime': runtime, 'mismatches': mismatches,
            'app_state': app_state, 'layout_active': layout_active, 'prerequisites': required,
            'missing_required': current.get('missing_required', []), 'loading': loading, 'failed_mods': failed,
            'install_checked_at': receipt.get('applied_at') if install_ok else None,
            'extra_files': current['extra_files'], 'observed_at': current['observed_at']}


def binding_action(value):
    if isinstance(value, str):
        if value.startswith('send:'):
            return 'send:'
        if re.fullmatch(r'[\w.-]+(?::[\w.-]+)?', value, re.ASCII):
            return value
    return '사용자 지정 동작'


def panel_report(request):
    name = request['name']
    unknown = {'device': name, 'target': request['version'], 'installed': None, 'runtime': 'unknown'}
    try:
        core = identity(request['core_id'])
        home = Path(os.environ.get('HERDR_APP_HOME', str(Path.home() / '.config/herdr-app')))
        if home.resolve() != Path(request['app_home']).expanduser().resolve():
            return {**unknown, 'state': 'HOME_MISMATCH'}
        state = Path.home() / '.local/state/ultra-herdr/releases'
        hashes = request['hashes']
        desired = {**request, 'desired_hashes': hashes, 'bundle': digest(encoded(hashes))}
        check = request.get('check', False)
        current = inspect(home, state, {'paths': list(hashes), 'check': check}, core)
        result = compare_installation(name, desired, current, check)
        changes = []
        for path in result['mismatches']:
            changes.append({'name': path, 'kind': '누락' if current['files'][path] is None else '변경'})
        changes.extend({'name': path, 'kind': '추가'} for path in result['extra_files'])
        if 'keys.json' in result['mismatches']:
            bindings = parse(read(target(home, 'keys.json'))).get(KEY) or {}
            expected = request['keys']
            for key in sorted(expected.keys() | bindings.keys()):
                if key not in bindings:
                    kind = '단축키 누락'
                elif key not in expected:
                    kind = '단축키 추가'
                elif digest(encoded(bindings[key])) != expected[key]['hash']:
                    kind = '동작 변경'
                else:
                    continue
                changes.append({'name': key, 'kind': kind,
                                'expected_action': expected[key]['action'] if key in expected else None,
                                'actual_action': binding_action(bindings[key]) if key in bindings else None})
        result['changes'] = changes
        return result
    except (OSError, KeyError, ValueError, TypeError, AttributeError, RuntimeError):
        return {**unknown, 'state': 'CHECK_FAILED'}


def restore(home, state, record, expected_side, destination_side):
    for name, item in record['files'].items():
        if digest(read(target(home, name))) != item[expected_side + '_hash']:
            raise RuntimeError('Concurrent edit prevents restore: ' + name)
    for name, item in reversed(list(record['files'].items())):
        p = target(home, name)
        value = item[destination_side]
        if value is None:
            p.unlink(missing_ok=True)  # Only files proven absent in this transaction's backup.
        else:
            atomic(p, base64.b64decode(value))
    previous = record[destination_side + '_receipt']
    p = state / 'installed.json'
    if previous is None:
        p.unlink(missing_ok=True)
    else:
        atomic(p, base64.b64decode(previous))


def apply(home, state, request):
    if set(request['files']) != set(request['expected']):
        raise ValueError('Plan path sets differ')
    missing = prerequisites(home, request['files'])['missing_required']
    if missing:
        raise RuntimeError('Missing skillshare prerequisites: ' + ', '.join(missing))
    for name, expected in request['expected'].items():
        if fingerprint(home, name) != expected:
            raise RuntimeError('Plan is stale; no files changed: ' + name)
    receipt_path = state / 'installed.json'
    previous_receipt = read(receipt_path)
    if digest(previous_receipt) != request['receipt_hash']:
        raise RuntimeError('Installed receipt changed since plan')
    record = {'schema': 1, 'device': request['device'], 'core_id': request['core_id'],
              'created_at': stamp(), 'files': {},
              'before_receipt': base64.b64encode(previous_receipt).decode() if previous_receipt is not None else None,
              'after_receipt': None}
    for name, content in request['files'].items():
        p = target(home, name)
        before = read(p)
        if content is None:
            if name != RETIRED or digest(before) not in (None, RED_SHA):
                raise RuntimeError('Review modified retired file: ' + name)
            after = None
        elif name == 'keys.json':
            current = parse(before)
            current[KEY] = content
            after = (json.dumps(current, ensure_ascii=False, indent=2) + '\n').encode()
            if parse(before).get(KEY) == content:
                after = before
        else:
            after = base64.b64decode(content, validate=True)
            if name == LAYOUT and (choice := theme_slot(before)) and (slot := theme_slot(after)):
                after = after.replace(slot, choice)
                if b'ultra-ray' in choice:
                    after = ray_frame(after, True)
        if before != after:
            record['files'][name] = {'before': base64.b64encode(before).decode() if before is not None else None,
                                     'after': base64.b64encode(after).decode() if after is not None else None,
                                     'before_hash': digest(before), 'after_hash': digest(after)}
    backup_id = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + uuid.uuid4().hex[:8]
    backup = state / 'backups' / (backup_id + '.json')
    previous = external_missing_mods(home)
    atomic(backup, encoded(record))
    written = {}
    try:
        # Publish imports before their consumers; layout and keys come last.
        def priority(name):
            if name in POWER_HELPERS:
                return -1
            if name.endswith('/release.js'):
                return 0
            if name.startswith('mods/') and not name.endswith(('/main.js', '/store.js')):
                return 1
            if name.startswith('mods/'):
                return 2
            return 3
        for name in sorted(record['files'], key=priority):
            item = record['files'][name]
            if digest(read(target(home, name))) != item['before_hash']:
                raise RuntimeError('Concurrent edit during apply: ' + name)
            if item['after'] is None:
                target(home, name).unlink()
            else:
                atomic(target(home, name), base64.b64decode(item['after']))
            written[name] = item
        actual = {name: fingerprint(home, name) for name in request['files']}
        if actual != request['desired_hashes']:
            raise RuntimeError('Read-back verification failed')
        result = health(home, True)
        ensure_healthy(result, previous, read(home / 'layouts/ultra-herdr.json') or b'')
        receipt = {'schema': 1, 'device': request['device'], 'version': request['version'],
                   'commit': request['commit'], 'bundle': request['bundle'], 'core_id': request['core_id'],
                   'applied_at': stamp(), 'backup': backup_id, 'files': actual, 'health': result}
        new_receipt = encoded(receipt)
        if read(receipt_path) != previous_receipt:
            raise RuntimeError('Receipt changed during apply')
        record['after_receipt'] = base64.b64encode(new_receipt).decode()
        atomic(backup, encoded(record))
        atomic(receipt_path, new_receipt)
        return {'applied': True, 'changed': list(written), 'receipt': receipt, 'backup': str(backup)}
    except Exception:
        # Restore only our writes, and refuse to overwrite concurrent user edits.
        partial = {**record, 'files': written}
        restore(home, state, partial, 'after', 'before')
        raise


def dispatch(request, home=None, state=None):
    home = home or Path(os.environ.get('HERDR_APP_HOME', str(Path.home() / '.config/herdr-app')))
    state = state or Path.home() / '.local/state/ultra-herdr/releases'
    if home.resolve() != Path(request['app_home']).expanduser().resolve():
        raise RuntimeError('App home mismatch; no files changed')
    core = identity(request['core_id'])
    if request['action'] == 'inspect':
        return inspect(home, state, request, core)
    state.mkdir(parents=True, exist_ok=True)
    lock = state / 'operation.lock'
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        os.close(fd)
        if request['action'] == 'apply':
            return apply(home, state, request)
        if request['action'] == 'rollback':
            name = request['backup']
            if not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}', name):
                raise ValueError('Invalid backup ID')
            record = parse(read(state / 'backups' / (name + '.json')))
            if record['core_id'] != request['core_id'] or record['device'] != request['device']:
                raise RuntimeError('Backup belongs to another device')
            current = read(state / 'installed.json')
            if current != (base64.b64decode(record['after_receipt']) if record['after_receipt'] is not None else None):
                raise RuntimeError('Receipt changed; rollback would discard a newer installation')
            previous = external_missing_mods(home)
            restore(home, state, record, 'after', 'before')
            # A first install can create entire mods. Do not load an entry point
            # just removed by this backup. Keep normal install/status checks strict.
            removed = {path for path, item in record['files'].items()
                       if path.endswith('/main.js') and item['before'] is None
                       and not target(home, path).exists()}
            result = health(home, True, removed=removed)
            ensure_healthy(result, previous, read(home / 'layouts/ultra-herdr.json') or b'')
            return {'rolled_back': name, 'health': result}
        raise ValueError('Unknown action')
    finally:
        lock.unlink(missing_ok=True)


def main(request):
    try:
        print(json.dumps({'ok': True, 'result': dispatch(request)}, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=False))
        sys.exit(1)
