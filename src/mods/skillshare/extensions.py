"""On-demand user plugin catalog. No marketplace fetch or secret values in a listing."""
import copy
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
import uuid

ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,120}@[A-Za-z0-9][A-Za-z0-9_.-]{0,120}')


def read(path):
    if not path.exists():
        return {}
    raw = path.read_text(encoding='utf-8-sig')
    return tomllib.loads(raw) if path.suffix == '.toml' else json.loads(raw)


def catalog(home, agent):
    entries, sources, warnings = {}, [], []
    if agent == 'Codex':
        data = read(home / '.codex/config.toml')
        for name, item in data.get('plugins', {}).items():
            if ID.fullmatch(name) and isinstance(item, dict):
                entries[name] = {'name':name, 'state':'OFF' if item.get('enabled') is False else 'ON'}
        for market, config in data.get('marketplaces', {}).items():
            if not re.fullmatch(r'[A-Za-z0-9][\w.-]*', market):
                continue
            if config.get('source_type') == 'git':
                folder = home / '.codex/.tmp/marketplaces' / market
            elif config.get('source_type') == 'local' and config.get('source'):
                folder = Path(config['source']).expanduser()
            else:
                continue
            sources.append((market, folder / '.agents/plugins/marketplace.json'))
        mcp = [{'name':name, 'state':'OFF' if cfg.get('enabled') is False else '등록됨'}
               for name, cfg in data.get('mcp_servers', {}).items() if isinstance(cfg,dict)]
    elif agent == 'Claude':
        root = home / '.claude/plugins'
        settings = read(home / '.claude/settings.json')
        enabled = settings.get('enabledPlugins', {})
        for name, installs in read(root / 'installed_plugins.json').get('plugins',{}).items():
            if not ID.fullmatch(name):
                continue
            installation = next((x for x in installs if x.get('scope') == 'user'), None)
            if installation:
                state = 'OFF' if enabled.get(name) is False else 'ON' if enabled.get(name) is True else '설치됨'
                entries[name] = {'name':name, 'state':state, 'version':installation.get('version','')}
        for market, entry in read(root / 'known_marketplaces.json').items():
            if entry.get('installLocation'):
                sources.append((market, Path(entry['installLocation']) / '.claude-plugin/marketplace.json'))
        servers = {}
        for path in (home / '.claude.json',home / '.claude/settings.json',home / '.claude/settings.local.json'):
            servers.update(read(path).get('mcpServers',{}))
        mcp = [{'name':k, 'state':'OFF' if v.get('disabled') else '등록됨'}
               for k,v in servers.items() if isinstance(v,dict)]
    else:
        raise ValueError('agent')
    for market, path in sources:
        try:
            if not path.is_file():
                warnings.append(market)
                continue
            for item in read(path).get('plugins',[]):
                name = str(item.get('name','')) + '@' + market
                if not ID.fullmatch(name) or item.get('policy',{}).get('installation') in ('NOT_AVAILABLE','DISABLED'):
                    continue
                row = entries.setdefault(name, {'name':name,'state':'미설치'})
                if isinstance(item.get('version'),str):
                    row['available'] = item['version'][:72]
        except (OSError,ValueError,TypeError,AttributeError):
            warnings.append(market)
    return {'plugins':sorted(entries.values(), key=lambda x:x['name'].lower()), 'mcp':mcp, 'warnings':warnings}


def codex_toggle(home, name, value):
    # Rewrite only a literal boolean inside the exact plugin table. Reject more
    # complex TOML rather than reserialize credentials, hooks or managed config.
    path = home / '.codex/config.toml'
    if path.is_symlink() or not path.is_file():
        raise ValueError('config')
    original = path.read_bytes()
    raw = original.decode('utf-8-sig')
    expected = copy.deepcopy(tomllib.loads(raw))
    plugin = expected['plugins'][name]
    if plugin.get('enabled') is not (not value):
        raise ValueError('stale')
    plugin['enabled'] = value
    table = re.search(r'(?m)^\[plugins\.["\']' + re.escape(name) + r'["\']\][ \t]*(?:#.*)?\r?$',raw)
    if not table:
        raise ValueError('unknown format')
    start = table.end()
    end = raw.find('\n[', start)
    body = raw[start:end if end>=0 else None]
    match = re.search(r'(?m)^enabled[ \t]*=[ \t]*(true|false)[ \t]*(?:#.*)?\r?$',body)
    if not match:
        raise ValueError('unknown format')
    after = raw[:start+match.start(1)] + str(value).lower() + raw[start+match.end(1):]
    if tomllib.loads(after) != expected:
        raise ValueError('unsafe edit')
    out = original[:len(original)-len(raw.encode())] + after.encode()
    backups = home / '.local/state/ultra-herdr/extensions'
    backups.mkdir(mode=0o700, parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(out)
    tmp = Path(f.name)
    try:
        with os.fdopen(os.open(backups / (uuid.uuid4().hex + '.toml'),
                               os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600),'wb') as backup:
            backup.write(original)
        if path.read_bytes() != original:
            raise ValueError('concurrent edit')
        os.replace(tmp,path)
        if path.read_bytes() != out:
            raise ValueError('read back')
    finally:
        tmp.unlink(missing_ok=True)


def execute(home, request):
    agent = request['agent']
    data = catalog(home,agent)
    action = request.get('action')
    if action is None:
        return data
    name = request['name']
    if action == 'check' and re.fullmatch(r'[A-Za-z0-9][\w.-]{0,119}', name, re.ASCII):
        mcp = next(row for row in data['mcp'] if row['name']==name)
        args = [shutil.which(agent.lower()), 'mcp','get',name]
        if agent == 'Codex':
            args.append('--json')
        result = subprocess.run(args,cwd=home,timeout=30,stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        if result.returncode:
            mcp['state'] = 'CLI 조회 실패'
        elif agent=='Codex':
            mcp['state'] = '설정 확인' if json.loads(result.stdout).get('enabled',True) else 'OFF'
        else:
            status = {'connected':'연결됨','needs authentication':'인증 필요','failed':'연결 실패',
                      'pending approval':'승인 대기','not checked':'미확인','disabled':'OFF'}
            text = result.stdout.decode('utf-8','replace').lower()
            mcp['state'] = next((v for k,v in status.items() if re.search(r'status:[^\n]*?\b'+k+r'\b',text)),'미확인')
        return data
    row = next((r for r in data['plugins'] if r['name']==name),None)
    if not row or not ID.fullmatch(name) or row['state']!=request['state']:
        raise ValueError('stale')
    allowed = {'미설치':['install'],'OFF':['enable'],'ON':['disable'],'설치됨':['enable']}[row['state']]
    if agent=='Claude' and row['state']!='미설치':
        allowed.append('update')
    if action not in allowed:
        raise ValueError('not available')
    if agent=='Codex' and action!='install':
        codex_toggle(home,name,action=='enable')
    else:
        binary = shutil.which(agent.lower())
        if not binary:
            raise ValueError('missing executable')
        args = [binary,'plugin','add',name,'--json'] if agent=='Codex' else [
            binary,'plugin',action,name,'--scope','user','--json']
        result = subprocess.run(args,cwd=home,timeout=100,stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        if result.returncode:
            raise ValueError('cli')
    data = catalog(home,agent)
    updated = next((r for r in data['plugins'] if r['name']==name),None)
    if not updated or updated['state']=='미설치' or (action in ('enable','disable') and
            updated['state']!=('ON' if action=='enable' else 'OFF')):
        raise ValueError('read back')
    return data


if __name__=='__main__':
    try:
        print(json.dumps(execute(Path.home(),json.loads(sys.argv[1])),ensure_ascii=True))
    except Exception:
        print('{"error":true}')
        sys.exit(1)
