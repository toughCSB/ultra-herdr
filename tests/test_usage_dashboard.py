"""Verify the Power Tools collector against an isolated, mixed-account history."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest


class PowerHistory(unittest.TestCase):
    def test_only_owned_sessions_flow_into_all_power_tools_stats(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            tool=root/"ultra-tools"
            tool.mkdir()
            mod=root/"agent-usage"
            mod.mkdir()
            collector=mod/"collect.mjs"
            shutil.copyfile(Path(__file__).parents[1]/"src/mods/agent-usage/collect.mjs",collector)
            profile=tool/"dashboard_history.py"
            user="selected-owner"
            digest=hashlib.sha256(user.encode()).hexdigest()
            history=root/"history"
            home=root/"home"
            logs=home/".codex/sessions"
            logs.mkdir(parents=True)
            now=datetime(2026,12,13,12,tzinfo=timezone.utc)
            def run(*flags):
                p=subprocess.run(["node",str(collector),"--home",str(home),"--no-rg","--no-devcontainers",
                    "--no-claude","--no-copilot","--now",str(int(now.timestamp()*1000)),
                    "--state",str(history),*flags],capture_output=True,check=True)
                return json.loads(p.stdout)
            for n,owner in enumerate((user,"second-owner",None)):
                payload=dict(id="thread"+str(n),cwd="/project-"+str(n),model_provider="openai",creator_account_id=owner)
                usage={"input_tokens":10+n,"output_tokens":3,"cached_input_tokens":4}
                events=[dict(type="session_meta",payload=payload),dict(type="turn_context",payload=dict(model="gpt-6-astra")),
                        dict(type="event_msg",payload=dict(type="token_count",info=dict(last_token_usage=usage)))]
                (logs/f"file{n}.jsonl").write_text("\n".join(json.dumps(dict(event,timestamp=now.isoformat()),
                        separators=(",",":")) for event in events)+"\n")
            # Older unscoped history must never be pulled back in.
            run("--now",str(int(now.timestamp()*1000)+10*86400000))
            profile.write_text("print("+repr(json.dumps(dict(workspace=digest)))+")")
            result=run("--ultra=codex")
            self.assertEqual(sum(r["in"]+r["out"]+r["cr"] for r in result["rows"]),13)
            for k in ["rows","sessions","top","recent"]:
                self.assertEqual({row["project"] for row in result[k]},{"/project-0"})
            self.assertNotIn(digest,json.dumps(result))
            self.assertNotIn(user,json.dumps(result))
            self.assertNotIn("thread0",json.dumps(result))
            profile.write_text("print('{}')")
            self.assertEqual(run("--ultra=codex")["rows"],[])
            self.assertGreater(len(run()["rows"]),1)
