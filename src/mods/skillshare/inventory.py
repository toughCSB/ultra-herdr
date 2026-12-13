"""Read user-level inventory for the current host. Never emit commands, URLs or credentials."""
import json
import re
import sys
import tomllib
from pathlib import Path


def inventory(home):
    items, failures = {}, []

    def add(agent, kind, name, source, status=''):
        if not isinstance(name, str) or not name:
            return
        # Merge aliases of the same agent or hook event without merging runtimes.
        key = (agent, kind, name)
        row = items.setdefault(key, dict(agent=agent, kind=kind, name=name, sources=[], status=status))
        if source not in row['sources']:
            row['sources'].append(source)

    def read(rel):
        p = home / rel
        if not p.exists():
            return {}
        try:
            data = p.read_text(encoding='utf-8-sig')
            value = tomllib.loads(data) if p.suffix == '.toml' else json.loads(data)
            if isinstance(value, dict):
                return value
        except (ValueError, OSError, UnicodeError):
            pass
        failures.append(rel)
        return {}

    def section(data, name):
        value = data.get(name)
        return value if isinstance(value, dict) else {}

    for agent, base, ext in [('Codex', '.codex', '.toml'), ('Claude', '.claude', '.md')]:
        for sub, pattern, kind in [('agents', '*' + ext, 'agents'), ('commands', '*.md', 'extras'),
                                   ('rules', '*.rules' if agent == 'Codex' else '*.md', 'extras')]:
            folder = home / base / sub
            for path in sorted(folder.rglob(pattern)):
                relative = path.relative_to(folder)
                if any(p.startswith('.') for p in relative.parts) or not path.is_file():
                    continue
                name = relative.with_suffix('').as_posix()
                add(agent, kind, name if kind == 'agents' else sub + '/' + name,
                    path.relative_to(home).as_posix())
        paths = (['.codex/config.toml', '.codex/hooks.json'] if agent == 'Codex'
                 else ['.claude/settings.json', '.claude/settings.local.json', '.claude.json'])
        for rel in paths:
            data = read(rel)
            if rel == '.codex/config.toml':
                for name, entry in section(data, 'agents').items():
                    if isinstance(entry, dict):
                        add(agent, 'agents', name, rel)
            for name, server in section(data, 'mcp_servers' if agent == 'Codex' else 'mcpServers').items():
                if isinstance(server, dict):
                    disabled = server.get('enabled') is False or server.get('disabled') is True
                    add(agent, 'mcp', name, rel, 'OFF' if disabled else '')
            for event, rules in section(data, 'hooks').items():
                if isinstance(rules, list) and rules and re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]*', event):
                    add(agent, 'hooks', event, rel)
    return {'items': list(items.values()), 'failures': failures}


if __name__ == '__main__':
    print(json.dumps(inventory(Path.home()), ensure_ascii=True, separators=(',', ':')))
