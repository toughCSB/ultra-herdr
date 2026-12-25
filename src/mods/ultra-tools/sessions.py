"""Read-only local history index for Ultra's session picker.

The caller runs this file on the machine that owns the history. Only metadata and a short
title are returned, and a resume request is rechecked by exact identity.
"""
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import time
import subprocess
from contextlib import closing
from urllib.parse import urlsplit
from urllib.request import url2pathname
from datetime import datetime

UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z", re.I)
LIMIT = 120


def normal(path):
    value = os.path.normpath(str(path or ""))
    return os.path.normcase(value).casefold() if os.name == "nt" else value


def valid_folder(path):
    return isinstance(path, str) and os.path.isabs(path) and "\0" not in path


def milliseconds(value, fallback):
    try:
        if isinstance(value, (int, float)):
            return int(value * 1000 if value < 10**11 else value)
        if value:
            return int(datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp() * 1000)
    except (ValueError, OverflowError, TypeError):
        pass
    return fallback


def codex_rows(root, limit):
    db = root / "state_5.sqlite"
    if not db.is_file():
        return []
    connection = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.5)
    try:
        connection.execute("PRAGMA query_only=ON")
        columns = {row[1] for row in connection.execute("PRAGMA table_info(threads)")}
        optional = lambda name, fallback: name if name in columns else fallback + " AS " + name
        time_order = "updated_at_ms" if "updated_at_ms" in columns else ("updated_at" if "updated_at" in columns else "rowid")
        cursor = connection.execute(
            "SELECT id,cwd," + ",".join([optional("title", "NULL"), optional("first_user_message", "NULL"),
               optional("source", "NULL"), optional("updated_at_ms", "NULL"), optional("updated_at", "NULL"),
               optional("archived", "0")]) + " FROM threads WHERE " +
            ("archived=0" if "archived" in columns else "1=1") + " ORDER BY " + time_order + " DESC LIMIT ?", (limit * 4,))
        result = []
        for sid, cwd, title, first, source, updated_ms, updated, _ in cursor:
            if not UUID.fullmatch(str(sid)) or not valid_folder(cwd) or "subagent" in str(source).lower():
                continue
            caption = str(title or first or "이름 없는 대화").splitlines()[0][:130]
            result.append(dict(agent="Codex", id=sid, cwd=cwd, title=caption,
                               at=milliseconds(updated_ms or updated, 0)))
            if len(result) >= limit:
                break
        return result
    finally:
        connection.close()


def claude_candidates(root, cap):
    base = root / "projects"
    files = []
    if not base.is_dir():
        return files
    # Scan only direct project children. A bounded index keeps the dialog responsive.
    with os.scandir(base) as projects:
        for project in projects:
            if not project.is_dir(follow_symlinks=False):
                continue
            with os.scandir(project.path) as entries:
                for item in entries:
                    if not UUID.fullmatch(item.name.removesuffix(".jsonl")) or not item.name.endswith(".jsonl"):
                        continue
                    if item.is_file(follow_symlinks=False):
                        files.append((item.stat(follow_symlinks=False).st_mtime_ns, Path(item.path)))
    files.sort(reverse=True)
    return [file for _, file in files[:cap]]


def claude_meta(file):
    sid = file.stem
    try:
        size = file.stat().st_size
        with file.open("rb") as stream:
            # Metadata may follow small title/mode entries. Never read full transcripts.
            lines = stream.read(min(size, 256 * 1024)).splitlines()[:160]
        cwd = None
        title = None
        for raw in lines:
            try:
                row = json.loads(raw)
            except (ValueError, UnicodeError):
                continue
            if row.get("sessionId") != sid or row.get("isSidechain"):
                continue
            if valid_folder(row.get("cwd")):
                if cwd and normal(cwd) != normal(row["cwd"]):
                    return None
                cwd = row["cwd"]
            if row.get("type") == "user" and not title:
                message = row.get("message") or {}
                content = message.get("content") if isinstance(message, dict) else ""
                if isinstance(content, list):
                    content = next((part.get("text") for part in content
                                    if isinstance(part, dict) and isinstance(part.get("text"), str)), "")
                if isinstance(content, str):
                    title = content.strip().splitlines()[0][:130]
        if cwd:
            return dict(agent="Claude", id=sid, cwd=cwd, title=title or "이름 없는 대화",
                        at=int(file.stat().st_mtime * 1000))
    except (OSError, UnicodeError):
        pass
    return None


def claude_rows(root, limit):
    rows = []
    for file in claude_candidates(root, limit * 8):
        row = claude_meta(file)
        if row:
            rows.append(row)
        if len(rows) >= limit:
            break
    return rows


def provider_rows(home, agent, limit, sid=None):
    agy = agent == "AGY"
    folder = home / (".gemini/antigravity-cli" if agy else ".grok/sessions")
    db = folder / ("conversation_summaries.db" if agy else "session_search.sqlite")
    if not db.is_file():
        return []
    if agy:
        sql = ("SELECT conversation_id,workspace_uris,title,last_modified_time FROM conversation_summaries "
               "WHERE COALESCE(parent_conversation_id,'')='' AND COALESCE(nesting_depth,0)=0")
    else:
        sql = "SELECT session_id,cwd,title,updated_at FROM session_docs WHERE 1"
    if sid:
        sql += " AND " + ("conversation_id" if agy else "session_id") + "=?"
    sql += " ORDER BY 4 DESC LIMIT ?"
    result = []
    with closing(sqlite3.connect(db.resolve().as_uri()+"?mode=ro",uri=True,timeout=0.5)) as conn:
        for ident, path, title, updated in conn.execute(sql, (sid,1) if sid else (limit*3,)):
            if not UUID.fullmatch(str(ident)):
                continue
            if agy:
                try:
                    uris = json.loads(path)
                    if not isinstance(uris,list) or len(uris)!=1:
                        continue
                    uri = urlsplit(uris[0])
                    if uri.scheme!="file" or uri.netloc not in ("","localhost"):
                        continue
                    path = url2pathname(uri.path)
                except (ValueError, TypeError, AttributeError):
                    continue
                if not (folder/"conversations"/(ident+".db")).is_file():
                    continue
            if not valid_folder(path):
                continue
            if sid and not agy:
                files = list(folder.glob("*/"+ident+"/summary.json"))
                if len(files)!=1:
                    continue
                info = json.loads(files[0].read_bytes()).get("info",{})
                if info.get("id") != ident or normal(info.get("cwd")) != normal(path):
                    continue
            result.append(dict(agent=agent,id=ident,cwd=path,title=str(title or "이름 없는 대화")[:130],
                               at=milliseconds(updated,0)))
            if len(result)>=limit:
                break
    return result


def rows(limit=LIMIT):
    limit = max(1, min(LIMIT, int(limit)))
    home = Path.home()
    issues = []
    found = []
    for agent, reader, root in (("Codex", codex_rows, Path(os.environ.get("CODEX_HOME") or home / ".codex")),
                                ("Claude", claude_rows, home / ".claude")):
        try:
            found.extend(reader(root, limit))
        except (OSError, sqlite3.Error, ValueError) as exc:
            issues.append(agent + " 기록 조회 오류 " + str(exc)[:120])
    for provider in ("AGY","Grok"):
        try:
            found.extend(provider_rows(home, provider, limit))
        except (OSError,sqlite3.Error,ValueError):
            issues.append(provider+" 기록 조회 오류")
    found.sort(key=lambda row: row["at"], reverse=True)
    return dict(rows=found, issues=issues)


def child_claude_pids(pid):
    if os.name == "nt":
        try:
            import psutil
            return [p.pid for p in psutil.Process(pid).children() if p.name().lower() == "claude.exe"]
        except Exception:
            try:
                query = (f'Get-CimInstance Win32_Process -Filter "ParentProcessId={int(pid)}" | '
                         'Where-Object Name -eq "claude.exe" | Select-Object -ExpandProperty ProcessId')
                out = subprocess.check_output(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", query], timeout=4)
                return [int(line) for line in out.splitlines() if line.isdigit()]
            except Exception:
                return []
    try:
        ps = subprocess.run(["/bin/ps", "-axo", "pid=,ppid=,comm="], capture_output=True, timeout=3)
        rows = (line.split(None, 2) for line in ps.stdout.decode("utf8", "replace").splitlines())
        return [int(p) for p, ppid, exe in rows if ppid == str(pid) and Path(exe).name == "claude"]
    except Exception:
        return []


def live_claude(hints):
    result = {}
    folder = Path.home() / ".claude" / "sessions"
    for item in hints[:150] if isinstance(hints, list) else []:
        if not isinstance(item, dict):
            continue
        address, pid, cwd = item.get("address"), item.get("pid"), item.get("cwd")
        if not isinstance(address, str) or not re.fullmatch(r"t[a-z0-9]+", address) or not isinstance(pid, int) or pid <= 0 or not valid_folder(cwd):
            continue
        for candidate_pid in [pid, *child_claude_pids(pid)]:
            file = folder / f"{candidate_pid}.json"
            try:
                data = json.loads(file.read_bytes())
                sid = data.get("sessionId")
                if data.get("pid") == candidate_pid and isinstance(sid, str) and UUID.fullmatch(sid) and normal(data.get("cwd")) == normal(cwd):
                    result[address] = sid
                    break
            except (OSError, ValueError, UnicodeError):
                continue
    return result


def verify(agent, sid, cwd):
    if agent not in ("Codex", "Claude", "AGY", "Grok") or not isinstance(sid, str) or not UUID.fullmatch(sid) or not valid_folder(cwd):
        return dict(ok=False, error="대화 ID 또는 폴더가 올바르지 않습니다.")
    home = Path.home()
    if agent in ("AGY","Grok"):
        match=provider_rows(home,agent,1,sid)
        valid=bool(match and normal(match[0]["cwd"])==normal(cwd))
    elif agent == "Codex":
        db = Path(os.environ.get("CODEX_HOME") or home / ".codex") / "state_5.sqlite"
        if not db.is_file():
            return dict(ok=False, error="Codex 기록 DB가 없습니다.")
        connection = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.5)
        try:
            connection.execute("PRAGMA query_only=ON")
            row = connection.execute("SELECT cwd,source,archived FROM threads WHERE id=?", (sid,)).fetchone()
            valid = bool(row and not row[2] and "subagent" not in str(row[1]).lower()
                         and normal(row[0]) == normal(cwd))
        finally:
            connection.close()
    else:
        valid = False
        for file in claude_candidates(home / ".claude", LIMIT * 8):
            if file.stem != sid:
                continue
            row = claude_meta(file)
            if row and normal(row["cwd"]) == normal(cwd):
                valid = True
                break
    if not valid:
        return dict(ok=False, error="이 기기에서 지정한 대화와 폴더를 함께 확인하지 못했습니다.")
    if not Path(cwd).is_dir():
        return dict(ok=False, error="프로젝트 폴더가 없습니다.")
    return dict(ok=True)


def cli(*args):
    run = subprocess.run(["hc",*args], capture_output=True,timeout=7)
    if run.returncode:
        raise ValueError("Herdr가 요청을 거절했습니다. 입력 초안과 연결 상태를 확인하세요.")
    return json.loads(run.stdout) if args[0]=='get' else None


def restart(request, call=cli, delay=time.sleep):
    """Explicit, single-session restart. No kill, queue override, or guessed last conversation."""
    address,agent,sid,cwd=(request.get(k) for k in ("address","agent","id","cwd"))
    app={"Codex":"codex","Claude":"claude-code"}.get(agent)
    if not app or not re.fullmatch(r"t[a-z0-9]+",address or "") or not verify(agent,sid,cwd)["ok"]:
        raise ValueError("대화와 폴더를 확인할 수 없습니다.")
    t=call("get",address,"--json")
    fg=t.get("foreground") or {}
    root=Path((t.get("argv") or [""])[0]).stem.lower().lstrip("-")
    status=t.get("status") or {}
    if (t.get("state")!="live" or t.get("created_ms")!=request.get("created") or not t.get("pid")
        or status.get("app")!=app or status.get("state")!="idle" or normal(fg.get("cwd"))!=normal(cwd)
        or root not in ("zsh","sh","bash","pwsh","powershell") or not fg.get("pid") or fg["pid"]==t["pid"]):
        raise ValueError("대기 상태가 아니거나 원래 셸을 확인할 수 없습니다.")
    if agent=="Codex":
        proof=json.loads(t.get("labels",{}).get("ultra.resume") or "{}")
        valid=(proof.get("id")==sid and proof.get("created")==t["created_ms"] and
               proof.get("rootPid")==t["pid"] and proof.get("agentPid")==fg["pid"] and not proof.get("remote"))
        resume="codex --no-daemon resume "+sid
    else:
        valid=live_claude([dict(address=address,pid=fg["pid"],cwd=cwd)]).get(address)==sid
        host=Path.home()/".config/herdr-app/mods/ultra-chrome/agent-colors-host.cjs"
        resume=(f'node "{host}" claude claude --resume {sid}' if host.is_file() else "claude --resume "+sid)
    if not valid:
        raise ValueError("현재 대화 ID를 확정할 수 없어 재시작하지 않았습니다.")
    call("send","--if","idle",address,"/exit")
    for _ in range(28):
        delay(.28)
        current=call("get",address,"--json")
        if (current.get("created_ms"),current.get("pid"),current.get("state"))!=(t["created_ms"],t["pid"],"live"):
            break
        now=current.get("foreground") or {}
        if now.get("pid")==t["pid"] and not current.get("status"):
            if normal(now.get("cwd"))!=normal(cwd):
                break
            env = ("$env:TERM='xterm-256color'; $env:COLORTERM='truecolor'; " if root in ("pwsh","powershell")
                   else "env TERM=xterm-256color COLORTERM=truecolor ")
            call("send",address,env+resume)
            return {"requested":True}
    raise ValueError("원래 셸로 돌아왔는지 확인하지 못해 이어하기 명령을 보내지 않았습니다.")


def main():
    request = json.loads(sys.argv[1])
    action = request.get("action")
    if action == "restart":
        result=restart(request)
    elif action == "list":
        result = rows(request.get("limit", LIMIT))
    elif action == "verify":
        result = verify(request.get("agent"), request.get("id"), request.get("cwd"))
    else:
        result = dict(error="알 수 없는 요청입니다.")
    if action in ("list", "verify"):
        result["live"] = live_claude(request.get("live", []))
    json.dump(result, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, sqlite3.Error,subprocess.SubprocessError) as exc:
        json.dump({"error": str(exc)[:180]}, sys.stdout, ensure_ascii=False)
        sys.exit(1)
