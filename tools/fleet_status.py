"""Read installed Ultra-Herdr releases using Core connections already configured on this viewer."""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import sys

import device


def routes(local, peers, configs):
    commands = {}
    for name, config in configs.items():
        remote = peers.get(config['core_id'])
        if name == local:
            continue
        python = 'python3' if name == 'Mac' else 'python'
        if remote:
            commands[name] = device.core_exec(remote, [python, '-'])
        elif name == 'HOME' and config.get('ssh_host') == 'home':
            ssh = device.ssh_core('home', 4)
            if local == 'Mac':
                commands[name] = ssh
            elif peers.get(configs['Mac']['core_id']):
                commands[name] = device.core_exec(peers[configs['Mac']['core_id']], ssh)
    return commands


def collect(folder, check=False):
    raw = (folder / 'fleet-baseline.json').read_bytes()
    baseline = json.loads(raw)
    configs = baseline['devices']
    identity = json.loads(subprocess.check_output(['hc', 'server', 'status'], timeout=8))['core']['id']
    local = next((name for name, cfg in configs.items() if cfg['core_id'] == identity), None)
    if not local:
        raise ValueError('등록된 Ultra 기기를 식별할 수 없습니다.')
    try:
        machines = json.loads(subprocess.check_output(['hc', 'machine', 'ls'], timeout=8))['machines']
    except (OSError, ValueError, subprocess.SubprocessError):
        machines = []
    peers = {m['id']: m['name'] for m in machines if m.get('state') == 'connected' and m.get('id')}
    commands = routes(local, peers, configs)
    probe = (folder / 'device.py').read_text(encoding='utf-8')

    def one(name):
        cfg = configs[name]
        hashes = {**cfg['hashes'], device.BASELINE: device.digest(raw)}
        request = {'version': baseline['version'], 'core_id': cfg['core_id'], 'app_home': cfg['app_home'],
                   'name': name, 'hashes': hashes, 'keys': cfg['keys'], 'check': check}
        unknown = {'device': name, 'target': baseline['version'], 'installed': None, 'runtime': 'unknown'}
        if name == local:
            return device.panel_report(request)
        if name not in commands:
            return {**unknown, 'state': 'UNREACHABLE'}
        payload = base64.b64encode(device.encoded(request)).decode('ascii')
        script = probe + '\nprint(json.dumps(panel_report(json.loads(base64.b64decode(' + repr(payload) + ')))))\n'
        try:
            result = subprocess.run(commands[name], input=script.encode('utf-8'), capture_output=True, timeout=48 if check else 18)
            if result.returncode:
                return {**unknown, 'state': 'UNREACHABLE'}
            return json.loads(result.stdout)
        except (ValueError, OSError, subprocess.SubprocessError):
            return {**unknown, 'state': 'UNREACHABLE'}

    with ThreadPoolExecutor(max_workers=len(configs)) as pool:
        return list(pool.map(one, configs))


if __name__ == '__main__':
    print(json.dumps(collect(Path(__file__).resolve().parent, '--check' in sys.argv[1:])))
