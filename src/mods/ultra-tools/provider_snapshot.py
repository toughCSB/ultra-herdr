"""Read Provider Monitor's own local, persisted usage. No login or network."""
from pathlib import Path
import hashlib
import json
import os
import plistlib
import sys
from uuid import UUID

# Empty in the public release. Tests may patch this value; normal use reads the
# selected email on the same device as Provider Monitor.
CODEX_EMAIL_SHA256 = ""
FAMILIES = ("claude", "codex", "grok", "agy", "opencode")
DEFAULT = {"claude":"5h","codex":"weekly","grok":"weekly","agy":"weekly","opencode":"monthly"}


def selection_digest(home):
    path = Path(home)/".config/herdr-app/ultra-codex-account.txt"
    try:
        if path.stat().st_size > 1024:
            return None
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeError):
        return None
    if len(lines) != 1:
        return None
    email = lines[0].strip()
    if not email or any(c.isspace() for c in email) or email.count("@") != 1:
        return None
    return hashlib.sha256(email.casefold().encode()).hexdigest()


def selected(email, wanted=None):
    return bool(isinstance(email, str) and (wanted or CODEX_EMAIL_SHA256)
                and hashlib.sha256(email.strip().casefold().encode()).hexdigest() == (wanted or CODEX_EMAIL_SHA256))


def read_json(file):
    try:
        if file.stat().st_size < 4*1024*1024:
            value = json.loads(file.read_text(encoding="utf-8-sig"))
            if isinstance(value,dict):
                return value
    except (OSError,ValueError):
        pass
    return {}


def entry(snapshot, apple=False):
    """Export only metering fields. In particular no account, plan or path data."""
    def timestamp(value):
        if type(value) not in (int,float):
            return None
        return round((value+978307200)*1000) if apple else value
    status=snapshot.get("status","ok")
    if status not in ("ok","stale","backoff"):
        return {}
    windows=[]
    for w in snapshot.get("windows",[]) or []:
        if not isinstance(w,dict) or w.get("count") is not None or w.get("derived"):
            continue
        used=w.get("usedFraction" if apple else "used")
        if type(used) not in (int,float) or not 0<=used<=1:
            continue
        win={k:str(w[k])[:72] for k in ("id","label","group","duration") if w.get(k) is not None}
        win.update(used=used,resets_at=timestamp(w.get("resetsAt" if apple else "resets_at")))
        windows.append(win)
    return {"windows":windows,"fetched_at":timestamp(snapshot.get("fetchedAt" if apple else "fetched_at")),
            "stale":status!="ok"}


def snapshot(home, system=sys.platform, roaming=None, *, scope=None):
    home=Path(home)
    wanted=CODEX_EMAIL_SHA256 or selection_digest(home)
    is_mac=system=="darwin"
    if is_mac:
        with (home/"Library/Preferences/com.toughcsb.providermonitor.plist").open("rb") as f:
            cfg=plistlib.load(f)
        data={x["id"]:x for x in json.loads(cfg.get("lastGoodReadings",b"[]"))}
        accounts=json.loads(cfg.get("managedMonitoringAccounts.v1",b"[]"))
        prefs=cfg.get("providerRingCadence") or {}
        family=cfg.get("antigravityHeadlineModel")
        basis=cfg.get("percentBasis")
    elif system=="win32":
        base=Path(roaming or os.environ.get("APPDATA") or home/"AppData/Roaming")/"codenotch"
        cfg=read_json(base/"config.json")
        data={k:read_json(base/(file+".json")) for k,file in
              (("claude","usage"),("gemini","antigravity"),("grok","grok"),("opencode","opencode"))}
        saved=read_json(base/"managed-snapshots.json")
        accounts=cfg.get("managed_accounts",[])
        prefs=cfg.get("ring_limits") or {}
        family=cfg.get("antigravity_model")
        basis=cfg.get("percent_basis")
    else:
        return {}
    out={}
    for name in FAMILIES:
        key="gemini" if name=="agy" else name
        slot=None
        if name=="codex":
            choices=[]
            for account in accounts or []:
                if not isinstance(account,dict) or account.get("disconnected") or account.get("family" if is_mac else "provider")!="codex":
                    continue
                ident=account.get("identity")
                if is_mac:
                    if not isinstance(ident,dict) or not selected(ident.get("email"),wanted):
                        continue
                    try:
                        managed="codex-managed-"+str(UUID(account["id"]))
                    except (KeyError,ValueError,TypeError,AttributeError):
                        continue
                else:
                    if not isinstance(ident,str) or not selected(ident.partition("\x1f")[0],wanted):
                        continue
                    managed="codex-managed-"+str(account.get("slot"))
                    row=saved.get(managed) or {}
                    if row.get("identity")!=ident:
                        continue
                    data[managed]=row.get("snapshot") or {}
                workspace=ident.get("workspaceID") if is_mac else ident.partition("\x1f")[2]
                choices.append((managed,account.get("slot"),workspace))
            if len(choices)!=1:
                continue
            key,slot,workspace=choices[0]
            # Only the local collector needs a fingerprint to match session creators.
            if scope is not None and isinstance(workspace,str) and workspace.strip():
                scope["workspace"]=hashlib.sha256(workspace.strip().casefold().encode()).hexdigest()
        elif is_mac and name=="claude":
            connected=set(cfg.get("connectedProviders",[]))
            managed=[k for k in cfg.get("providerOrder",[]) if k.startswith("claude-managed-") and k in connected and k in data]
            if managed:
                key=managed[0]
        try:
            result=entry(data.get(key) or {},is_mac)
        except (ValueError,TypeError,AttributeError):
            continue
        if not result.get("windows"):
            continue
        cadence=prefs.get(key,prefs.get(name,DEFAULT[name]))
        result["cadence"]=cadence if cadence in ("5h","weekly","monthly","automatic") else DEFAULT[name]
        result["basis"]="used" if basis=="used" else "remaining"
        if name=="agy":
            result["family"]="3p" if family in ("3p","thirdParty") else "gemini"
        if name=="codex":
            result["verified"]=True
            if type(slot) is int and 0 < slot < 100:
                result["slot"]=slot
        out[name]=result
    return out


if __name__=="__main__":
    try:
        print(json.dumps(snapshot(Path.home()),ensure_ascii=True,allow_nan=False))
    except (OSError,ValueError,KeyError,TypeError,AttributeError,plistlib.InvalidFileException):
        print("{}")
