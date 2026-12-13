import importlib.util
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


MODULE = Path(__file__).resolve().parents[1] / 'src/mods/ultra-tools/sessions.py'
spec = importlib.util.spec_from_file_location('ultra_sessions', MODULE)
sessions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sessions)
SID = '01900001-0000-7000-8000-000000000008'


class SessionsTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.folder = self.home / 'project'
        self.folder.mkdir()
        codex = self.home / '.codex'
        codex.mkdir()
        db = sqlite3.connect(codex / 'state_5.sqlite')
        db.execute('CREATE TABLE threads (id TEXT,cwd TEXT,title TEXT,first_user_message TEXT,source TEXT,updated_at_ms INTEGER,updated_at TEXT,archived INTEGER)')
        db.execute('INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)',
                   (SID, str(self.folder), '작업', '', 'user', 1797000000000, '', 0))
        db.execute('INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)',
                   ('11111111-1111-1111-1111-111111111111', str(self.folder), '하위', '', 'subagent', 1797000000001, '', 0))
        db.commit()
        db.close()
        claude = self.home / '.claude' / 'projects' / 'project'
        claude.mkdir(parents=True)
        self.claude_id = '22222222-2222-2222-2222-222222222222'
        (claude / (self.claude_id + '.jsonl')).write_text(
            json.dumps({'type':'mode','sessionId':self.claude_id})+'\n'+
            json.dumps({'type':'user','sessionId':self.claude_id,'cwd':str(self.folder),
                        'message':{'content':'Claude 작업'}})+'\n')
        session_dir = self.home / '.claude' / 'sessions'
        session_dir.mkdir()
        (session_dir / '123.json').write_text(json.dumps({'pid':123,'cwd':str(self.folder),'sessionId':self.claude_id}))

    def test_list_and_verify_exact_identity(self):
        with patch.object(Path, 'home', return_value=self.home), patch.dict('os.environ', {'CODEX_HOME':str(self.home/'.codex')}):
            rows=sessions.rows()['rows']
            self.assertEqual({r['id'] for r in rows},{SID,self.claude_id})
            self.assertTrue(sessions.verify('Codex',SID,str(self.folder))['ok'])
            self.assertTrue(sessions.verify('Claude',self.claude_id,str(self.folder))['ok'])
            self.assertFalse(sessions.verify('Codex',SID,str(self.home))['ok'])
            self.assertFalse(sessions.verify('Claude',self.claude_id,str(self.home))['ok'])
            self.assertFalse(sessions.verify('Codex','--last',str(self.folder))['ok'])
            self.assertEqual(sessions.live_claude([{'address':'t1','pid':123,'cwd':str(self.folder)}]),{'t1':self.claude_id})
            self.assertEqual(sessions.live_claude([{'address':'t1','pid':123,'cwd':str(self.home)}]),{})

    def test_restart_only_sends_to_verified_idle_agent_and_same_shell(self):
        payload=dict(agent="Codex",id=SID,cwd=str(self.folder),created=5,address="t47")
        proof=dict(created=5,rootPid=2,agentPid=9,id=SID)
        initial=dict(argv=["/bin/zsh"],state="live",pid=2,created_ms=5,
                     foreground=dict(pid=9,cwd=str(self.folder)),status=dict(app="codex",state="idle"),
                     labels={"ultra.resume":json.dumps(proof)})
        shell={**initial,"foreground":dict(pid=2,cwd=str(self.folder)),"status":None}
        sent=[]
        def fake(*args):
            if args[0]=="get":
                return shell if sent else initial
            sent.append(args)
        with patch.object(sessions,"verify",return_value={"ok":True}):
            sessions.restart(payload,fake,lambda _:None)
            self.assertEqual(sent[0],("send","--if","idle","t47","/exit"))
            self.assertIn("codex --no-daemon resume "+SID,sent[1][-1])
            sent.clear()
            shell["created_ms"]=12
            with self.assertRaises(ValueError):
                sessions.restart(payload,fake,lambda _:None)
            self.assertEqual(len(sent),1)
            sent.clear()
            initial["status"]["state"]="working"
            with self.assertRaises(ValueError):
                sessions.restart(payload,fake,lambda _:None)
            self.assertFalse(sent)

    def test_other_providers_only_accept_bound_workspaces(self):
        root=self.home/".gemini/antigravity-cli"
        (root/"conversations").mkdir(parents=True)
        (root/"conversations"/(SID+".db")).touch()
        db=sqlite3.connect(root/"conversation_summaries.db")
        db.execute("CREATE TABLE conversation_summaries(conversation_id,workspace_uris,title,last_modified_time,parent_conversation_id,nesting_depth)")
        db.execute("INSERT INTO conversation_summaries VALUES(?,?,?,?,?,?)",(SID,json.dumps([self.folder.as_uri()]),"project","2026-01-01",None,0))
        db.commit()
        db.close()
        root=self.home/".grok/sessions"
        folder=root/"project"/SID
        folder.mkdir(parents=True)
        (folder/"summary.json").write_text(json.dumps({"info":{"id":SID,"cwd":str(self.folder)}}))
        db=sqlite3.connect(root/"session_search.sqlite")
        db.execute("CREATE TABLE session_docs(session_id,cwd,title,updated_at)")
        db.execute("INSERT INTO session_docs VALUES(?,?,?,?)",(SID,str(self.folder),"project",123))
        db.commit()
        db.close()
        with patch.object(Path,"home",return_value=self.home):
            for agent in ["AGY","Grok"]:
                self.assertTrue(sessions.verify(agent,SID,str(self.folder))["ok"])
                self.assertFalse(sessions.verify(agent,SID,str(self.home))["ok"])

    def test_missing_folder_blocks_resume(self):
        with patch.object(Path, 'home', return_value=self.home):
            self.folder.rmdir()
            self.assertFalse(sessions.verify('Claude',self.claude_id,str(self.folder))['ok'])


if __name__ == '__main__':
    unittest.main()
