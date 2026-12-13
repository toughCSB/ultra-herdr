"""Read only the process trees belonging to visible Herdr terminals.

The stop operation rechecks both process identities and ancestry. It is never
called while this file is imported, or during a mod check.
"""
import ctypes
import json
import os
import re
import signal
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path


def mac_processes():
    result = subprocess.run(
        ["ps", "-axo", "pid=,ppid=,%cpu=,rss=,lstart=,comm="],
        capture_output=True, text=True, timeout=8, check=True, env={**os.environ,"LC_ALL":"C"},
    )
    rows = {}
    for line in result.stdout.splitlines():
        parts = line.split(None, 9)
        if len(parts) != 10:
            continue
        try:
            pid, parent = int(parts[0]), int(parts[1])
            cpu, rss = float(parts[2]), int(parts[3]) * 1024
        except ValueError:
            continue
        rows[pid] = dict(pid=pid, parent=parent, cpu=cpu, rss=rss,
                         born=" ".join(parts[4:9]), name=parts[9][:160])
    return rows


def windows_processes():
    from ctypes import wintypes

    class ProcessEntry(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("usage", wintypes.DWORD),
                    ("pid", wintypes.DWORD), ("heap", ctypes.c_void_p),
                    ("module", wintypes.DWORD), ("threads", wintypes.DWORD),
                    ("parent", wintypes.DWORD), ("priority", wintypes.LONG),
                    ("flags", wintypes.DWORD), ("name", wintypes.WCHAR * 260)]

    class MemoryCounters(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("faults", wintypes.DWORD),
                    ("peak", ctypes.c_size_t), ("working", ctypes.c_size_t),
                    ("peak_paged", ctypes.c_size_t), ("paged", ctypes.c_size_t),
                    ("peak_nonpaged", ctypes.c_size_t), ("nonpaged", ctypes.c_size_t),
                    ("pagefile", ctypes.c_size_t), ("peak_pagefile", ctypes.c_size_t)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel.Process32FirstW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ProcessEntry)]
    kernel.Process32NextW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ProcessEntry)]
    kernel.OpenProcess.restype = ctypes.c_void_p
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.GetProcessTimes.argtypes = [ctypes.c_void_p] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(MemoryCounters), wintypes.DWORD]
    handle = kernel.CreateToolhelp32Snapshot(2, 0)
    if handle == ctypes.c_void_p(-1).value:
        raise OSError("프로세스 목록을 읽지 못했습니다")
    rows = {}
    entry = ProcessEntry()
    entry.size = ctypes.sizeof(entry)
    try:
        found = kernel.Process32FirstW(handle, ctypes.byref(entry))
        while found:
            pid = int(entry.pid)
            proc = kernel.OpenProcess(0x1000, False, pid)
            born, rss, cpu_time = "", None, None
            if proc:
                try:
                    created, exited, kernel_time, user_time = [wintypes.FILETIME() for _ in range(4)]
                    if kernel.GetProcessTimes(proc, ctypes.byref(created), ctypes.byref(exited),
                                              ctypes.byref(kernel_time), ctypes.byref(user_time)):
                        value = lambda t: (t.dwHighDateTime << 32) | t.dwLowDateTime
                        born = str(value(created))
                        cpu_time = (value(kernel_time) + value(user_time)) / 10_000_000
                    memory = MemoryCounters()
                    memory.size = ctypes.sizeof(memory)
                    if psapi.GetProcessMemoryInfo(proc, ctypes.byref(memory), memory.size):
                        rss = int(memory.working)
                finally:
                    kernel.CloseHandle(proc)
            rows[pid] = dict(pid=pid, parent=int(entry.parent), cpu=None, cpu_time=cpu_time,
                             rss=rss, born=born, name=str(entry.name)[:160])
            found = kernel.Process32NextW(handle, ctypes.byref(entry))
    finally:
        kernel.CloseHandle(handle)
    return rows


def process_tree(rows, root):
    """Return a bounded tree, excluding an unrelated PID reused for another root."""
    if root not in rows:
        return []
    children = {}
    for item in rows.values():
        children.setdefault(item["parent"], []).append(item["pid"])
    found, queue, seen = [], [root], set()
    while queue and len(found) < 150:
        pid = queue.pop(0)
        if pid in seen or pid not in rows:
            continue
        seen.add(pid)
        found.append(rows[pid])
        queue.extend(children.get(pid, []))
    return found


def system_stats():
    if os.name == "nt":
        from ctypes import wintypes

        class Memory(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("load", wintypes.DWORD),
                        ("total", ctypes.c_ulonglong), ("available", ctypes.c_ulonglong),
                        ("total_page", ctypes.c_ulonglong), ("available_page", ctypes.c_ulonglong),
                        ("total_virtual", ctypes.c_ulonglong), ("available_virtual", ctypes.c_ulonglong),
                        ("extended", ctypes.c_ulonglong)]

        k = ctypes.WinDLL("kernel32")
        mem = Memory()
        mem.size = ctypes.sizeof(mem)
        if not k.GlobalMemoryStatusEx(ctypes.byref(mem)):
            raise OSError("메모리 상태를 읽지 못했습니다")
        def times():
            idle, kernel, user = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
            if not k.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
                return None
            value = lambda x: (x.dwHighDateTime << 32) | x.dwLowDateTime
            return value(idle), value(kernel) + value(user)
        first = times()
        time.sleep(0.15)
        last = times()
        cpu = None
        if first and last and last[1] > first[1]:
            cpu = round(100 * (1 - (last[0] - first[0]) / (last[1] - first[1])), 1)
        return dict(cpu=cpu, total=int(mem.total), used=int(mem.total - mem.available))
    total = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], timeout=4).strip())
    vm = subprocess.check_output(["vm_stat"], text=True, timeout=4)
    page = int(re.search(r"page size of (\d+)", vm).group(1))
    counts = {key: int(value.replace(".", "")) for key, value in
              re.findall(r"Pages (free|inactive|speculative):\s*([\d.]+)", vm)}
    available = sum(counts.values()) * page
    output = subprocess.run(["top", "-l", "2", "-n", "0", "-s", "1"],
                            capture_output=True, text=True, timeout=6)
    samples = re.findall(r"CPU usage:\s*([\d.]+)% user,\s*([\d.]+)% sys", output.stdout)
    cpu = round(sum(map(float, samples[-1])), 1) if samples else None
    return dict(cpu=cpu, total=total, used=max(0, min(total, total - available)))


def usage_snapshot():
    """Read an existing dashboard cache. Never read a token or call a provider."""
    path = Path.home() / ".local/state/herdr-usage/view.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    out = {}
    # Read only the chosen account on this device, also for remote inspection.
    try:
        import runpy
        pm=runpy.run_path(str(Path(__file__).with_name("provider_snapshot.py")))["snapshot"](Path.home())
        account=pm.get("codex") or {}
        if account.get("verified"):
            for w in account.get("windows",[]):
                if w.get("duration")=="604800" or re.search("week|주간",w.get("label",""),re.I):
                    out["codex"]=dict(pct=100*w["used"],resets=w.get("resets_at"),at=account.get("fetched_at"),verified=True)
                    break
    except (OSError,ValueError,TypeError,KeyError):
        pass
    for name in ("claude", "antigravity", "agy", "grok"):
        item = (data.get("weeks") or {}).get(name)
        if not isinstance(item, dict) or item.get("none"):
            continue
        pct, at, end = item.get("pct"), item.get("at"), item.get("end")
        if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in (pct, at, end)):
            out[name] = dict(pct=pct, at=at, resets=end)
    # Grok already logs the quota. Never use an expired window or query its account.
    try:
        with (Path.home()/".grok/logs/unified.jsonl").open("rb") as log:
            log.seek(max(0,log.seek(0,2)-2_000_000))
            for line in reversed(log.readlines()):
                if b"billing: fetched credits config" not in line:
                    continue
                row=json.loads(line)
                config=row["ctx"]["config"]
                pct=config.get("creditUsagePercent")
                window=config["currentPeriod"]
                epoch=lambda s: int(datetime.fromisoformat(s.replace("Z","+00:00")).timestamp()*1000)
                if isinstance(pct,(float,int)) and window["type"]=="USAGE_PERIOD_TYPE_WEEKLY":
                    out["grok"]=dict(at=epoch(row["ts"]),resets=epoch(window["end"]),pct=pct)
                break
    except (OSError,ValueError,KeyError,TypeError,AttributeError):
        pass
    return out


def handle(request):
    roots = [x for x in request.get("roots", []) if isinstance(x, int) and 1 < x < 2**31][:100]
    rows = windows_processes() if os.name == "nt" else mac_processes()
    if request.get("op") == "stop":
        target = request.get("target") or {}
        root, pid = target.get("root"), target.get("pid")
        if not isinstance(root, int) or not isinstance(pid, int) or pid == root or pid in (0, 1, os.getpid()):
            raise ValueError("보호된 프로세스입니다")
        tree = process_tree(rows, root)
        item = next((x for x in tree[1:] if x["pid"] == pid), None)
        if not item or item["born"] != target.get("born") or not item["born"] or item["name"] != target.get("name") or \
                rows[root]["born"] != target.get("root_born"):
            raise ValueError("실행 상태가 바뀌었습니다. 새로고침하세요")
        if os.name == "nt":
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.OpenProcess.restype = ctypes.c_void_p
            kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
            kernel.CloseHandle.argtypes = [ctypes.c_void_p]
            kernel.TerminateProcess.argtypes = [ctypes.c_void_p, ctypes.c_uint]
            handle = kernel.OpenProcess(0x1001, False, pid)
            if not handle:
                raise OSError("중지 권한이 없습니다")
            try:
                from ctypes import wintypes
                kernel.GetProcessTimes.argtypes = [ctypes.c_void_p] + [ctypes.POINTER(wintypes.FILETIME)]*4
                stamps = [wintypes.FILETIME() for _ in range(4)]
                if not kernel.GetProcessTimes(handle, *(ctypes.byref(x) for x in stamps)) or str(
                        (stamps[0].dwHighDateTime<<32)|stamps[0].dwLowDateTime) != item["born"]:
                    raise ValueError("프로세스가 변경되었습니다.")
                if not kernel.TerminateProcess(handle, 1):
                    raise OSError("중지하지 못했습니다")
            finally:
                kernel.CloseHandle(handle)
        else:
            os.kill(pid, signal.SIGTERM)
        return {"stopped": pid}
    groups = []
    for root in roots:
        tree = process_tree(rows, root)
        if tree:
            groups.append(dict(root=root, root_born=tree[0]["born"], processes=tree[:60]))
    return dict(groups=groups, system=system_stats(), usage=usage_snapshot(), at=int(time.time() * 1000))


if __name__ == "__main__":
    try:
        print(json.dumps(handle(json.loads(sys.argv[1])), ensure_ascii=False))
    except (OSError, ValueError, subprocess.SubprocessError, KeyError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(2)
