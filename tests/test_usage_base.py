import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest


MODULE = Path(__file__).resolve().parents[1] / "src/mods/ultra-tools/usage_base.py"
spec = importlib.util.spec_from_file_location("usage_base", MODULE)
usage_base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usage_base)


class UsageBaseTests(unittest.TestCase):
    def test_cache_and_live_do_not_overlap_and_repeated_claude_message_is_counted_once(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            cache = home / ".local/state/herdr-usage/history.json"
            cache.parent.mkdir(parents=True)
            cache.write_text(json.dumps({"rows": [{"d": "2026-12-12", "agent": "claude",
                "model": "claude-a", "in": 2, "out": 3, "cr": 4, "cw": 5, "n": 1},
                {"d": "2026-12-12", "agent": "codex", "model": "secret", "in": 999}]}))
            project = home / ".claude/projects/p"
            project.mkdir(parents=True)
            def record(day, output):
                return {"type": "assistant", "sessionId": "private-id", "timestamp": day,
                    "message": {"id": "call-1", "model": "claude-b", "usage": {
                        "input_tokens": 1, "output_tokens": output,
                        "cache_creation_input_tokens": 3, "cache_read_input_tokens": 4}}}
            (project / "private.jsonl").write_text("\n".join(json.dumps(x) for x in (
                record("2026-12-12T10:00:00Z", 100),
                record("2026-12-13T10:00:00Z", 2),
                record("2026-12-13T10:00:01Z", 5))) + "\n")
            now = int(datetime(2026, 12, 13, 23, tzinfo=timezone.utc).timestamp() * 1000)
            got = usage_base.collect(home, now, 7)
            models = {x["name"]: x for x in got["claude"]["models"]}
            self.assertEqual(models["claude-a"], {"name": "claude-a", "tokens": 14,
                "sessions": None, "calls": 1})
            self.assertEqual(models["claude-b"]["tokens"], 13)
            self.assertEqual(models["claude-b"]["calls"], 1)
            self.assertEqual(got["codex"]["models"], [])
            self.assertEqual(got["copilot"]["models"], [])
            self.assertNotIn("private", json.dumps(got))

    def test_incomplete_history_keeps_confirmed_tokens(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            cache = home / ".local/state/herdr-usage/history.json"
            cache.parent.mkdir(parents=True)
            row = {"agent":"claude","model":"small","in":7,"out":2,"cr":0,"cw":0,"n":1}
            cache.write_text(json.dumps({"rows":[dict(row,d="2026-12-12"),
                dict(row,d="2026-10-30",out=None)]}))
            now = int(datetime(2026,12,13,12).timestamp()*1000)
            old = usage_base.collect(home,now,90)["claude"]["models"][0]
            self.assertEqual(old["tokens"],9)
            self.assertTrue(old["incomplete"])
            self.assertEqual(old["calls"],2)

    def test_no_files_and_invalid_days(self):
        with tempfile.TemporaryDirectory() as folder:
            got = usage_base.collect(Path(folder), 1797090000000, 1)
            self.assertEqual(got["claude"]["models"], [])
            self.assertTrue(got["claude"]["partial"])
            with self.assertRaises(ValueError):
                usage_base.collect(Path(folder), 1797090000000, 2)


if __name__ == "__main__":
    unittest.main()
