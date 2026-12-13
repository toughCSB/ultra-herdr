#!/usr/bin/env python3
"""Register one existing Herdr Core in ignored .state/devices.local.json."""
import argparse
import json
import os
from pathlib import Path, PureWindowsPath
import subprocess
import sys

import ultra


HOME_CODE = ('import os; from pathlib import Path; '
             'print(Path(os.environ.get("HERDR_APP_HOME", '
             'str(Path.home()/".config/herdr-app"))).expanduser().resolve())')


def run(argv, *, input=None):
    result = subprocess.run(argv, input=input, capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise RuntimeError('Could not verify existing Core or app home')
    return result.stdout.strip()


def probe(transport, target):
    if transport == 'local':
        status = ['hc', 'server', 'status']
        home = ['hc', 'exec', sys.executable, '-c', HOME_CODE]
        home_input = None
    elif transport == 'core':
        status = ['hc', 'exec', '--on', target, 'hc', 'server', 'status']
        home = ['hc', 'exec', '--on', target, 'python', '-c', HOME_CODE]
        home_input = None
    else:
        ssh = ['ssh', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
               '-o', 'ConnectTimeout=5', target]
        status = [*ssh, 'hc server status']
        home = [*ssh, 'hc exec -i python -']
        home_input = HOME_CODE + '\n'
    try:
        value = json.loads(run(status))
        # On Herdr Core, live counts running terminals. An empty workspace is valid.
        core = value['core']['id']
        if not isinstance(core, str) or not core.strip() or value.get('live') is False:
            raise ValueError('Core is not live')
        app_home = run(home, input=home_input)
        if not app_home or not (Path(app_home).is_absolute() or PureWindowsPath(app_home).is_absolute()):
            raise ValueError('Invalid app home')
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        raise RuntimeError('Could not verify existing Core or app home') from error
    return core, app_home


def configure(name, transport='local', target=None, *, root=None):
    root = root or ultra.ROOT
    public = json.loads((root / 'devices.json').read_text(encoding='utf-8'))
    if name not in public:
        raise ValueError('Unknown profile')
    if transport not in ('local', 'core', 'ssh-core') or (transport != 'local' and target is None):
        raise ValueError('Invalid transport or target')
    if target is not None and (not target.strip() or target.startswith('-')):
        raise ValueError('Invalid target')
    core, app_home = probe(transport, target)
    config = {'transport': transport, 'core_id': core, 'app_home': app_home}
    if transport == 'core':
        config['machine'] = target
    elif transport == 'ssh-core':
        config['host'] = target
    if not ultra.configured(config):
        raise RuntimeError('Incomplete local device configuration')
    state = root / '.state'
    path = state / 'devices.local.json'
    if state.is_symlink() or path.is_symlink():
        raise RuntimeError('Refusing symlinked local device configuration')
    current = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
    if not isinstance(current, dict) or set(current) - set(public):
        raise ValueError('Invalid local device configuration')
    if any(key != name and value.get('core_id') == core for key, value in current.items()):
        raise ValueError('This Core already has a profile in this checkout')
    current[name] = config
    state.mkdir(exist_ok=True)
    temporary = state / 'devices.local.json.tmp'
    if temporary.exists() or temporary.is_symlink():
        raise RuntimeError('Temporary configuration path exists')
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            json.dump(current, handle, ensure_ascii=False, indent=2)
            handle.write('\n')
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', choices=('Mac', 'SV', 'HOME'))
    target = parser.add_mutually_exclusive_group()
    target.add_argument('--machine', metavar='NAME')
    target.add_argument('--ssh', metavar='HOST')
    args = parser.parse_args()
    transport = 'core' if args.machine else 'ssh-core' if args.ssh else 'local'
    try:
        name = configure(args.profile, transport, args.machine or args.ssh)
    except Exception as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        return 1
    print('Configured ' + name + ' with a verified, existing Core (local file only)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
