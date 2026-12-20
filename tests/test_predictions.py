import base64
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

import device
import ultra


class ComposerPredictionsTests(unittest.TestCase):
    def test_prediction_modules_are_managed_and_free_of_prohibited_patterns(self):
        expected = {
            'mods/ultra-chrome/predictions.js',
            'mods/ultra-chrome/predictions-core.mjs',
            'mods/ultra-chrome/predictions-keys.mjs',
            'mods/ultra-chrome/predictions-engine.mjs',
        }
        for dev in ('Mac', 'SV', 'HOME'):
            bundle = ultra.bundle(dev, source='development')
            self.assertTrue(expected.issubset(bundle['files'].keys()), dev)
            keys = bundle['files']['keys.json']
            self.assertEqual(keys.get('ctrl-shift-1'), 'ultra-chrome.prediction-1', dev)
            self.assertEqual(keys.get('ctrl-shift-2'), 'ultra-chrome.prediction-2', dev)
            self.assertEqual(keys.get('ctrl-shift-3'), 'ultra-chrome.prediction-3', dev)
            self.assertEqual(keys.get('ctrl-shift-0'), 'ultra-chrome.prediction-dismiss', dev)
            for rel in expected:
                self.assertTrue(device.allowed(rel), rel)

        predictions_js = (ROOT / 'src/mods/ultra-chrome/predictions.js').read_text(encoding='utf-8')
        self.assertNotIn('writeTextFile', predictions_js, 'Must never write files into appHome() to prevent hot-reload flicker')
        self.assertNotIn('on_size_change', predictions_js, 'Avoid secondary size-change redraws')
        for node_candidate in (
            '/opt/homebrew/bin/node',
            '/usr/local/bin/node',
            'C:/Program Files/nodejs/node.exe',
            '"node"',
        ):
            self.assertIn(node_candidate, predictions_js)

        keys_src = (ROOT / 'src/mods/ultra-chrome/predictions-keys.mjs').read_text(encoding='utf-8')
        self.assertNotIn('import win32cred', keys_src, 'Windows credential reader must use stdlib ctypes, not pywin32 win32cred')
        self.assertNotIn('win32cred.', keys_src, 'Windows credential reader must use stdlib ctypes, not pywin32 win32cred')
        self.assertIn('CredReadW', keys_src)
        self.assertIn('CredFree', keys_src)
        self.assertIn('UltraHerdr.Google.Gemini', keys_src)
        self.assertIn('UltraHerdr.OpenAI', keys_src)
        self.assertIn('UltraHerdr.OpenAI.Fallback', keys_src)
        self.assertIn('OpenTypeless', keys_src)

        core_src = (ROOT / 'src/mods/ultra-chrome/predictions-core.mjs').read_text(encoding='utf-8')
        self.assertIn('gemini-helium', core_src)
        self.assertIn('gpt-6-luna', core_src)
        self.assertIn('thinkingLevel: "LOW"', core_src)
        self.assertIn('max_completion_tokens: 480', core_src)

        for filename in ('predictions.js', 'predictions-core.mjs', 'predictions-keys.mjs', 'predictions-engine.mjs'):
            src = (ROOT / 'src/mods/ultra-chrome' / filename).read_text(encoding='utf-8')
            self.assertNotIn('gemini-3.5-flash-lite', src, filename)
            self.assertNotIn('gpt-4.1-mini', src, filename)
            self.assertNotIn('gpt-4.1-nano', src, filename)
            self.assertNotIn('max_tokens', src, filename)
            self.assertNotIn('thinkingBudget', src, filename)
            self.assertIsNone(re.search(r'\bhc\s*\(\s*\[\s*["\']send["\']', src), filename)
            self.assertIsNone(re.search(r'AIza[A-Za-z0-9_-]{20,}', src), filename)
            self.assertIsNone(re.search(r'sk-[A-Za-z0-9_-]{20,}', src), filename)

    def test_herdr_app_check_passes_for_built_ultra_chrome_and_ultra_tools(self):
        desk_src = (ROOT / 'src/mods/ultra-tools/desk.js').read_text(encoding='utf-8')
        self.assertIn('readClipboardSafe', desk_src)
        self.assertNotIn('this.previousClipboard=cx.read_from_clipboard()', desk_src)

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            bundle = ultra.bundle('Mac', source='development')
            for rel, content in bundle['files'].items():
                if rel == 'keys.json' or content is None:
                    continue
                if rel.startswith(('mods/ultra-chrome/', 'mods/ultra-tools/')):
                    target = home / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(base64.b64decode(content))
            for mod_name in ('ultra-chrome', 'ultra-tools'):
                res = subprocess.run(
                    ['herdr-app', 'check', str(home / 'mods' / mod_name)],
                    capture_output=True,
                    text=True,
                    timeout=25,
                )
                self.assertEqual(res.returncode, 0, f'{mod_name}: {res.stdout}{res.stderr}')

    def test_engine_lease_unlink_aborts_immediately_without_tier2_or_heuristic_fallthrough(self):
        hits = {'gemini': 0, 'openai': 0}
        entered_gemini = threading.Event()

        class SlowHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                if 'gemini-helium' in self.path:
                    hits['gemini'] += 1
                    entered_gemini.set()
                    time.sleep(1.5)
                else:
                    hits['openai'] += 1
                try:
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(b'{}')
                except OSError:
                    pass

            def log_message(self, *_args):
                pass

        server = HTTPServer(('127.0.0.1', 0), SlowHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            engine_url = (ROOT / 'src/mods/ultra-chrome/predictions-engine.mjs').as_uri()
            runner_code = f"""
import {{ runThreeTierPrediction }} from {json.dumps(engine_url)};
const ctrl = new AbortController();
setTimeout(() => ctrl.abort(), 120);
const res = await runThreeTierPrediction(
  {{
    prompt: "[방금 끝난 에이전트 마지막 대답]\\n1번과 2번 중 골라 주세요.",
    lastUserPrompt: "옵션 알려줘",
    lastAssistantReply: "1번과 2번 중 골라 주세요.",
    totalTimeoutMs: 4000,
  }},
  {{
    signal: ctrl.signal,
    geminiBaseUrl: "http://127.0.0.1:{port}",
    openAiBaseUrl: "http://127.0.0.1:{port}",
    keys: {{
      googleApiKey: "AIzaSyLocalMockTestKey1234567890123",
      openAiApiKey: "sk-LocalMockTestOpenAiKey12345678901",
    }},
  }},
);
process.stdout.write(JSON.stringify(res));
"""
            proc = subprocess.run(
                ['node', '--input-type=module', '-e', runner_code],
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertTrue(entered_gemini.is_set())
            parsed = json.loads(proc.stdout)
            self.assertTrue(parsed.get('aborted'))
            self.assertEqual(parsed.get('suggestions'), [])
            self.assertEqual(hits['openai'], 0, 'Caller abort must never fall through to Tier 2 OpenAI')
        finally:
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    unittest.main()
