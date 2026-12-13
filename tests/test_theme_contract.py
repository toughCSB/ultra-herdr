import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import device


class ThemeContractTests(unittest.TestCase):
    def test_golden_layout_choices_and_fingerprint(self):
        fixture = json.loads((ROOT / "tests/fixtures/theme-layout-golden.json").read_text())
        original = fixture["layout"].encode()
        cases = {case["key"]: case for case in fixture["cases"]}
        original_slot = fixture["base_slot"].encode()
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            layout = home / device.LAYOUT
            layout.parent.mkdir()
            layout.write_bytes(original)
            expected = device.fingerprint(home, device.LAYOUT)
            self.assertEqual(device.theme_slot(original), original_slot)
            for key, case in cases.items():
                raw = original.replace(original_slot, case["slot"].encode())
                if case["veil"]:
                    raw = device.ray_frame(raw, True)
                layout.write_bytes(raw)
                self.assertEqual(device.theme_slot(raw), case["slot"].encode(), key)
                self.assertEqual(device.fingerprint(home, device.LAYOUT), expected, key)
            for raw in (
                original.replace(b"ultra-brown", b"custom-brown"),
                original.replace(b'"root"', b'"other"'),
                original + b" ",
            ):
                layout.write_bytes(raw)
                self.assertNotEqual(device.fingerprint(home, device.LAYOUT), expected)


if __name__ == "__main__":
    unittest.main()
