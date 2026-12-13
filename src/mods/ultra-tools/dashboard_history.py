"""Local adapter for Agent Usage. The workspace digest stays in this machine's collector."""
import json
from pathlib import Path
import runpy
import sys

def history(home, now_ms, enabled):
    base=Path(__file__).parent
    result={}
    if "codex" in enabled:
        try:
            scope={}
            runpy.run_path(str(base/"provider_snapshot.py"))["snapshot"](home,scope=scope)
            result.update(scope)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
    extra=[key for key in ("agy","grok","opencode") if key in enabled]
    if extra:
        result.update(runpy.run_path(str(base/"usage_extra.py"))["dashboard"](home,now_ms,extra))
    return result

if __name__=="__main__":
    print(json.dumps(history(Path(sys.argv[1]),int(sys.argv[2]),sys.argv[3:]),separators=(",",":"),allow_nan=False))
