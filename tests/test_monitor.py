import importlib.util
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path


SOURCE = Path(__file__).parents[1] / "src/mods/ultra-tools/monitor.py"
spec = importlib.util.spec_from_file_location("monitor_test_subject", SOURCE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MonitorTests(unittest.TestCase):
    def test_tree_excludes_unrelated_process(self):
        rows = {1: {"pid": 1, "parent": 0}, 2: {"pid": 2, "parent": 1},
                3: {"pid": 3, "parent": 2}, 9: {"pid": 9, "parent": 7}}
        self.assertEqual([p["pid"] for p in module.process_tree(rows, 2)], [2, 3])

    @unittest.skipUnless(sys.platform == "darwin", "macOS process reader")
    def test_mac_read_without_mutation(self):
        result = module.handle({"roots": [os.getpid()]})
        self.assertIn("system", result)
        self.assertGreater(result["system"]["total"], result["system"]["used"])
        self.assertEqual(result["groups"][0]["root"], os.getpid())

    def test_stop_rejects_root_and_forged_identity(self):
        with self.assertRaises(ValueError):
            module.handle({"op": "stop", "target": {"root": os.getpid(), "pid": os.getpid()}})
        with self.assertRaises(ValueError):
            module.handle({"op": "stop", "target": {"root": os.getpid(), "pid": 999999,
                                                     "born": "forged", "root_born": "forged", "name": "fake"}})


if __name__ == "__main__":
    unittest.main()
