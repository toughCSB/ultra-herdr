import importlib.util
import io
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'timeline', Path(__file__).resolve().parents[1]/'src/mods/ultra-tools/timeline.py')
timeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(timeline)
SID = '00000000-1234-1234-1234-1234567890ab'
OTHER = '11111111-1234-1234-1234-1234567890ab'
NOW = '2026-12-12T12:00:00Z'


class TimelineTests(unittest.TestCase):
    def test_hc_chat_reads_only_complete_envelopes(self):
        text='<hc from="sv/t2 helper">완료</hc>'
        self.assertIsNone(timeline.hc_message("example "+text, 1, "e"))
        self.assertIsNone(timeline.hc_message('<hc>exit</hc>', 1, "e"))
        ev=dict(type='user',sessionId=SID,uuid='e',timestamp=NOW,message=dict(content=text))
        result=timeline.claude_chat([ev,{**ev,'type':'assistant'},{**ev,'sessionId':OTHER}],SID)
        self.assertEqual([(v['sender'],v['text']) for v in result],[('sv/t2','완료')])

    def test_codex_chat_keeps_results_and_drops_internal_prompts(self):
        db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('create table thread_items(thread_id,item_id,created_at_ms,item_type,item_json,rollout_ordinal)')
        def put(i,kind,data):
            db.execute('insert into thread_items values (?,?,?,?,?,?)',(SID,str(i),i,kind,json.dumps(data),i))
        msg=dict(content=[dict(type="text",text='<hc from="t1 lead">hello</hc>')])
        put(1,'userMessage',msg)
        put(2,'agentMessage',msg)
        job=dict(senderThreadId=SID,receiverThreadIds=[OTHER],prompt='internal')
        put(3,'collabAgentToolCall',dict(**job,tool='spawnAgent'))
        done=dict(**job,tool='wait',agentsStates={OTHER:{'status':'completed','message':'ok'}})
        put(4,'collabAgentToolCall',done)
        put(5,'collabAgentToolCall',done)
        rows=timeline.codex_chat(db,SID)
        self.assertEqual([rows[0]['text'],rows[-1]['text']],['hello','ok'])
        self.assertEqual(len(rows),3)
        self.assertNotIn('internal',str(rows))

    def test_codex_lock_owner_excludes_subagent_and_rejects_two_roots(self):
        db=sqlite3.connect(':memory:')
        db.row_factory=sqlite3.Row
        self.addCleanup(db.close)
        db.execute('create table threads(id,source,archived)')
        db.executemany('insert into threads values(?,?,0)',[(SID,'cli'),(OTHER,'subagent')])
        root=Path('codex')
        t=dict(labels={},created_ms=1,pid=2,foreground={'name':'codex.exe','pid':3})
        files=[root/'thread-writer-locks'/(sid+'.lock') for sid in (SID,OTHER)]
        with patch.object(timeline,'open_files',return_value=files):
            self.assertEqual(timeline.codex_session(t,root,db)['id'],SID)
            db.execute("update threads set source='cli'")
            with self.assertRaises(timeline.Unavailable):
                timeline.codex_session(t,root,db)

    def test_claude_filters_sidechains_and_preserves_the_answer(self):
        def event(kind, content, **kw):
            return dict(sessionId=SID, uuid='u', timestamp=NOW, type=kind,
                        message={'id':'same','content':content,'usage':{'output_tokens':17}}, **kw)
        a = event('assistant',[{'type':'text','text':'최종 답변'}])
        a['message']['stop_reason']='end_turn'
        rows=timeline.claude_turns([
            event('user','진짜 질문'),
            event('assistant',[{'type':'thinking','thinking':'secret'},
                               {'type':'tool_use','name':'Edit','input':{'file_path':'notes.md'}},
                               {'type':'tool_use','name':'Bash','input':{'command':'node --key secret'}}]),
            event('user',[{'type':'tool_result','content':'secret'}]),
            a,event('user','secret',isCompactSummary=True),
            event('assistant',[{'type':'text','text':'secret'}],isSidechain=True),
            {**event('user','secret'),'sessionId':OTHER}],SID)
        self.assertEqual(len(rows),1)
        result=timeline.compact(rows[0],True)
        self.assertEqual((result['tokens'],result['reply'],result['status']),(17,'최종 답변','done'))
        self.assertEqual(result['paths'],['notes.md'])
        self.assertEqual(result['programs'],['node'])
        self.assertNotIn('secret',str(result))

    def test_agy_only_explicit_inputs_and_planner_answers(self):
        events=[dict(type='USER_INPUT',step_index=0,source='USER_EXPLICIT',created_at=NOW,
                     content='<USER_REQUEST>한글</USER_REQUEST><ADDITIONAL_METADATA>secret'),
                dict(type='PLANNER_RESPONSE',source='MODEL',created_at=NOW,thinking='secret',output_tokens=18,
                     tool_calls=[dict(name='run_command',args={'CommandLine':'git status --secret'}),
                                 dict(name='write_file',args={'Path':'a.py','Content':'secret'})]),
                dict(type='GENERIC',source='MODEL',created_at=NOW,content='secret'),
                dict(type='PLANNER_RESPONSE',source='MODEL',created_at=NOW,content='완료',output_tokens=7,status='DONE')]
        result=timeline.compact(timeline.agy_turns(events)[0],True)
        self.assertEqual(result['prompt'],'한글')
        self.assertEqual(result['reply'],'완료')
        self.assertEqual(result['tokens'],25)
        self.assertEqual(result['paths'],['a.py'])
        self.assertNotIn('secret',str(result))

    def test_codex_uses_exact_thread_turn_and_cumulative_tokens(self):
        db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.row_factory=sqlite3.Row
        db.executescript('''
        CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at,
                                  duration_ms,rollout_byte_offset,rollout_end_byte_offset);
        CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,item_json);
        ''')
        def record(sid,tokens):
            return json.dumps(dict(type='token_usage_record',payload=dict(thread_id=sid,turn_id='turn',
                turn_token_usage={'output_tokens':tokens})))+'\n'
        log=(record(SID,3)+record(SID,10)+record(OTHER,222)).encode()
        for sid in [SID,OTHER]:
            db.execute('insert into thread_turns values (?, ?,1,"completed",1000,1004,4000,0,?)',(sid,'turn',len(log)))
            events=[('userMessage',dict(content=[dict(type='text',text='yes' if sid==SID else 'secret')])),
                    ('reasoning',dict(content='secret')),
                    ('agentMessage',dict(text='secret',phase='commentary')),
                    ('fileChange',dict(changes=[dict(path='source',diff='secret')])),
                    ('commandExecution',dict(command='python3 secret',aggregatedOutput='secret')),
                    ('agentMessage',dict(text='reply',phase='final_answer'))]
            db.executemany('insert into thread_items values (?, ?, ?, ?, ?)',
                           [(sid,'turn',i,typ,json.dumps(data)) for i,(typ,data) in enumerate(events)])
        result=timeline.compact(timeline.codex_turns(db,SID,io.BytesIO(log),8,None)[0],True)
        self.assertEqual((result['tokens'],result['programs'],result['paths']),(10,['python3'],['source']))
        self.assertNotIn('secret',str(result))

    def test_no_latest_folder_fallback_or_stale_detail(self):
        with TemporaryDirectory() as tmp:
            home=Path(tmp)
            base=home/'.gemini/antigravity-cli'
            logs=base/'brain'/SID/'.system_generated/logs'
            logs.mkdir(parents=True)
            (logs/'transcript.jsonl').write_text(json.dumps(dict(type='USER_INPUT',source='USER_EXPLICIT',
                content='prompt',created_at=NOW,step_index=1))+'\n{"incomplete":')
            locks=[base/'presence'/(s+'.lock') for s in (SID,OTHER)]
            t=dict(address='t1',created_ms=10,state='live',foreground={'pid':10},status={'app':'antigravity'},
                   labels={'herdr.space':'sp1','herdr.tab':'oldtab'})
            q=dict(id='t1',created=10,tab='moved',space='sp1',app='antigravity')
            with patch.object(timeline,'open_files',return_value=locks[:1]):
                self.assertEqual(timeline.read_one(t,q,8,home)['rows'][0]['prompt'],'prompt')
                for update in [dict(created=11),dict(space='different'),dict(key='1',sid=OTHER)]:
                    with self.assertRaises(timeline.Unavailable):
                        timeline.read_one(t,{**q,**update},8,home)
            for files in ([],locks):
                with patch.object(timeline,'open_files',return_value=files),self.assertRaises(timeline.Unavailable):
                    timeline.read_one(t,q,8,home)
