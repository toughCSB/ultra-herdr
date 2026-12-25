"""Read only the conversations bound to the requested live Herdr panes."""
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from contextlib import closing, nullcontext
from datetime import datetime
from urllib.parse import urlsplit, urlunsplit

UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.I)
APPS = {'codex', 'claude-code', 'antigravity'}


class Unavailable(Exception):
    pass


def terminals(requests, core):
    # One local connection. Never use a remote address on this side of the call.
    args = [{'method':'hello', 'params':{'generation':1}}]
    for row in requests:
        if not re.fullmatch('t[a-z0-9]+', row['id']) or row['app'] not in APPS:
            raise ValueError('terminal')
        args.append({'method':'terminal.get', 'params':{'terminal':row['id']}})
    batch = ''.join(json.dumps(dict(q, id=i, jsonrpc='2.0'))+'\n' for i,q in enumerate(args))
    result = subprocess.run(['hc','connect'],input=batch.encode(),capture_output=True,timeout=6,check=True)
    messages = [json.loads(line) for line in result.stdout.splitlines()]
    replies = {r['id']:r.get('result') for r in messages if 'id' in r}
    if not core or replies[0]['core']['id'] != core:
        raise Unavailable('다른 기기에 연결되었습니다.')
    return [replies.get(i+1) for i in range(len(requests))]


def windows_locks(pid, folder):
    """Read only the Windows lock owners for this user's conversation IDs."""
    from ctypes import WinDLL, Structure, byref, create_unicode_buffer
    from ctypes.wintypes import DWORD, WCHAR, LPCWSTR, FILETIME, BOOL

    class ProcessInfo(Structure):
        _fields_ = [('pid',DWORD),('start',FILETIME),('app',WCHAR*256),('service',WCHAR*64),
                    ('kind',DWORD),('status',DWORD),('session',DWORD),('restartable',BOOL)]

    rm = WinDLL('rstrtmgr.dll')
    def owns(files):
        handle = DWORD()
        if rm.RmStartSession(byref(handle),0,create_unicode_buffer(33)):
            raise Unavailable('Windows에서 세션을 확인할 수 없습니다.')
        try:
            paths = (LPCWSTR*len(files))(*(str(f) for f in files))
            if rm.RmRegisterResources(handle,len(files),paths,0,None,0,None):
                raise Unavailable('대화 잠금 파일을 확인하지 못했습니다.')
            needed, count, reasons = DWORD(), DWORD(32), DWORD()
            info = (ProcessInfo*count.value)()
            if rm.RmGetList(handle,byref(needed),byref(count),info,byref(reasons)):
                raise Unavailable('대화 사용 상태를 읽지 못했습니다.')
            return any(info[i].pid==pid for i in range(count.value))
        finally:
            rm.RmEndSession(handle)

    def matches(files):
        if not files or not owns(files):
            return []
        if len(files)==1:
            return files
        half=len(files)//2
        return matches(files[:half])+matches(files[half:])

    return matches([f for f in folder.glob('*.lock') if UUID.fullmatch(f.stem) and not f.is_symlink()])


def processes(pid, program):
    """Only immediate children of a CLI wrapper can supply the owning process."""
    if os.name == 'nt':
        try:
            import psutil
        except ImportError:
            if program not in ('claude','codex','agy'):
                return []
            query = (f'Get-CimInstance Win32_Process -Filter "ParentProcessId={int(pid)}" | '
                     f'Where-Object Name -eq "{program}.exe" | Select-Object -ExpandProperty ProcessId')
            out = subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command',query],timeout=5)
            return [int(line) for line in out.splitlines() if line.isdigit()]
        try:
            parent = psutil.Process(pid)
            return [p.pid for p in parent.children() if p.name().lower() == program+'.exe']
        except psutil.Error as exc:
            raise Unavailable('실행 프로세스가 변경되었습니다.') from exc
    ps = subprocess.run(['/bin/ps','-axo','pid=,ppid=,comm='],capture_output=True,timeout=3)
    rows = (line.split(None,2) for line in ps.stdout.decode('utf8','replace').splitlines())
    return [int(p) for p,ppid,exe in rows if ppid==str(pid) and Path(exe).name==program]


def open_files(pid, locks):
    if os.name == 'nt':
        try:
            import psutil
        except ImportError:
            return windows_locks(pid, locks)
        try:
            return [Path(f.path) for f in psutil.Process(pid).open_files()]
        except psutil.Error as exc:
            raise Unavailable('대화 파일 연결을 확인하지 못했습니다.') from exc
    result = subprocess.run(['/usr/sbin/lsof','-nP','-p',str(pid),'-Fn'],capture_output=True,timeout=4)
    return [Path(line[1:]) for line in result.stdout.decode('utf8','replace').splitlines() if line.startswith('n/')]


def unique(values):
    ids = {s for s in values if isinstance(s,str) and UUID.fullmatch(s)}
    if len(ids) != 1:
        raise Unavailable('대화 ID를 하나로 확인할 수 없습니다.')
    return ids.pop()


def readonly(path):
    db = sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=0.4)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA query_only=ON')
    return db


def codex_session(t, root, db):
    fg,labels = t['foreground'],t['labels']
    ids = set()
    for key,field in [('ultra.codex-task','session'),('ultra.resume','id')]:
        proof = json.loads(labels.get(key) or '{}')
        if (proof.get('created')==t['created_ms'] and proof.get('agentPid')==fg['pid']
                and proof.get('rootPid')==t['pid'] and proof.get(field)):
            ids.add(proof[field])
    if not ids:
        pid = fg['pid']
        pids = [pid] if Path(fg['name']).stem.lower()=='codex' else processes(pid,'codex')
        # A single process can also keep its subagents' rollout files open.
        locks = root/'thread-writer-locks'
        for p in pids:
            for f in open_files(p,locks):
                if f.is_relative_to(root/'sessions') and f.name.startswith('rollout-') and f.suffix=='.jsonl':
                    sid = f.stem[-36:]
                elif f.parent==locks and f.suffix=='.lock':
                    sid = f.stem
                else:
                    continue
                if UUID.fullmatch(sid):
                    row = db.execute('SELECT source,archived FROM threads WHERE id=?',(sid,)).fetchone()
                    if row and not row['archived'] and 'subagent' not in str(row['source']):
                        ids.add(sid)
    sid = unique(ids)
    thread = db.execute('SELECT * FROM threads WHERE id=? AND archived=0',(sid,)).fetchone()
    if not thread or 'subagent' in str(thread['source']):
        raise Unavailable('주 대화 기록을 확인할 수 없습니다.')
    return thread


def claude_session(pid, root):
    def pid_session(p):
        f = root/'sessions'/f'{p}.json'
        if not f.is_file():
            return None
        data = json.loads(f.read_bytes())
        return data.get('sessionId') if data.get('pid')==p else None
    direct = pid_session(pid)
    sid = unique([direct] if direct else (pid_session(p) for p in processes(pid,'claude')))
    candidates = list((root/'projects').glob('*/'+sid+'.jsonl'))
    if len(candidates)!=1:
        raise Unavailable('Claude 대화 파일을 확인할 수 없습니다.')
    return sid,candidates[0]


def agy_session(pid, root):
    pids = list(dict.fromkeys([pid, *processes(pid, 'agy')]))
    sid = unique(f.stem for p in pids for f in open_files(p,root/'presence') if f.parent==root/'presence' and f.suffix=='.lock')
    logs = root/'brain'/sid/'.system_generated/logs'
    for name in ['transcript_full.jsonl','transcript.jsonl']:
        if (logs/name).is_file():
            return sid,logs/name
    raise Unavailable('AGY가 이 대화의 기록을 아직 저장하지 않았습니다.')


def millis(value):
    if isinstance(value,(int,float)):
        return int(value*1000 if value < 10**11 else value)
    if value:
        return int(datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()*1000)
    return None


def clean(text,limit):
    text = re.sub(r'<oai-mem-citation>[\s\S]*?(?:</oai-mem-citation>|$)','',str(text or ''))
    text = re.sub(r'[\x00-\x08\x0b-\x1f\x7f]','',text).strip()
    return text[:limit]+('…' if len(text)>limit else '')


def turn(key,start,prompt):
    return dict(key=str(key),at=millis(start),prompt=prompt,reply='',files=set(),cmds=[],tools=set(),
                status='recorded',end=None,tokens=None)


def tool(row, name, data):
    if isinstance(name,str) and re.fullmatch(r'[\w.:-]{1,80}',name):
        row['tools'].add(name)
    if name in ('Bash','PowerShell','run_command','commandExecution'):
        command = data.get('command') or data.get('CommandLine') or ''
        # Do not expose credentials or command arguments.
        executable = re.match(r'^\s*(?:[\w./\\:-]+[/\\])?([a-zA-Z0-9_.-]{1,40})(?=\s|$)',command)
        row['cmds'].append(executable[1] if executable else 'shell')
    if name in ('Write','Edit','MultiEdit','NotebookEdit','edit_file','write_file','fileChange'):
        file = data.get('file_path') or data.get('notebook_path') or data.get('Path') or data.get('path')
        if isinstance(file,str) and file:
            row['files'].add(clean(file,400))


def json_lines(path):
    # Only complete records from a bounded window. Ignore an unfinished trailing write.
    with path.open('rb') as f:
        offset = max(0,f.seek(0,2)-16*1024*1024)
        f.seek(offset)
        if offset:
            f.readline()
        for line in f:
            try:
                obj = json.loads(line)
            except (ValueError,UnicodeError):
                continue
            if isinstance(obj,dict):
                yield obj


def agy_turns(rows):
    turns = []
    for item in rows:
        kind,at = item.get('type'),item.get('created_at')
        if kind=='USER_INPUT' and item.get('source')=='USER_EXPLICIT':
            content = item.get('content') or ''
            prompt = re.search(r'<USER_REQUEST>(.*?)</USER_REQUEST>',content,re.S)
            text = prompt[1] if prompt else content.split('<ADDITIONAL_METADATA>')[0]
            if at and text.strip():
                turns.append(turn(item['step_index'],at,text))
        elif turns and kind=='PLANNER_RESPONSE' and item.get('source')=='MODEL':
            row = turns[-1]
            if isinstance(item.get('output_tokens'),int):
                row['tokens'] = (row['tokens'] or 0)+item['output_tokens']
            for call in item.get('tool_calls') or []:
                tool(row,call.get('name'),call.get('args') or {})
            if item.get('content') and not item.get('tool_calls'):
                row['reply'] = item['content']
                row['status'] = 'done' if item.get('status')=='DONE' else 'recorded'
                row['end'] = millis(at)
            if item.get('status')=='ERROR':
                row.update(status='error',end=millis(at))
    return turns


def claude_turns(rows,sid):
    turns,usage = [],{}
    for item in rows:
        if item.get('sessionId')!=sid or item.get('isSidechain'):
            continue
        kind,at = item.get('type'),item.get('timestamp')
        msg = item.get('message') or {}
        blocks = msg.get('content')
        if kind=='user' and not any(item.get(k) for k in ('isMeta','isCompactSummary','isVisibleInTranscriptOnly')):
            text = blocks if isinstance(blocks,str) else '\n'.join(
                b['text'] for b in blocks or [] if b.get('type')=='text')
            if at and text.strip() and not text.lstrip().startswith(('<system-reminder>','<local-command-','<command-name>')):
                turns.append(turn(item['uuid'],at,text))
                usage = {}
        elif turns and kind=='assistant':
            row = turns[-1]
            tokens = (msg.get('usage') or {}).get('output_tokens')
            if isinstance(tokens,int):
                key = msg.get('id') or item.get('uuid')
                old = usage.get(key,0)
                usage[key] = max(old,tokens)
                row['tokens'] = (row['tokens'] or 0)+usage[key]-old
            for block in blocks or []:
                if block.get('type')=='text':
                    row['reply'] = block.get('text','')
                if block.get('type')=='tool_use':
                    tool(row,block.get('name'),block.get('input') or {})
            if msg.get('stop_reason')=='end_turn':
                row.update(status='done',end=millis(at))
        elif turns and kind=='system' and item.get('subtype')=='turn_duration':
            turns[-1].update(status='done',end=millis(at),duration=item.get('durationMs'))
    return turns

def codex_tokens(f, sid, item):
    # Cumulative usage for this turn only. Never sum repeated cumulative events.
    if not f or 'rollout_byte_offset' not in item.keys() or item['rollout_byte_offset'] is None:
        return None
    end = item['rollout_end_byte_offset'] or f.seek(0,2)
    start = max(end-32768,item['rollout_byte_offset'])
    if end<=start:
        return None
    f.seek(start)
    for line in reversed(f.read(end-start).splitlines()):
        if b'"token_usage_record"' not in line[:180]:
            continue
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        payload = obj.get('payload') or {}
        if obj.get('type')=='token_usage_record' and payload.get('thread_id')==sid and payload.get('turn_id')==item['turn_id']:
            return (payload.get('turn_token_usage') or {}).get('output_tokens')
    return None


def codex_turns(history, sid, f, limit, detail):
    turns = []
    clause = 'AND turn_id=?' if detail else ''
    params = (sid,detail,1) if detail else (sid,limit)
    rows = history.execute('SELECT * FROM thread_turns WHERE thread_id=? '+clause+
                           ' ORDER BY rollout_ordinal DESC LIMIT ?',params)
    for rec in rows:
        tid = rec['turn_id']
        row = turn(tid,rec['started_at'],'')
        row.update(end=millis(rec['completed_at']),duration=rec['duration_ms'],
                   status={'completed':'done','interrupted':'interrupted','failed':'error',
                           'inProgress':'working'}.get(rec['status'],'recorded'))
        # Omit tool output, reasoning, developer messages and prompts sent to child agents.
        items = history.execute("""
            SELECT item_type, CASE item_type
              WHEN 'commandExecution' THEN substr(json_extract(item_json,'$.command'),1,160)
              WHEN 'fileChange' THEN (SELECT json_group_array(json_extract(value,'$.path'))
                                       FROM json_each(item_json,'$.changes'))
              WHEN 'mcpToolCall' THEN json_extract(item_json,'$.tool')
              WHEN 'dynamicToolCall' THEN json_extract(item_json,'$.tool')
              WHEN 'collabAgentToolCall' THEN json_extract(item_json,'$.tool')
              WHEN 'webSearch' THEN 'webSearch'
              WHEN 'agentMessage' THEN CASE WHEN json_extract(item_json,'$.phase') IS NOT 'commentary'
                                            THEN json_extract(item_json,'$.text') END
              ELSE json_extract(item_json,'$.content') END AS body
            FROM thread_items WHERE thread_id=? AND turn_id=? AND
            item_type IN ('userMessage','agentMessage','commandExecution','fileChange',
                          'mcpToolCall','dynamicToolCall','collabAgentToolCall','webSearch')
            ORDER BY rollout_ordinal""",(sid,tid))
        prompts = []
        for kind,body in items:
            if kind=='userMessage' and body:
                for b in json.loads(body):
                    if b.get('type')=='text' and b.get('text'):
                        prompts.append(b['text'])
                    elif b.get('type') in ('image','localImage'):
                        prompts.append('[이미지]')
            elif kind=='agentMessage' and body:
                row['reply']=body
            elif kind=='commandExecution':
                tool(row,kind,{'command':body})
            elif kind=='fileChange' and body:
                for name in json.loads(body):
                    tool(row,kind,{'path':name})
            elif kind in ('mcpToolCall','dynamicToolCall','collabAgentToolCall','webSearch') and body:
                tool(row,body,{})
        if not prompts or not row['at']:
            continue
        row['prompt']='\n'.join(prompts)
        row['tokens']=codex_tokens(f,sid,rec)
        turns.append(row)
    return turns[::-1]


def compact(row,detail):
    result = {k:row[k] for k in ('at','end','key','tokens','status')}
    result.update(prompt=clean(row['prompt'],24000 if detail else 220),
                  reply=clean(row['reply'],48000 if detail else 160),
                  duration=row.get('duration'),files=len(row['files']),cmds=len(row['cmds']))
    result.update(paths=sorted(row['files'])[:100 if detail else 20],
                  programs=sorted(set(row['cmds']))[:60 if detail else 20],
                  tools=sorted(row['tools'])[:60 if detail else 20],
                  links=links(row['prompt'],row['reply'])[:50 if detail else 12])
    return result


def links(*texts):
    """List only URL origins and paths. Query strings can contain credentials."""
    found=set()
    for text in texts:
        for value in re.findall(r'https?://[^\s<>"\']+',str(text or '')):
            value=value.rstrip('.,;:!?)]}')
            try:
                parsed=urlsplit(value)
                if parsed.scheme not in ('http','https') or not parsed.hostname or parsed.username or parsed.password:
                    continue
                safe=urlunsplit((parsed.scheme,parsed.netloc,parsed.path,'',''))
            except ValueError:
                continue
            if len(safe)<=300:
                found.add(safe)
            if len(found)>=50:
                break
    return sorted(found)


HC_MESSAGE = re.compile(r'<hc\s+from="([^"]{1,180})"(?:\s[^>]*)?>([\s\S]*?)</hc>')


def hc_message(text, at, ident):
    # Only a complete incoming envelope, never a quoted example, tool or assistant output.
    match = HC_MESSAGE.fullmatch(text.strip()) if isinstance(text, str) else None
    if not match or not at:
        return None
    sender, body = match.groups()
    sender = sender.split()[0] if sender.strip() else ''
    if not re.fullmatch(r'(?:[A-Za-z0-9_.-]+/)?t[0-9a-z]+', sender):
        return None
    return {'id': str(ident), 'at': at, 'sender': sender, 'text': clean(body, 4200)}


def codex_chat(db, sid):
    # Read incoming hc envelopes and public subagent lifecycles only. Do not
    # export system/developer instructions, private reasoning, or tool inputs.
    raw = db.execute("""SELECT item_id, created_at_ms, item_type, item_json FROM thread_items
        WHERE thread_id=? AND item_type IN ('userMessage','collabAgentToolCall')
        ORDER BY rollout_ordinal DESC LIMIT 160""", (sid,))
    rows, seen = [], set()
    for ident, at, kind, text in reversed(raw.fetchall()):
        item = json.loads(text)
        if kind == 'userMessage':
            for i, block in enumerate(item.get('content') or []):
                message = hc_message(block.get('text'), at, str(ident)+'-'+str(i)) if block.get('type') == 'text' else None
                if message:
                    rows.append(message)
            continue
        if item.get('senderThreadId') != sid:
            continue
        for child in item.get('receiverThreadIds') or []:
            if not UUID.fullmatch(str(child)):
                continue
            info = (item.get('agentsStates') or {}).get(child) or {}
            status, tool = info.get('status'), item.get('tool')
            if tool=='spawnAgent':
                rows.append({'id':ident+child,'at':at,'child':child,'out':True,'text':'하위 에이전트에 작업을 맡겼습니다.'})
            if status=='completed' and child not in seen:
                seen.add(child)
                result = clean(info.get('message'), 4200) or '작업이 끝났습니다.'
                rows.append({'id':ident+child+'-result','at':at,'child':child,'text':result})
    return rows[-48:]


def claude_chat(rows, sid):
    result = []
    for item in rows:
        if item.get('type')!='user' or item.get('isSidechain') or item.get('sessionId')!=sid:
            continue
        content=(item.get('message') or {}).get('content')
        blocks=[content] if isinstance(content,str) else [b.get('text') for b in content or [] if b.get('type')=='text']
        for i,block in enumerate(blocks):
            message=hc_message(block,millis(item.get('timestamp')),str(item.get('uuid'))+'-'+str(i))
            if message:
                result.append(message)
    return result[-48:]


def read_one(t,req,limit,home):
    if not t or t.get('address')!=req['id'] or t.get('state')!='live' or (t.get('status') or {}).get('app')!=req['app']:
        raise Unavailable('실행 중인 세션이 바뀌었습니다.')
    labels = t.get('labels') or {}
    # A drag to a new tab can leave herdr.tab pointing at the old tab.
    # The owning Core, space, terminal birth and foreground process stay stable.
    if (labels.get('herdr.space')!=req['space'] or
            (req.get('created')!=t.get('created_ms') if req.get('created')
             else labels.get('herdr.tab',req['tab'])!=req['tab'])):
        raise Unavailable('다른 페인으로 변경되었습니다.')
    pid = (t.get('foreground') or {}).get('pid')
    if not isinstance(pid,int) or pid<1:
        raise Unavailable('실행 프로세스를 확인할 수 없습니다.')
    app,detail = req['app'],req.get('key')
    if app=='codex':
        root = Path(os.environ.get('CODEX_HOME') or home/'.codex')
        with closing(readonly(root/'state_5.sqlite')) as db:
            thread = codex_session(t,root,db)
        sid = thread['id']
        if req.get("chat"):
            with closing(readonly(root/'thread_history_1.sqlite')) as history:
                return {'messages':codex_chat(history,sid)}
        path = thread['rollout_path'] or ''
        if os.name == 'nt' and re.match(r'^\\\\\?\\[A-Za-z]:\\',path):
            path = path[4:]
        rollout = Path(path)
        use_log = (rollout.name.endswith(sid+'.jsonl') and rollout.is_file()
                   and rollout.resolve().is_relative_to((root/'sessions').resolve()))
        with closing(readonly(root/'thread_history_1.sqlite')) as history, (rollout.open('rb') if use_log else nullcontext()) as f:
            rows = codex_turns(history,sid,f,limit,detail)
    elif app=='claude-code':
        sid,file = claude_session(pid,Path(os.environ.get('CLAUDE_CONFIG_DIR') or home/'.claude'))
        if req.get("chat"):
            return {'messages':claude_chat(json_lines(file),sid)}
        rows = claude_turns(json_lines(file),sid)
    else:
        sid,file = agy_session(pid,home/'.gemini/antigravity-cli')
        rows = agy_turns(json_lines(file))
    if detail:
        if req.get('sid')!=sid:
            raise Unavailable('대화가 변경되었습니다. 새로고침하세요.')
        rows = [row for row in rows if row['key']==detail]
        if len(rows)!=1:
            raise Unavailable('이 항목을 다시 확인할 수 없습니다.')
    elif rows and t['status'].get('state')=='working' and rows[-1]['status']=='recorded':
        rows[-1]['status']='working'
    return {'sid':sid,'rows':[compact(r,bool(detail)) for r in rows[-limit:][::-1]]}


def main(request):
    queries = request['queries']
    if not 0<len(queries)<=64 or (len(queries)>1 and any(q.get('key') for q in queries)):
        raise ValueError('batch')
    limit = min(80 if len(queries)==1 else 12, max(1,int(request['limit'])))
    data = {}
    for q,t in zip(queries,terminals(queries,request['core'])):
        try:
            result = read_one(t,q,limit,Path.home())
        except Unavailable as exc:
            result = {'error':str(exc)}
        except (OSError,sqlite3.Error,subprocess.SubprocessError,ImportError,ValueError,KeyError,TypeError,AttributeError):
            result = {'error':'세션 정보 또는 기록을 읽을 수 없습니다.'}
        data[q['id']] = result
    return data


if __name__=='__main__':
    try:
        print(json.dumps(main(json.loads(sys.argv[1])),ensure_ascii=False,separators=(',',':')))
    except Exception:
        print('{"error":"timeline unavailable"}')
        sys.exit(1)
