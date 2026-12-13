import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'src/mods/skillshare/inventory.py'
spec = importlib.util.spec_from_file_location('inventory', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class Inventory(unittest.TestCase):
    def test_only_public_labels_deduplicated_per_agent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def write(rel, text):
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(text, encoding='utf-8')
            write('.codex/config.toml', '[agents.plan]\nconfig_file="agents/plan.toml"\n'
                  '[mcp_servers.local]\nargs=["sensitive"]\n[hooks]\nStop=[{command="sensitive"}]\n'
                  '[hooks.state]\nsensitive=true')
            write('.codex/agents/plan.toml', 'sensitive')
            write('.codex/agents/plan.toml.bak', 'sensitive')
            write('.claude/agents/plan.md', 'sensitive')
            write('.claude/commands/main.md', 'sensitive')
            write('.codex/hooks.json', '{"hooks":{"Stop":[{"command":"sensitive"}]}}')
            write('.claude.json', '{"other":{"sensitive":true}}')
            result = module.inventory(root)
            self.assertFalse(result['failures'])
            self.assertNotIn('sensitive', json.dumps(result))
            self.assertCountEqual([r['kind'] for r in result['items']],
                                  ['agents','agents','hooks','mcp','extras'])
            write('.claude.json', '{')
            self.assertEqual(module.inventory(root)['failures'], ['.claude.json'])
