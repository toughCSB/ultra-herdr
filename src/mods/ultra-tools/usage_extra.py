"""Read-only, bounded local model usage for AGY, Grok, and OpenCode Go."""

from __future__ import annotations

import datetime as dt
import json
import re
import sqlite3
from pathlib import Path


_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/+\-]{0,99}\Z")
_MAX_FILES = 400
_MAX_BYTES = 1_000_000
_MAX_ROWS = 10_000


def _number(value):
    return value if type(value) is int and value >= 0 else None


def _model(value):
    return value if isinstance(value, str) and _MODEL.fullmatch(value) else None


def _time(value):
    if type(value) is int and value > 0:
        return value if value > 10_000_000_000 else value * 1000
    if isinstance(value, str):
        try:
            return int(dt.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
        except ValueError:
            pass
    return None


def _empty(source, partial=False):
    return {"models": [], "partial": partial, "source": source, "asOf": None}


def _add(rows, name, tokens, calls, session_key, stamp):
    row = rows.setdefault(name, {"tokens": None, "calls": None, "sessions": set(), "asOf": None,
                                 "missing_tokens": False, "missing_calls": False})
    if tokens is None:
        row["missing_tokens"] = True
    else:
        row["tokens"] = (row["tokens"] or 0) + tokens
    if calls is None:
        row["missing_calls"] = True
    else:
        row["calls"] = (row["calls"] or 0) + calls
    row["sessions"].add(session_key)
    row["asOf"] = max(row["asOf"] or 0, stamp)


def _finish(rows, source, partial):
    models = [{"name": name,
               "tokens": row["tokens"], "sessions": len(row["sessions"]), "calls": row["calls"],
               **({"incomplete": True} if row["missing_tokens"] and row["tokens"] is not None else {})}
              for name, row in sorted(rows.items())]
    as_of = max((row["asOf"] for row in rows.values()), default=None)
    return {"models": models,
            "partial": partial or any(r["missing_tokens"] or r["missing_calls"] for r in rows.values()),
            "source": source if models else ("일부 로컬 기록 확인 불가" if partial
                                      else "기간 내 확인된 사용 기록 없음"),
            "asOf": as_of}


def _grok(home, start, now, emit=None):
    root = home / ".grok" / "sessions"
    if not root.is_dir():
        return _empty("Grok 사용 기록 없음")
    rows, partial = {}, False
    try:
        for index, path in enumerate(root.rglob("usage.json")):
            if index == _MAX_FILES:
                partial = True
                break
            try:
                if path.stat().st_size > _MAX_BYTES:
                    partial = True
                    continue
                data = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    partial = True
                    continue
                turns = data.get("turns", [])
                if not isinstance(turns, list):
                    partial = True
                    continue
                for turn in turns:
                    if not isinstance(turn, dict):
                        partial = True
                        continue
                    stamp = _time(turn.get("endedAt"))
                    if stamp is None:
                        partial = True
                        continue
                    if not start <= stamp <= now:
                        continue
                    usage = turn.get("modelUsage")
                    if not isinstance(usage, dict) or not usage:
                        name = _model(turn.get("primaryModelId"))
                        usage = {name: turn} if name else {}
                    if not usage:
                        partial = True
                    for raw_name, metrics in usage.items():
                        name = _model(raw_name)
                        if not name or not isinstance(metrics, dict):
                            partial = True
                            continue
                        # totalTokens already includes cached input; adding cache again double counts.
                        tokens = _number(metrics.get("totalTokens"))
                        if tokens is None:
                            inp, out = _number(metrics.get("inputTokens")), _number(metrics.get("outputTokens"))
                            tokens = inp + out if inp is not None and out is not None else None
                        _add(rows, name, tokens, _number(metrics.get("modelCalls")), index, stamp)
                        if emit:
                            inp, out = _number(metrics.get("inputTokens")), _number(metrics.get("outputTokens"))
                            cr = _number(metrics.get("cachedReadTokens")) or 0
                            cw = _number(metrics.get("cachedWriteTokens")) or 0
                            total = tokens or 0
                            read = min(cr, total)
                            write = min(cw, total-read)
                            output = min(out or 0, total-read-write)
                            emit("grok", "/Grok", name, stamp, index,
                                 total-read-write-output, output, read, write,
                                 _number(metrics.get("modelCalls")) or 1, tokens is None)
            except (OSError, ValueError, TypeError):
                partial = True
    except OSError:
        partial = True
    return _finish(rows, "Grok 세션 사용량", partial)


def _opencode(home, start, now, emit=None):
    path = home / ".local" / "share" / "opencode" / "opencode.db"
    if not path.is_file():
        return _empty("OpenCode 데이터베이스 없음")
    rows, partial, seen = {}, False, set()
    try:
        # Respect live WAL transactions when the database already has its sidecars.
        wal = path.with_name(path.name + "-wal").exists()
        shm = path.with_name(path.name + "-shm").exists()
        partial = wal and not shm
        suffix = "?mode=ro" if wal and shm else "?mode=ro&immutable=1"
        con = sqlite3.connect(path.as_uri() + suffix, uri=True, timeout=0.2)
        try:
            tables = {x[0] for x in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            directories = {}
            if emit and "session" in tables:
                columns={col[1] for col in con.execute("PRAGMA table_info(session)")}
                if {"id","directory"} <= columns:
                    directories={i:d for i,d in con.execute("SELECT id,directory FROM session LIMIT 10000")
                                 if isinstance(d,str) and d and len(d)<1024 and Path(d).is_absolute()}
            for table in ("session_message", "message"):
                if table not in tables:
                    continue
                if table == "session_message":
                    sql = ("SELECT id, session_id, time_created, data FROM session_message "
                           "WHERE type='assistant' AND time_created BETWEEN ? AND ? "
                           "ORDER BY time_created DESC LIMIT ?")
                else:
                    sql = ("SELECT id, session_id, time_created, data FROM message "
                           "WHERE time_created BETWEEN ? AND ? "
                           "ORDER BY time_created DESC LIMIT ?")
                for index, (message_id, session_id, created, raw) in enumerate(
                        con.execute(sql, (start, now, _MAX_ROWS + 1))):
                    if index == _MAX_ROWS:
                        partial = True
                        break
                    if message_id in seen or not isinstance(raw, str) or len(raw) > _MAX_BYTES:
                        if isinstance(raw, str) and len(raw) > _MAX_BYTES:
                            partial = True
                        continue
                    seen.add(message_id)
                    try:
                        item = json.loads(raw)
                    except ValueError:
                        partial = True
                        continue
                    if not isinstance(item, dict) or (table == "message" and item.get("role") != "assistant"):
                        continue
                    model = item.get("model") if isinstance(item.get("model"), dict) else {}
                    provider = model.get("providerID", item.get("providerID"))
                    if provider != "opencode-go" or item.get("error"):
                        continue
                    name = _model(model.get("id", model.get("modelID", item.get("modelID"))))
                    if not name:
                        partial = True
                        continue
                    stamp = _time((item.get("time") or {}).get("completed")) or _time(created)
                    if stamp is None or not start <= stamp <= now:
                        continue
                    tokens_data = item.get("tokens")
                    usage = tokens_data if isinstance(tokens_data, dict) else {}
                    # Provider Monitor's OpenCode convention: input excludes cached tokens.
                    cache = usage.get("cache") if isinstance(usage.get("cache"), dict) else {}
                    cr, cw = _number(cache.get("read")) or 0, _number(cache.get("write")) or 0
                    inp, out = _number(usage.get("input")), _number(usage.get("output"))
                    reason = _number(usage.get("reasoning")) or 0
                    tokens = _number(usage.get("total"))
                    if tokens is None and inp is not None and out is not None:
                        tokens = inp + out + reason + cr + cw
                    _add(rows, name, tokens, 1, session_id, stamp)
                    if emit:
                        # The Power Tools chart has four columns, so output includes reasoning.
                        total = tokens or 0
                        read = min(cr, total)
                        write = min(cw, total-read)
                        output = min((out or 0)+reason, total-read-write)
                        emit("opencode", directories.get(session_id,"/OpenCode Go"), name, stamp, session_id,
                             total-read-write-output, output, read, write, 1, tokens is None)
        finally:
            con.close()
    except (OSError, sqlite3.Error):
        return _empty("OpenCode 데이터베이스 읽기 실패", True)
    return _finish(rows, "OpenCode Go 메시지 사용량", partial)


def _agy(home, start, now, emit=None):
    # As in Provider Monitor, read one transcript per trajectory across CLI/IDE
    # installs. Count actual responses, not user input, tool output or checkpoints.
    files, rows, partial = {}, {}, False
    try:
        for root in (home / ".gemini").glob("antigravity*/brain"):
            for folder in root.iterdir():
                if folder.is_symlink() or not folder.is_dir():
                    continue
                logs = folder / ".system_generated" / "logs"
                for name in ("transcript.jsonl", "transcript_full.jsonl"):
                    f = logs / name
                    if not f.is_file() or f.is_symlink():
                        continue
                    stat = f.stat()
                    if stat.st_mtime * 1000 >= start:
                        files[folder.name] = max(files.get(folder.name, (0, 0, f)), (stat.st_mtime, stat.st_size, f))
                    break
    except OSError:
        partial = True
    if not files:
        return _empty("AGY 사용 기록 없음", True)
    budget = 24 * 1024 * 1024
    for index_file, (session, (_, size, path)) in enumerate(sorted(files.items(), key=lambda e: -e[1][0])):
        if not budget or (emit and index_file >= _MAX_FILES):
            partial = True
            break
        n = min(size, 2 * 1024 * 1024, budget)
        budget -= n
        seen = set()
        try:
            with path.open("rb") as src:
                if size > n:
                    partial = True
                    src.seek(size - n)
                    src.readline()
                for line in src:
                    if b'PLANNER_RESPONSE' not in line:
                        continue
                    try:
                        item = json.loads(line)
                    except ValueError:
                        partial = True
                        continue
                    if not isinstance(item,dict) or item.get("source")!="MODEL" or item.get("type")!="PLANNER_RESPONSE":
                        continue
                    stamp = _time(item.get("created_at"))
                    if not stamp or not start <= stamp <= now:
                        continue
                    index = item.get("step_index")
                    if isinstance(index, int):
                        if index in seen:
                            continue
                        seen.add(index)
                    model = _model(item.get("model")) or "모델 미상"
                    inp, out = _number(item.get("input_tokens")), _number(item.get("output_tokens"))
                    _add(rows, model, (inp + out if None not in (inp, out) else None), 1, session, stamp)
                    if emit:
                        emit("agy", "/AGY", model, stamp, session,
                             inp or 0, out or 0, 0, 0, 1, inp is None or out is None)
        except OSError:
            partial = True
    return _finish(rows, "AGY 모델 응답 기록", partial)


def collect(home: Path, now_ms: int, days: int) -> dict:
    """Aggregate local metadata from local midnight through now (1, 7, 30 or 90 days)."""
    if days not in (1, 7, 30, 90) or type(now_ms) is not int:
        raise ValueError("days must be 1, 7, 30 or 90 and now_ms must be an integer")
    today = dt.datetime.fromtimestamp(now_ms / 1000).date()
    start = int(dt.datetime.combine(today - dt.timedelta(days=days - 1), dt.time.min).timestamp() * 1000)
    result = {"agy": _agy(home, start, now_ms)}
    result["grok"] = _grok(home, start, now_ms)
    result["opencode"] = _opencode(home, start, now_ms)
    return result


def dashboard(home: Path, now_ms: int, enabled: list[str]) -> dict:
    """Bounded local history in the installed Agent Usage dashboard's row format."""
    if type(now_ms) is not int or not isinstance(enabled, list):
        raise ValueError("now_ms must be an integer and enabled must be a list")
    allowed = {"agy", "grok", "opencode"}
    if any(agent not in allowed for agent in enabled):
        raise ValueError("unknown agent")
    today = dt.datetime.fromtimestamp(now_ms / 1000).date()
    start = int(dt.datetime.combine(today - dt.timedelta(days=364), dt.time.min).timestamp() * 1000)
    hourly_from = (today - dt.timedelta(days=7)).isoformat()
    rows, sessions, tops, recent = {}, {}, {}, {}
    incomplete = False

    def emit(agent, project, model, stamp, session, inp, out, cr, cw, count, missing):
        nonlocal incomplete
        incomplete |= missing
        local = dt.datetime.fromtimestamp(stamp / 1000)
        day = local.date().isoformat()
        hour = local.hour if day >= hourly_from else None
        key = (day, hour, agent, project, model)
        row = rows.setdefault(key, {"d": day, "h": hour, "agent": agent,
                                    "where": "host", "box": None, "project": project,
                                    "model": model, "sub": False, "in": 0, "out": 0,
                                    "cr": 0, "cw": 0, "n": 0, "cost": None})
        for field, value in (("in", inp), ("out", out), ("cr", cr), ("cw", cw), ("n", count)):
            row[field] += value
        sessions.setdefault((day, agent, project), set()).add(session)
        tkey = (agent, session)
        top = tops.setdefault(tkey, {"last": stamp, "agent": agent, "project": project,
                                    "tok": 0, "title": model})
        top["tok"] += inp + out + cr + cw
        if stamp > top["last"]:
            top["last"] = stamp
            top["title"] = model
        if stamp > now_ms - 60 * 60 * 1000:
            rkey = (agent, project, model)
            r = recent.setdefault(rkey, {"agent": agent, "where": "host", "box": None,
                                      "project": project, "model": model, "cost15": 0,
                                      "cost60": 0, "n15": 0, "n60": 0, "tok60": 0, "last": 0})
            r["n60"] += count
            r["tok60"] += inp + out + cr + cw
            if stamp > now_ms - 15 * 60 * 1000:
                r["n15"] += count
            r["last"] = max(r["last"], stamp)

    readers = {"agy": _agy, "grok": _grok, "opencode": _opencode}
    for agent in dict.fromkeys(enabled):
        result = readers[agent](home, start, now_ms, emit)
        incomplete |= result["partial"]
    session_rows = [{"d": day, "agent": agent, "where": "host", "box": None,
                     "project": project, "n": len(ids)}
                    for (day, agent, project), ids in sessions.items()]
    top = [value for value in tops.values() if value["last"] >= now_ms - 31 * 86400000]
    top.sort(key=lambda value: (-value["tok"], -value["last"]))
    return {"rows": sorted(rows.values(), key=lambda row: (row["d"], row["h"] or -1,
                                                          row["agent"], row["model"])),
            "sessions": sorted(session_rows, key=lambda row: (row["d"], row["agent"])),
            "top": top[:60], "recent": sorted(recent.values(), key=lambda row: -row["tok60"]),
            "partial": bool(incomplete)}
