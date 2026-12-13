import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'extensions', Path(__file__).resolve().parents[1] / 'src/mods/skillshare/extensions.py')
extensions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extensions)


class ExtensionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.path = self.home / '.codex/config.toml'
        self.path.parent.mkdir()
        self.original = (b'\xef\xbb\xbf[plugins."example@local"]\r\nenabled = true # pinned\r\n'
                         b'[plugins."other@local"]\r\nenabled = true\r\n[mcp_servers.example]\r\n'
                         b'url="keep-private"\r\n[marketplaces.local]\r\nsource_type="git"\r\n')
        self.path.write_bytes(self.original)
        self.request = dict(agent='Codex', name='example@local', action='disable', state='ON')

    def test_change_only_exact_table_and_reject_stale_click(self):
        result = extensions.execute(self.home,self.request)
        self.assertNotIn('keep-private',json.dumps(result))
        self.assertEqual(self.path.read_bytes(),self.original.replace(b'true',b'false',1))
        self.assertEqual(next((self.home / '.local/state/ultra-herdr/extensions').glob('*.toml')).read_bytes(),
                         self.original)
        with self.assertRaises(ValueError):
            extensions.execute(self.home,self.request)
        extensions.execute(self.home,{**self.request,'action':'enable','state':'OFF'})
        self.assertEqual(self.path.read_bytes(),self.original)

    def test_unrecognized_toml_and_unlisted_install_fail_closed(self):
        raw = self.original.replace(b'enabled = true',b'  enabled = true')
        self.path.write_bytes(raw)
        with self.assertRaises(ValueError):
            extensions.execute(self.home,self.request)
        with patch.object(extensions.subprocess,'run') as run:
            for name in ['example@local','unknown@local','-bad','a@a;echo']:
                with self.assertRaises(ValueError):
                    extensions.execute(self.home,dict(agent='Codex',name=name,action='install',state='미설치'))
            run.assert_not_called()
        self.assertEqual(self.path.read_bytes(),raw)

    def test_claude_only_user_scope_and_redact_commands(self):
        root = self.home / '.claude/plugins'
        root.mkdir(parents=True)
        (root/'installed_plugins.json').write_text(json.dumps({'plugins':{
            'one@local':[{'scope':'user','version':'1.0'}], 'two@local':[{'scope':'project'}]}}))
        settings = root.parent / 'settings.json'
        settings.write_text('{"enabledPlugins":{"one@local":true},"mcpServers":{"test":{"command":"hidden"}}}')
        listing = extensions.catalog(self.home,'Claude')
        self.assertEqual([x['name'] for x in listing['plugins']], ['one@local'])
        self.assertNotIn('hidden',json.dumps(listing))
        def disable(args,**kwargs):
            self.assertEqual(args,['claude','plugin','disable','one@local','--scope','user','--json'])
            settings.write_text('{"enabledPlugins":{"one@local":false}}')
            return extensions.subprocess.CompletedProcess(args,0)
        with patch.object(extensions.shutil,'which',return_value='claude'), \
             patch.object(extensions.subprocess,'run',side_effect=disable):
            result = extensions.execute(self.home,dict(agent='Claude', name='one@local', state='ON',action='disable'))
            self.assertEqual(result['plugins'][0]['state'],'OFF')
