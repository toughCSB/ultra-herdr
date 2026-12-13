"""Behavioral tests for the read-only extra provider adapter."""

import datetime as dt
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


MODULE = Path(__file__).resolve().parents[1] / "src/mods/ultra-tools/usage_extra.py"
spec = importlib.util.spec_from_file_location("usage_extra", MODULE)
usage_extra = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usage_extra)


class UsageExtraTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.now = int(dt.datetime(2026, 12, 13, 15, 0).timestamp() * 1000)

    def test_grok_filters_turns_and_does_not_double_count_cache(self):
        root = self.home / ".grok/sessions/a"
        root.mkdir(parents=True)
        today = int(dt.datetime(2026, 12, 13, 12).timestamp() * 1000)
        old = int(dt.datetime(2026, 12, 12, 12).timestamp() * 1000)
        metric = {"inputTokens": 100, "outputTokens": 20, "cachedReadTokens": 40,
                  "totalTokens": 120, "modelCalls": 2}
        (root / "usage.json").write_text(json.dumps({"turns": [
            {"endedAt": old, "modelUsage": {"grok-old": metric}},
            {"endedAt": today, "modelUsage": {"grok-new": metric}},
        ]}), encoding="utf-8")
        result = usage_extra.collect(self.home, self.now, 1)["grok"]
        self.assertEqual(result["models"], [{"name": "grok-new", "tokens": 120,
                                               "sessions": 1, "calls": 2}])
        self.assertEqual(result["asOf"], today)
        self.assertFalse(result["partial"])
        self.assertEqual(len(usage_extra.collect(self.home, self.now, 7)["grok"]["models"]), 2)

    def test_opencode_go_only_and_missing_tokens(self):
        path = self.home / ".local/share/opencode/opencode.db"
        path.parent.mkdir(parents=True)
        with sqlite3.connect(path) as con:
            con.execute("CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)")
            con.execute("CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)")
            for ident, provider, tokens in (
                ("1", "opencode-go", {"input": 11, "output": 4, "cache": {"read": 3}}),
                ("2", "opencode", {"input": 99, "output": 99}),
                ("3", "opencode-go", None),
                ("4", "opencode-go", None),
            ):
                data = {"model": {"id": "unknown" if ident=="4" else "glm-5.3-flash", "providerID": provider},
                        "time": {"created": self.now - 1000, "completed": self.now - 500}}
                if tokens is not None:
                    data["tokens"] = tokens
                con.execute("INSERT INTO session_message VALUES (?, ?, 'assistant', ?, ?)",
                            (ident, "session-a", self.now - 1000, json.dumps(data)))
        con.close()
        result = usage_extra.collect(self.home, self.now, 1)["opencode"]
        self.assertEqual(result["models"], [
            {"name": "glm-5.3-flash", "tokens": 18, "sessions": 1, "calls": 2, "incomplete": True},
            {"name": "unknown", "tokens": None, "sessions": 1, "calls": 1}])
        self.assertTrue(result["partial"])

    def test_agy_deduplicates_transcripts_and_counts_model_answers(self):
        root=self.home/".gemini/antigravity-cli/brain/test/.system_generated/logs"
        root.mkdir(parents=True)
        event=dict(source="MODEL",type="PLANNER_RESPONSE",step_index=4,created_at=self.now-1,
                   model="gemini-4-neon",input_tokens=16,output_tokens=4)
        import os
        for f in ("transcript.jsonl","transcript_full.jsonl"):
            p=root/f
            p.write_text("\n".join(json.dumps(x)for x in [event,event,{**event,"source":"USER","step_index":5}]))
            os.utime(p,(self.now/1000,self.now/1000))
        rows=usage_extra.collect(self.home,self.now,7)["agy"]["models"]
        self.assertEqual(rows,[dict(name="gemini-4-neon",tokens=20,calls=1,sessions=1)])

    def test_missing_sources_are_empty_and_agy_is_explicitly_partial(self):
        result = usage_extra.collect(self.home, self.now, 30)
        self.assertEqual(set(result), {"agy", "grok", "opencode"})
        self.assertEqual(result["agy"]["models"], [])
        self.assertTrue(result["agy"]["partial"])
        self.assertEqual(result["grok"]["models"], [])
        self.assertEqual(result["opencode"]["models"], [])

    def test_dashboard_history_is_private_and_uses_local_day_buckets(self):
        import os
        root = self.home / ".gemini/antigravity-cli/brain/private-id/.system_generated/logs"
        root.mkdir(parents=True)
        event = {"source": "MODEL", "type": "PLANNER_RESPONSE", "step_index": 1,
                 "created_at": self.now - 1000, "model": "gemini-safe",
                 "input_tokens": 10, "output_tokens": 5, "prompt": "secret prompt"}
        path = root / "transcript.jsonl"
        path.write_text(json.dumps(event) + "\n", encoding="utf-8")
        os.utime(path, (self.now / 1000, self.now / 1000))
        grok = self.home / ".grok/sessions/secret-session"
        grok.mkdir(parents=True)
        (grok / "usage.json").write_text(json.dumps({"turns": [{
            "endedAt": self.now - 9 * 86400000,
            "modelUsage": {"grok-safe": {"inputTokens": 20, "outputTokens": 4,
                                           "cachedReadTokens": 6, "modelCalls": 2}}}]}))
        db = self.home / ".local/share/opencode/opencode.db"
        db.parent.mkdir(parents=True)
        with sqlite3.connect(db) as con:
            con.execute("CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)")
            data = {"model": {"id": "go-safe", "providerID": "opencode-go"},
                    "tokens": {"input": 8, "output": 3, "cache": {"read": 2}},
                    "time": {"completed": self.now - 500}, "title": "private title"}
            con.execute("INSERT INTO session_message VALUES (?, ?, 'assistant', ?, ?)",
                        ("secret-message", "secret-session", self.now - 1000, json.dumps(data)))
        con.close()
        result = usage_extra.dashboard(self.home, self.now, ["agy", "grok", "opencode"])
        self.assertEqual(set(result), {"rows", "sessions", "top", "recent", "partial"})
        self.assertEqual({r["agent"] for r in result["rows"]}, {"agy", "grok", "opencode"})
        grok_row = next(r for r in result["rows"] if r["agent"] == "grok")
        self.assertIsNone(grok_row["h"])
        self.assertEqual((grok_row["in"], grok_row["out"], grok_row["cr"], grok_row["n"]), (14, 4, 6, 2))
        go=next(r for r in result["rows"] if r["agent"]=="opencode")
        self.assertEqual((go["in"],go["out"],go["cr"]),(8,3,2))
        self.assertEqual(len(result["sessions"]), 3)
        self.assertEqual({r["agent"] for r in result["recent"]}, {"agy", "opencode"})
        self.assertFalse(result["partial"])
        output = json.dumps(result)
        for secret in ("private-id", "secret-session", "secret-message", "secret prompt", "private title"):
            self.assertNotIn(secret, output)

    def test_dashboard_skips_disabled_readers(self):
        with patch.object(usage_extra, "_agy", side_effect=AssertionError("AGY read")), \
             patch.object(usage_extra, "_opencode", side_effect=AssertionError("OpenCode read")):
            result = usage_extra.dashboard(self.home, self.now, ["grok"])
        self.assertEqual(result["rows"], [])
        self.assertFalse(result["partial"])


if __name__ == "__main__":
    unittest.main()
