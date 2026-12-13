"""Called only on demand. The returned payload contains no file or user identifiers."""
import json
from pathlib import Path
import runpy
import sys
import time


def summary(home, now, days, enabled):
    if days not in (1,7,30,90):
        raise ValueError("period")
    result={}
    for name, providers in (("usage_base",("claude","copilot")),("usage_extra",("agy","grok","opencode"))):
        if not any(key in enabled for key in providers):
            continue
        try:
            collect=runpy.run_path(str(Path(__file__).with_name(name+".py")))["collect"]
            data=collect(home,now,days)
        except (OSError,ValueError,TypeError,KeyError,OverflowError):
            data={}
        for key in providers:
            if key not in enabled:
                continue
            source=data.get(key) or {"models":[],"source":"이 기기에서 기록 확인 불가","partial":True}
            source["models"].sort(key=lambda r: -(r["tokens"] or 0))
            result[key]=source
    # Never sum generic Codex history: a single CLI can serve multiple accounts.
    return {"days":days,"providers":result,"at":now}


if __name__=="__main__":
    print(json.dumps(summary(Path.home(),int(time.time()*1000),int(sys.argv[1]),sys.argv[2:]),ensure_ascii=True))
