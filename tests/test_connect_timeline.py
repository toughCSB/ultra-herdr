import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import unittest

spec=importlib.util.spec_from_file_location(
    'timeline_connect',Path(__file__).resolve().parents[1]/'src/mods/ultra-tools/timeline.py')
timeline=importlib.util.module_from_spec(spec)
spec.loader.exec_module(timeline)


class ConnectTimelineTests(unittest.TestCase):
    def test_metadata_and_links_hide_query_tokens(self):
        row=timeline.turn('one',1700000000000,'see https://example.org/a?token=private https://user:pass@example.org/private')
        timeline.tool(row,'Bash',{'command':'node --password secret'})
        timeline.tool(row,'Edit',{'file_path':'src/app.js'})
        row['reply']='Read https://example.org/b#secret'
        data=timeline.compact(row,False)
        self.assertEqual(data['tools'],['Bash','Edit'])
        self.assertEqual(data['programs'],['node'])
        self.assertEqual(data['paths'],['src/app.js'])
        self.assertEqual(data['links'],['https://example.org/a','https://example.org/b'])
        self.assertNotIn('private',str(data['links']))
        self.assertNotIn('password',str(data['programs']))

    def test_invalid_tool_name_is_not_listed(self):
        row=timeline.turn('one',1700000000000,'question')
        timeline.tool(row,'bad name with spaces',{})
        self.assertEqual(timeline.compact(row,False)['tools'],[])

    def test_codex_categorizes_tool_names_without_arguments(self):
        db=sqlite3.connect(':memory:')
        db.row_factory=sqlite3.Row
        self.addCleanup(db.close)
        db.executescript('''
          CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at,
            duration_ms,rollout_byte_offset,rollout_end_byte_offset);
          CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,item_json);
        ''')
        db.execute('insert into thread_turns values ("s","t",1,"completed",1700000000000,null,null,null,null)')
        events=[('userMessage',{'content':[{'type':'text','text':'inspect'}]}),
                ('mcpToolCall',{'tool':'search_query','arguments':{'secret':'private'}}),
                ('dynamicToolCall',{'tool':'custom_tool','arguments':'private'}),
                ('webSearch',{'query':'private'}),
                ('collabAgentToolCall',{'tool':'send_input','prompt':'private'})]
        db.executemany('insert into thread_items values ("s","t",?,?,?)',
                       [(i,kind,json.dumps(data)) for i,(kind,data) in enumerate(events)])
        result=timeline.compact(timeline.codex_turns(db,'s',io.BytesIO(),8,None)[0],False)
        self.assertEqual(result['tools'],['custom_tool','search_query','send_input','webSearch'])
        self.assertNotIn('private',str(result))


if __name__=='__main__':
    unittest.main()
