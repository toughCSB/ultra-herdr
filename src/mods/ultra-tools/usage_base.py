"""Read-only, bounded local model usage for the Provider Monitor adapter.

No account identity, transcript text, file path or session identifier leaves collect().
Codex is intentionally excluded until its account can be verified by the caller.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import re


_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,99}\Z")
_MAX_CACHE = 4_000_000
_MAX_FILES = 64
_MAX_FILE_BYTES = 2_000_000
_MAX_TOTAL_BYTES = 16_000_000


def _number(value):
    return value if type(value) is int and value >= 0 else None


def _model(value):
    return value if isinstance(value, str) and _MODEL.fullmatch(value) else None


def _read_cache(path):
    try:
        if path.stat().st_size > _MAX_CACHE:
            return None
        with path.open("r", encoding="utf-8") as stream:
            return json.load(stream)
    except (OSError, ValueError, UnicodeError):
        return None


def _recent_files(root, earliest):
    """Inspect only direct Claude project transcripts; never follow directory links."""
    found = []
    try:
        with os.scandir(root) as projects:
            for project in projects:
                if not project.is_dir(follow_symlinks=False):
                    continue
                with os.scandir(project.path) as entries:
                    for entry in entries:
                        if not entry.name.endswith(".jsonl") or not entry.is_file(follow_symlinks=False):
                            continue
                        info = entry.stat(follow_symlinks=False)
                        if datetime.fromtimestamp(info.st_mtime).date() >= earliest:
                            found.append((info.st_mtime, Path(entry.path), info.st_size))
    except OSError:
        return [], True
    found.sort(reverse=True)
    return found[:_MAX_FILES], len(found) > _MAX_FILES


def _claude_live(root, first_day, last_day, now_ms):
    files, partial = _recent_files(root, first_day)
    usage = {}  # (session, message id) -> (day, model, component tuple)
    read_bytes = 0
    latest = None
    for _, path, size in files:
        if read_bytes >= _MAX_TOTAL_BYTES:
            partial = True
            break
        amount = min(size, _MAX_FILE_BYTES, _MAX_TOTAL_BYTES - read_bytes)
        if amount < size:
            partial = True
        read_bytes += amount
        try:
            with path.open("rb") as stream:
                if size > amount:
                    stream.seek(size - amount)
                    stream.readline()  # discard an incomplete first record
                for raw in stream:
                    try:
                        item = json.loads(raw)
                    except (ValueError, UnicodeError):
                        continue
                    if not isinstance(item, dict) or item.get("type") != "assistant":
                        continue
                    message = item.get("message")
                    if not isinstance(message, dict) or not isinstance(message.get("usage"), dict):
                        continue
                    name = _model(message.get("model"))
                    mid = message.get("id")
                    sid = item.get("sessionId")
                    if not name or not isinstance(mid, str) or not isinstance(sid, str):
                        continue
                    try:
                        at = datetime.fromisoformat(item["timestamp"].replace("Z", "+00:00"))
                        day = at.astimezone().date() if at.tzinfo else at.date()
                    except (KeyError, TypeError, ValueError):
                        continue
                    stamp = int(at.timestamp() * 1000)
                    if not first_day <= day <= last_day or stamp > now_ms:
                        continue
                    data = message["usage"]
                    parts = tuple(_number(data.get(key)) for key in (
                        "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
                    key = (sid, mid)
                    previous = usage.get(key)
                    if previous is None:
                        usage[key] = (day, name, parts)
                    elif previous[0] == day and previous[1] == name:
                        usage[key] = (day, name, tuple(
                            max(a, b) if a is not None and b is not None else a if b is None else b
                            for a, b in zip(previous[2], parts)))
                    latest = max(latest or stamp, stamp)
        except OSError:
            partial = True
    result = defaultdict(lambda: {"tokens": None, "known": True, "calls": 0, "sessions": set()})
    for (sid, _), (_, name, parts) in usage.items():
        row = result[name]
        row["calls"] += 1
        row["sessions"].add(sid)
        if any(x is None for x in parts):
            row["known"] = False
        else:
            row["tokens"] = (row["tokens"] or 0) + sum(parts)
    return result, partial, latest


def collect(home: Path, now_ms: int, days: int) -> dict:
    """Return model-level metadata for local-day windows of 1, 7, 30 or 90 days."""
    if days not in (1, 7, 30, 90):
        raise ValueError("days must be 1, 7, 30 or 90")
    today = datetime.fromtimestamp(now_ms / 1000).date()
    first = today - timedelta(days=days - 1)
    result = {
        "claude": {"models": [], "partial": True, "source": "로컬 사용 기록 없음", "asOf": None},
        "codex": {"models": [], "partial": True, "source": "계정 확인 불가로 제외", "asOf": None},
        "copilot": {"models": [], "partial": True, "source": "모델별 로컬 사용 기록 없음", "asOf": None},
    }
    cache_path = home / ".local" / "state" / "herdr-usage" / "history.json"
    cache = _read_cache(cache_path)
    totals = defaultdict(lambda: {"tokens": None, "known": True, "calls": 0, "sessions": None})
    latest_cache_day = None
    cache_used = False
    if isinstance(cache, dict) and isinstance(cache.get("rows"), list):
        for item in cache["rows"][:50_000]:
            if not isinstance(item, dict) or item.get("agent") != "claude":
                continue
            try:
                day = date.fromisoformat(item["d"])
            except (KeyError, TypeError, ValueError):
                continue
            latest_cache_day = max(latest_cache_day or day, day)
            name = _model(item.get("model"))
            if not name or not first <= day <= today:
                continue
            parts = tuple(_number(item.get(key)) for key in ("in", "out", "cr", "cw"))
            row = totals[name]
            if any(x is None for x in parts):
                row["known"] = False
            else:
                row["tokens"] = (row["tokens"] or 0) + sum(parts)
            n = _number(item.get("n"))
            row["calls"] = row["calls"] + n if n is not None and row["calls"] is not None else None
            cache_used = True
    live_first = max(first, latest_cache_day + timedelta(days=1)) if latest_cache_day else first
    live, limited, live_at = ({}, False, None)
    if live_first <= today:
        live, limited, live_at = _claude_live(home / ".claude" / "projects", live_first, today, now_ms)
    for name, item in live.items():
        row = totals[name]
        if item["tokens"] is not None:
            row["tokens"] = (row["tokens"] or 0) + item["tokens"]
        row["known"] = row["known"] and item["known"]
        row["calls"] = row["calls"] + item["calls"] if row["calls"] is not None else None
        row["sessions"] = len(item["sessions"]) if row["sessions"] is None and not cache_used else None
    if totals:
        models = [{"name": name, "tokens": row["tokens"], "sessions": row["sessions"], "calls": row["calls"],
                   **({"incomplete": True} if not row["known"] and row["tokens"] is not None else {})}
                  for name, row in sorted(totals.items())]
        result["claude"] = {"models": models, "partial": limited or cache_used or live_first <= today,
                            "source": "기존 집계·최근 로컬 기록" if cache_used else "최근 로컬 기록",
                            "asOf": max(live_at or 0, int(cache_path.stat().st_mtime * 1000) if cache_used else 0) or None}
    return result
