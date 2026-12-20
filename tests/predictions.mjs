import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const chromeDir = process.env.CHROME_HOME
  ? process.env.CHROME_HOME
  : path.resolve(import.meta.dirname, "../src/mods/ultra-chrome");

const coreUrl = pathToFileURL(path.join(chromeDir, "predictions-core.mjs")).href;
const keysUrl = pathToFileURL(path.join(chromeDir, "predictions-keys.mjs")).href;
const enginePath = path.join(chromeDir, "predictions-engine.mjs");
const engineUrl = pathToFileURL(enginePath).href;

const core = await import(coreUrl);
const keysMod = await import(keysUrl);
const engineMod = await import(engineUrl);

// 1. Pure-JS SHA-256 parity with node:crypto across ASCII, Korean, emoji, and multi-block inputs.
for (const sample of [
  "",
  "abc",
  "울트라허더 프롬프트 예측 제안 기능 테스트 🚀",
  "가나다라마바사아자차카타파하0123456789".repeat(250),
]) {
  const expected = createHash("sha256").update(sample, "utf8").digest("hex");
  assert.equal(core.sha256Hex(sample), expected, "Pure-JS SHA-256 must match FIPS 180-4");
  assert.equal(core.sha256Hex16(sample), expected.slice(0, 16));
}

// 2. Agent vs shell classification & 3.5.2 Codex taskProof integration.
assert.equal(
  core.isCodingAgentTarget({
    pane: { terminal: "t1", program: { key: "zsh", shell: true } },
    terminal: { address: "t1", state: "live", foreground: { name: "zsh" }, status: null },
  }),
  false,
  "Plain zsh shell must be excluded",
);
assert.equal(
  core.isCodingAgentTarget({
    pane: { terminal: "sv/t2", program: { key: "pwsh", shell: true } },
    terminal: { address: "sv/t2", state: "live", foreground: { name: "pwsh.exe" }, status: null },
  }),
  false,
  "Plain PowerShell must be excluded",
);
assert.equal(
  core.isCodingAgentTarget({
    pane: { terminal: "t3", program: { key: "nvim", shell: false } },
    terminal: { address: "t3", state: "live", foreground: { name: "nvim" }, status: null },
  }),
  false,
  "Non-agent TUI editor must be excluded",
);

for (const [appName, expectedApp] of [
  ["antigravity", "agy"],
  ["codex", "codex"],
  ["claude-code", "claude"],
  ["opencode", "omo"],
]) {
  const state = core.resolveCodingAgentState({
    agent: { address: "t10", app: appName, status: "done", program: { key: appName, agent: true } },
    pane: { pane: "p10", terminal: "t10", app: appName, program: { key: appName, agent: true } },
    terminal: {
      address: "t10",
      state: "live",
      created_ms: 1000,
      turn: 7,
      status: { app: appName, state: "idle" },
    },
  });
  assert.equal(state.isAgent, true);
  assert.equal(state.eligible, true);
  assert.equal(state.app, expectedApp);
}

const codexWorking = core.resolveCodingAgentState({
  agent: { address: "t11", app: "codex", status: "working", program: { key: "codex", agent: true } },
  terminal: {
    address: "t11",
    state: "live",
    created_ms: 500,
    turn: 3,
    status: { app: "codex", state: "working" },
  },
  taskProof: { session: "s-1", turnId: "turn-1", status: "inProgress" },
});
assert.equal(codexWorking.eligible, false);
assert.equal(codexWorking.status, "working");

const codexCompleted = core.resolveCodingAgentState({
  agent: { address: "t11", app: "codex", status: "idle", program: { key: "codex", agent: true } },
  terminal: {
    address: "t11",
    state: "live",
    created_ms: 500,
    turn: 3,
    status: { app: "codex", state: "idle" },
  },
  taskProof: { session: "s-1", turnId: "turn-2", status: "completed", completedAt: 9999 },
});
assert.equal(codexCompleted.eligible, true);
assert.match(codexCompleted.turnKey, /turn-2/);

// Regression (3.6.6): `done` (with transient `resultId`) -> `idle` (acknowledged, `resultId` cleared)
// on the SAME turn MUST preserve an identical `turnKey` so visible suggestion chips do not vanish.
{
  const unreadDone = core.resolveCodingAgentState({
    agent: { address: "t12", app: "antigravity", status: "done", program: { key: "agy", agent: true } },
    attentionAgent: { address: "t12", status: "done", resultId: "[1700000000000,5]" },
    terminal: {
      address: "t12",
      state: "live",
      created_ms: 1700000000000,
      turn: 34,
      status: { app: "antigravity", state: "idle" },
    },
    sidebarState: { agents: { t12: { status: "done", resultId: "[1700000000000,5]" } } },
  });
  const acknowledgedIdle = core.resolveCodingAgentState({
    agent: { address: "t12", app: "antigravity", status: "idle", program: { key: "agy", agent: true } },
    attentionAgent: { address: "t12", status: "idle" },
    terminal: {
      address: "t12",
      state: "live",
      created_ms: 1700000000000,
      turn: 34,
      status: { app: "antigravity", state: "idle" },
    },
    sidebarState: { agents: { t12: { status: "idle" } } },
  });
  assert.equal(unreadDone.eligible, true);
  assert.equal(acknowledgedIdle.eligible, true);
  assert.equal(
    unreadDone.turnKey,
    acknowledgedIdle.turnKey,
    "Acknowledging done -> idle on the same turn must not change turnKey",
  );
}

// 3. Soft-wrap row reassembly + TUI chrome stripping + 400 prior / 600+600 head+tail extraction.
const softWrapped = core.rowsToScreenText([
  { cells: [..."기존 복구 프로그램이 마지막 재"].map((text) => ({ text, wide: true })), wrapped: true },
  { cells: [..."부팅 시점만 확인했습니다."].map((text) => ({ text, wide: true })), wrapped: false },
  { cells: [..."╭─ ▸ Ultra-herdr • 01900002…0004"].map((text) => ({ text, wide: false })), wrapped: false },
]);
assert.match(softWrapped, /마지막 재부팅 시점만 확인했습니다\./);

const longHead = "앞부분핵심결론_".repeat(95); // > 600 chars
const longMiddle = "중간상세로그내용_".repeat(180); // > 1400 chars
const longTail =
  "끝부분선택지안내: 1번 방안(빠른 패치)과 2번 방안(구조 분리) 중 어떤 방향으로 진행할까요? " +
  "추가로 회귀 테스트 범위도 확인해 주세요. ".repeat(14); // > 600 chars

const rawTuiScreen = [
  "\x1b[32m› 이전 지시: 현재 레이아웃 구조와 테마 계약을 먼저 점검해 줘 " + "상세배경설명 ".repeat(80) + "\x1b[0m",
  "",
  "⏺ 이전 에이전트 답변: 레이아웃과 테마 계약을 모두 점검했습니다. " + "보조설명 ".repeat(80),
  "",
  "› 지금 프롬프트 예측 제안 엔진을 설계하고 선택지를 정리해 줘",
  "",
  `• ${longHead}`,
  longMiddle,
  longTail,
  "• Hook failed",
  "  └ plugin contents changed; hook approval required",
  "Worked for 14m 24s • 4:14 PM",
  "› Ask Codex to do anything",
  "╭─ ▸ Ultra-herdr • 01900002…0004",
  "├─ ✦ GPT-6.3-Astra (xh) │ ● 26%",
  "╰─ W 76% ↓1.3B c1.28B ↑2.03M",
  "← for agents            ⚠ 1 • f2",
].join("\n");

const agyScreenSample = [
  "> 최종적으로 적용된 모델들 깔끔하게 정리해줘봐",
  "",
  "다음 진행 제안 (제안)",
  "방금 완료한 실시간 스트리밍 STT와 함께 커밋·push까지 마무리할까요?",
  "",
  "> ",
  "╭─00000000-0000-4000-8000-000000000001───────────────────────────────────────────╮",
  "│ ⌂ D:\\Projects\\Sample-workspace ⎇ main  +61:35:16  ✦ Gemini Carbon (High) │",
  "│ █ 1.1M (107%) 100%                                                             │",
  "│ 8.5M/9.0M (302.2M/319.5M) 1.8M/1.9M                                     v0.9.9 │",
  "╰────────────────────────────────────────────────────────────────────────────────╯",
  "Gemini Carbon (High) 5h ████████ 19% 02h21m  7d ████████ 58% 01d17h",
].join("\n");
const agyConv = core.extractTerminalConversation(agyScreenSample);
assert.ok(agyConv.lastAssistantReply.endsWith("커밋·push까지 마무리할까요?"));
assert.ok(!agyConv.lastAssistantReply.includes("302.2M"));
assert.ok(!agyConv.lastAssistantReply.includes("v0.9.9"));

const conv = core.extractTerminalConversation(rawTuiScreen);
assert.equal(conv.messages.length, 4);
assert.equal(conv.lastUserPrompt, "지금 프롬프트 예측 제안 엔진을 설계하고 선택지를 정리해 줘");
assert.ok(!conv.lastAssistantReply.includes("Ask Codex"));
assert.ok(!conv.lastAssistantReply.includes("GPT-6.3-Astra"));
assert.ok(!conv.lastAssistantReply.includes("Worked for 14m"));
assert.ok(!conv.lastAssistantReply.includes("Hook failed"));

const builtPrompt = core.buildSuggestionUserPrompt({ messages: conv.messages, app: "codex" });
const priorMatch = builtPrompt.match(/\[이전 문맥 \(400자 이내 압축\)\]\n([\s\S]*?)\n\n\[방금 끝난/);
assert.ok(priorMatch, "Prior context section must exist");
assert.ok(
  priorMatch[1].length <= core.PRIOR_CONTEXT_MAX_CHARS,
  `Prior context (${priorMatch[1].length}) must be <= 400 chars`,
);
assert.ok(builtPrompt.includes(" … [중략] … "), "Long assistant answer must preserve head + tail");
assert.ok(builtPrompt.includes("앞부분핵심결론_"), "Head 600 chars must be preserved");
assert.ok(
  builtPrompt.includes("1번 방안(빠른 패치)과 2번 방안(구조 분리)") ||
    builtPrompt.includes("회귀 테스트 범위도 확인해 주세요."),
  "Tail 600 chars must be preserved",
);

const clippedDirect = core.clipMessageForSuggestionPrompt(
  "START_MARKER_" + "가".repeat(700) + "MIDDLE_DROPPED" + "나".repeat(700) + "_END_OPTION_2",
  { isLatestAssistant: true },
);
assert.ok(clippedDirect.startsWith("START_MARKER_"));
assert.ok(clippedDirect.endsWith("_END_OPTION_2"));
assert.ok(!clippedDirect.includes("MIDDLE_DROPPED"));
assert.equal(
  clippedDirect.length,
  core.LAST_ASSISTANT_HEAD_CHARS + " … [중략] … ".length + core.LAST_ASSISTANT_TAIL_CHARS,
);

// 4. JSON code fence, balanced bracket scanner, trailing commas, and candidate sanitizer.
assert.deepEqual(
  core.parseSuggestionsJsonText(
    '다음은 추천 질문입니다:\n```json\n[\n  "1번 방안으로 바로 진행해 줘",\n  "변경된 파일 핵심만 요약해 줘",\n  "고마워",\n]\n```',
    "지금 설계해 줘",
  ),
  ["1번 방안으로 바로 진행해 줘", "변경된 파일 핵심만 요약해 줘"],
);

assert.deepEqual(
  core.parseSuggestionsJsonText(
    '설명 텍스트 [참고용 메모] 뒤의 실제 배열: {"suggestions": ["회귀 테스트(전체) 돌리고 알려줘", "열린 괄호(깨진 조각", "지금 설계해 줘", "잘린 문장...", "회귀 테스트(전체) 돌리고 알려줘"]}',
    "지금 설계해 줘",
  ),
  ["회귀 테스트(전체) 돌리고 알려줘"],
);

// 5. 3-tier pipeline: Gemini Helium -> OpenAI gpt-6-luna (>=500ms guard) -> Heuristic,
//    LRU cache (48 max, 15m LLM TTL vs 45s heuristic TTL), ref-counted inFlight abort isolation,
//    immediate user abort without Tier 2/3 fallthrough, and secret-free error logs.
{
  let fakeNow = 1_000_000;
  const logs = [];
  const calls = [];

  const pipeline = core.createPredictionPipeline({
    now: () => fakeNow,
    logger: (tier, reason) => logs.push({ tier, reason }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.includes("gemini-helium:generateContent")) {
        assert.ok(!url.includes("key="), "API key must NEVER appear in Gemini URL");
        assert.equal(init.headers["x-goog-api-key"], "AIzaSyDummyKeyForUnitTest1234567890");
        const parsedBody = JSON.parse(init.body);
        assert.equal(parsedBody.generationConfig.temperature, 0.3);
        assert.equal(parsedBody.generationConfig.maxOutputTokens, 512);
        assert.equal(parsedBody.generationConfig.responseMimeType, "application/json");
        assert.deepEqual(parsedBody.generationConfig.thinkingConfig, { thinkingLevel: "LOW" });
        assert.equal(
          "thinkingBudget" in parsedBody.generationConfig,
          false,
          "thinkingBudget must NOT be set",
        );
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: '["내부 추론 텍스트는 절대 노출되면 안 됨"]' },
                      {
                        text: '["1번 방안으로 바로 구현 진행해 줘", "변경 파일이랑 리스크 먼저 정리해 줘", "테스트까지 통과시키고 결과 알려줘"]',
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error("Unexpected URL");
    },
  });

  const first = await pipeline.generate({
    targetId: "t1",
    turnKey: "turn-1",
    app: "agy",
    googleApiKey: "AIzaSyDummyKeyForUnitTest1234567890",
    openAiApiKey: "sk-DummyOpenAiKeyForUnitTest1234567890",
    messages: [
      { role: "user", content: "구조 분석해 줘" },
      { role: "assistant", content: "1번 방안과 2번 방안 중 선택해 주세요." },
    ],
  });
  assert.equal(first.model, "gemini-helium");
  assert.equal(first.cached, false);
  assert.equal(first.suggestions.length, 3);
  assert.ok(!first.suggestions.some((s) => s.includes("내부 추론")));
  assert.equal(calls.length, 1);

  // Cache hit within 15 minutes (0 network calls).
  fakeNow += 14 * 60_000;
  const second = await pipeline.generate({
    targetId: "t1",
    turnKey: "turn-1",
    app: "agy",
    googleApiKey: "AIzaSyDummyKeyForUnitTest1234567890",
    messages: [
      { role: "user", content: "구조 분석해 줘" },
      { role: "assistant", content: "1번 방안과 2번 방안 중 선택해 주세요." },
    ],
  });
  assert.equal(second.cached, true);
  assert.equal(second.model, "gemini-helium");
  assert.equal(calls.length, 1);

  // Expires after 15 minutes.
  fakeNow += 2 * 60_000;
  await pipeline.generate({
    targetId: "t1",
    turnKey: "turn-1",
    app: "agy",
    googleApiKey: "AIzaSyDummyKeyForUnitTest1234567890",
    messages: [
      { role: "user", content: "구조 분석해 줘" },
      { role: "assistant", content: "1번 방안과 2번 방안 중 선택해 주세요." },
    ],
  });
  assert.equal(calls.length, 2);
}

// Tier 1 fail -> Tier 2 gpt-6-luna when >= 500ms remains; skip Tier 2 -> Tier 3 heuristic when < 500ms remains.
{
  let fakeNow = 2_000_000;
  const logs = [];
  let openAiCalls = 0;

  const pipelineWithBudget = core.createPredictionPipeline({
    now: () => fakeNow,
    logger: (tier, reason) => logs.push({ tier, reason }),
    fetchImpl: async (url, init) => {
      if (url.includes("gemini-helium")) {
        fakeNow += 1_200; // 3,800ms remaining >= 500ms
        throw new Error(
          "Gemini HTTP 503 with secret AIzaSySecretLeak999999999999 and prompt 민감프롬프트",
        );
      }
      openAiCalls += 1;
      assert.ok(url.endsWith("/v1/chat/completions"));
      assert.equal(init.headers.Authorization, "Bearer sk-TestOpenAiKey123456789012345");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "gpt-6-luna");
      assert.equal(body.max_completion_tokens, 480);
      assert.equal("temperature" in body, false, "gpt-6-luna must NOT include temperature");
      assert.equal("max_tokens" in body, false, "gpt-6-luna must NOT include legacy max_tokens");
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '["원인부터 바로 수정하고 테스트 돌려줘", "변경 범위를 먼저 표로 정리해 줘"]',
                },
              },
            ],
          };
        },
      };
    },
  });

  const tier2Res = await pipelineWithBudget.generate({
    targetId: "t2",
    turnKey: "turn-a",
    googleApiKey: "AIzaSySecretLeak999999999999",
    openAiApiKey: "sk-TestOpenAiKey123456789012345",
    messages: [{ role: "assistant", content: "테스트에서 오류가 발생했습니다." }],
  });
  assert.equal(tier2Res.model, "gpt-6-luna");
  assert.equal(openAiCalls, 1);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].tier, "gemini-helium");
  assert.equal(logs[0].reason, "http_status_503");
  assert.ok(!JSON.stringify(logs).includes("AIza"));
  assert.ok(!JSON.stringify(logs).includes("민감프롬프트"));

  // Now consume 4,650ms in Tier 1 so only 350ms (< 500ms) remains -> must skip Tier 2 and use heuristic (45s TTL).
  let tier2SkippedCalls = 0;
  const pipelineLowBudget = core.createPredictionPipeline({
    now: () => fakeNow,
    fetchImpl: async (url) => {
      if (url.includes("gemini-helium")) {
        fakeNow += 4_650; // 350ms left (< 500ms)
        return { ok: false, status: 429, async json() { return {}; } };
      }
      tier2SkippedCalls += 1;
      throw new Error("Tier 2 should have been skipped when budget < 500ms");
    },
  });

  const tier3Res = await pipelineLowBudget.generate({
    targetId: "t2",
    turnKey: "turn-b",
    googleApiKey: "AIzaSySecretLeak999999999999",
    openAiApiKey: "sk-TestOpenAiKey123456789012345",
    messages: [
      {
        role: "assistant",
        content: "1번 방안과 2번 방안 중 어떤 방식으로 진행할까요?",
      },
    ],
  });
  assert.equal(tier2SkippedCalls, 0, "OpenAI Tier 2 must not run with < 500ms remaining");
  assert.equal(tier3Res.model, "heuristic-fallback");
  assert.ok(tier3Res.suggestions.length >= 2);

  // Heuristic cache hits at +30s, expires after +46s (short 45s TTL).
  fakeNow += 30_000;
  const tier3Cached = await pipelineLowBudget.generate({
    targetId: "t2",
    turnKey: "turn-b",
    messages: [
      {
        role: "assistant",
        content: "1번 방안과 2번 방안 중 어떤 방식으로 진행할까요?",
      },
    ],
  });
  assert.equal(tier3Cached.cached, true);
  fakeNow += 20_000; // 50s total > 45s
  const tier3Expired = await pipelineLowBudget.generate({
    targetId: "t2",
    turnKey: "turn-b",
    messages: [
      {
        role: "assistant",
        content: "1번 방안과 2번 방안 중 어떤 방식으로 진행할까요?",
      },
    ],
  });
  assert.equal(tier3Expired.cached, false);
}

// 48-entry LRU eviction check.
{
  const lruPipeline = core.createPredictionPipeline({
    fetchImpl: async () => ({ ok: false, status: 500, async json() { return {}; } }),
  });
  for (let i = 0; i < 50; i++) {
    await lruPipeline.generate({
      targetId: `pane-${i}`,
      turnKey: `turn-${i}`,
      messages: [{ role: "assistant", content: `완료 보고 #${i}: 검증을 마쳤습니다.` }],
    });
  }
  assert.equal(lruPipeline.cacheSize(), 48, "LRU cache must stay bounded at 48 entries");
}

// Ref-counted inFlight deduplication + isolated caller abort + full abort stopping Tier 2/3 fallthrough.
{
  let upstreamFetchCount = 0;
  let openAiFallbackCount = 0;
  let releaseGemini;
  const geminiGate = new Promise((resolve) => {
    releaseGemini = resolve;
  });

  const sharedPipeline = core.createPredictionPipeline({
    fetchImpl: async (url, init) => {
      if (url.includes("gemini-helium")) {
        upstreamFetchCount += 1;
        await geminiGate;
        if (init.signal?.aborted) {
          const err = new Error("Aborted");
          err.name = "AbortError";
          throw err;
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                { content: { parts: [{ text: '["공유 호출 결과를 바탕으로 진행해 줘"]' }] } },
              ],
            };
          },
        };
      }
      openAiFallbackCount += 1;
      throw new Error("Should not call OpenAI");
    },
  });

  const caller1 = new AbortController();
  const caller2 = new AbortController();
  const commonOpts = {
    targetId: "shared-t",
    turnKey: "turn-9",
    googleApiKey: "AIzaSySharedTestKey123456789012345",
    openAiApiKey: "sk-SharedTestKey1234567890123456",
    messages: [{ role: "assistant", content: "설계안을 정리했습니다." }],
  };

  const p1 = sharedPipeline.generate({ ...commonOpts, signal: caller1.signal });
  const p2 = sharedPipeline.generate({ ...commonOpts, signal: caller2.signal });
  assert.equal(upstreamFetchCount, 1, "Concurrent identical requests must share 1 inFlight fetch");

  // Caller 1 aborts -> Caller 1 resolves empty immediately, Caller 2 still succeeds!
  caller1.abort();
  const r1 = await p1;
  assert.deepEqual(r1.suggestions, []);

  releaseGemini();
  const r2 = await p2;
  assert.deepEqual(r2.suggestions, ["공유 호출 결과를 바탕으로 진행해 줘"]);
  assert.equal(openAiFallbackCount, 0);

  // Now single caller aborts mid-flight -> upstream aborts immediately and NEVER falls through to Tier 2 or Tier 3!
  let tier2CalledOnAbort = 0;
  const abortPipeline = core.createPredictionPipeline({
    fetchImpl: async (url, init) => {
      if (url.includes("gemini-helium")) {
        return await new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            "abort",
            () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            },
            { once: true },
          );
        });
      }
      tier2CalledOnAbort += 1;
      return { ok: true, status: 200, async json() { return {}; } };
    },
  });

  const soleCaller = new AbortController();
  const abortPromise = abortPipeline.generate({
    targetId: "abort-t",
    turnKey: "turn-abort",
    googleApiKey: "AIzaSyAbortTestKey123456789012345",
    openAiApiKey: "sk-AbortTestKey1234567890123456",
    messages: [{ role: "assistant", content: "1번과 2번 중 골라 주세요." }],
    signal: soleCaller.signal,
  });
  soleCaller.abort();
  const abortedResult = await abortPromise;
  assert.deepEqual(abortedResult.suggestions, [], "User abort must NOT fall back to heuristic");
  assert.equal(abortedResult.model, "none");
  assert.equal(tier2CalledOnAbort, 0, "User abort must NOT fall through to Tier 2");
  assert.equal(abortPipeline.cacheSize(), 0, "Aborted call must NOT populate cache");
}

// 6. Modular API key discovery (env, static config file parser rejecting shell injection, win32cred/keychain mocks).
{
  const parsedEnv = keysMod.parseStaticEnvAssignments(
    [
      "# comment",
      'export GOOGLE_API_KEY="AIzaSyStaticProfileKey123456789012"',
      "OPENAI_API_KEY='sk-StaticOpenAiProfileKey1234567890'",
      'GEMINI_API_KEY="$(cat /etc/passwd)"',
    ].join("\n"),
    ["GOOGLE_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"],
  );
  assert.equal(parsedEnv.get("GOOGLE_API_KEY"), "AIzaSyStaticProfileKey123456789012");
  assert.equal(parsedEnv.get("OPENAI_API_KEY"), "sk-StaticOpenAiProfileKey1234567890");
  assert.equal(parsedEnv.has("GEMINI_API_KEY"), false, "Command expansion must be rejected");

  assert.equal(
    keysMod.unwrapSecretValue('{"value": "sk-JsonWrappedOpenTypelessKey123456789"}'),
    "sk-JsonWrappedOpenTypelessKey123456789",
  );

  let winLauncherAttempts = 0;
  const resolvedWin = keysMod.resolvePredictionApiKeys({
    env: {},
    platform: "win32",
    existsImpl: () => false,
    execSyncImpl: (bin) => {
      winLauncherAttempts += 1;
      if (bin === "python") {
        // Simulate first launcher returning empty/null credentials -> must continue to `py`.
        return JSON.stringify({ google_key: null, openai_key: null });
      }
      return JSON.stringify({
        google_key: "AIzaSyWindowsCredKey12345678901234",
        openai_key: "sk-WindowsCredOpenAiKey123456789012",
      });
    },
  });
  assert.equal(winLauncherAttempts, 2, "Must try secondary `py` launcher when `python` yields null");
  assert.equal(resolvedWin.googleSource, "win32cred");
  assert.equal(resolvedWin.openAiSource, "win32cred");

  // macOS Keychain fallback chain: UltraHerdr.OpenAI / OPENAI_API_KEY absent ->
  // falls back to UltraHerdr.OpenAI.Fallback and OpenTypeless (with JSON value parsing).
  const resolvedMacFallback = keysMod.resolvePredictionApiKeys({
    env: {},
    platform: "darwin",
    existsImpl: () => false,
    execSyncImpl: (_cmd, args) => {
      const sIdx = args.indexOf("-s");
      const svc = sIdx >= 0 ? args[sIdx + 1] : "";
      if (svc === "UltraHerdr.Google.Gemini") return "AIzaSyMacPrimaryGoogleKey12345678901\n";
      if (svc === "UltraHerdr.OpenAI.Fallback") {
        return "sk-MacFallbackOpenAiKey123456789012\n";
      }
      throw new Error("Item not found");
    },
  });
  assert.equal(resolvedMacFallback.googleSource, "keychain");
  assert.equal(resolvedMacFallback.openAiSource, "keychain");
  assert.equal(resolvedMacFallback.openAiApiKey, "sk-MacFallbackOpenAiKey123456789012");

  const resolvedMacOpenTypeless = keysMod.resolvePredictionApiKeys({
    env: {},
    platform: "darwin",
    existsImpl: () => false,
    execSyncImpl: (_cmd, args) => {
      const sIdx = args.indexOf("-s");
      const aIdx = args.indexOf("-a");
      const svc = sIdx >= 0 ? args[sIdx + 1] : "";
      const acct = aIdx >= 0 ? args[aIdx + 1] : "";
      if (svc === "OpenTypeless" && acct === "stt.openai-transcribe.api_key") {
        return '{"value":"sk-MacOpenTypelessJsonKey1234567890"}\n';
      }
      throw new Error("Item not found");
    },
  });
  assert.equal(resolvedMacOpenTypeless.openAiSource, "keychain");
  assert.equal(resolvedMacOpenTypeless.openAiApiKey, "sk-MacOpenTypelessJsonKey1234567890");

  // Lazy OS credential-store retry in `runThreeTierPrediction` when a stale env GOOGLE_API_KEY returns HTTP 400.
  {
    const engineMod = await import(pathToFileURL(enginePath).href);
    const seenHeaders = [];
    const retryRes = await engineMod.runThreeTierPrediction(
      {
        prompt: "[방금 끝난 에이전트 마지막 대답]\n1번과 2번 중 골라 주세요.",
        lastUserPrompt: "옵션 알려줘",
        lastAssistantReply: "1번과 2번 중 골라 주세요.",
        totalTimeoutMs: 4000,
      },
      {
        keyOptions: {
          env: { GOOGLE_API_KEY: "AIzaSyStaleInvalidProfileKey1234567890" },
          platform: "darwin",
          existsImpl: () => false,
          execSyncImpl: (_cmd, args) => {
            if (args.includes("UltraHerdr.Google.Gemini")) {
              return "AIzaSyFreshKeychainGoogleKey1234567890\n";
            }
            throw new Error("Item not found");
          },
        },
        fetchImpl: async (_url, init) => {
          const headerKey = init.headers["x-goog-api-key"];
          seenHeaders.push(headerKey);
          if (headerKey === "AIzaSyStaleInvalidProfileKey1234567890") {
            return { ok: false, status: 400, async json() { return {}; } };
          }
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                candidates: [
                  { content: { parts: [{ text: '["1번 방안으로 바로 적용해 줘"]' }] } },
                ],
              };
            },
          };
        },
      },
    );
    assert.equal(retryRes.model, "gemini-helium");
    assert.deepEqual(seenHeaders, [
      "AIzaSyStaleInvalidProfileKey1234567890",
      "AIzaSyFreshKeychainGoogleKey1234567890",
    ]);
  }

  // Also test predictions-engine.mjs live lease file wipe & cancellation via subprocess.
  const tmpDir = await mkdtemp(path.join(tmpdir(), "ultra-pred-test-"));
  try {
    const reqFile = path.join(tmpDir, "pred-lease.json");
    await writeFile(
      reqFile,
      JSON.stringify({
        prompt: "[방금 끝난 에이전트 마지막 대답]\n1번 방안과 2번 방안 중 골라 주세요.",
        lastUserPrompt: "방안 알려줘",
        lastAssistantReply: "1번 방안과 2번 방안 중 골라 주세요.",
        totalTimeoutMs: 2500,
      }),
    );
    const childOut = await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [enginePath, reqFile], {
        env: {
          ...process.env,
          ULTRA_PREDICTIONS_DISABLE_KEYCHAIN: "1",
          ULTRA_PREDICTIONS_GEMINI_API_KEY: "",
          ULTRA_PREDICTIONS_OPENAI_API_KEY: "",
          GEMINI_API_KEY: "",
          GOOGLE_API_KEY: "",
          OPENAI_API_KEY: "",
          HOME: tmpDir,
          USERPROFILE: tmpDir,
        },
      });
      let out = "";
      proc.stdout.on("data", (d) => {
        out += String(d);
      });
      proc.on("error", reject);
      proc.on("close", (code) => resolve({ code, out }));
    });
    assert.equal(childOut.code, 0);
    assert.equal(existsSync(reqFile), false, "Engine must clean up transient request file");
    const engineJson = JSON.parse(childOut.out);
    assert.equal(engineJson.model, "heuristic-fallback");
    assert.ok(engineJson.suggestions.length >= 2);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

// 7. Native GPUI PredictionBarController & Non-Submitting Acceptance (`predictions.js` in VM).
{
  function makeElem(tag) {
    const node = {
      tag,
      elemId: null,
      childrenList: [],
      handlers: {},
      styles: {},
    };
    const proxy = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "__node") return node;
          if (prop === "id") {
            return (v) => {
              node.elemId = v;
              return proxy;
            };
          }
          if (prop === "child") {
            return (c) => {
              if (c !== null && c !== undefined && c !== false) node.childrenList.push(c);
              return proxy;
            };
          }
          if (prop === "children") {
            return (arr) => {
              for (const c of arr ?? []) {
                if (c !== null && c !== undefined && c !== false) node.childrenList.push(c);
              }
              return proxy;
            };
          }
          if (prop === "when") {
            return (cond, fn) => (cond ? fn(proxy) : proxy);
          }
          if (prop === "map") {
            return (fn) => fn(proxy);
          }
          if (prop === "on_click") {
            return (fn) => {
              node.handlers.click = fn;
              return proxy;
            };
          }
          if (prop === "on_mouse_down") {
            return (_btn, fn) => {
              node.handlers.mouseDown = fn;
              return proxy;
            };
          }
          if (prop === "on_size_change") {
            return (fn) => {
              node.handlers.sizeChange = fn;
              return proxy;
            };
          }
          return (...args) => {
            node.styles[String(prop)] = args;
            return proxy;
          };
        },
      },
    );
    return proxy;
  }

  function findById(rootProxy, targetId) {
    const n = rootProxy?.__node;
    if (!n) return null;
    if (n.elemId === targetId) return n;
    for (const child of n.childrenList) {
      if (typeof child === "object") {
        const hit = findById(child, targetId);
        if (hit) return hit;
      }
    }
    return null;
  }

  const sharedMap = new Map();
  const runCalls = [];
  const hcCalls = [];
  const spawned = [];
  let windowVisible = true;
  let barPx = 30;
  let currentFocus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", shown: null };
  let currentPanes = [
    {
      pane: "p1",
      terminal: "t1",
      tab: "tab1",
      focused: true,
      app: "codex",
      status: "working",
      program: { key: "codex", name: "Codex", agent: true, shell: false },
    },
    {
      pane: "p2",
      terminal: "t2",
      tab: "tab1",
      focused: false,
      app: null,
      status: null,
      program: { key: "zsh", name: "zsh", agent: false, shell: true },
    },
  ];
  let currentAgents = [
    {
      address: "t1",
      pane: "p1",
      space: "s1",
      tab: "tab1",
      status: "working",
      app: "codex",
      program: { key: "codex", name: "Codex", agent: true },
      focused: true,
    },
  ];
  let currentTerminals = [
    {
      address: "t1",
      state: "live",
      created_ms: 1000,
      pid: 50,
      turn: 1,
      status: { app: "codex", state: "working" },
      labels: {},
    },
    {
      address: "t2",
      state: "live",
      created_ms: 2000,
      pid: 60,
      turn: 0,
      status: null,
      foreground: { name: "zsh" },
      labels: {},
    },
  ];
  let screenTextByTerminal = {
    t1: "› 테스트 돌려줘\n\n• 전체 단위 테스트 18개를 통과했습니다. 1번(커밋) 또는 2번(추가 리팩터) 중 골라 주세요.",
  };

  const herdrMock = {
    checking: () => false,
    window: () => ({ visible: windowVisible, platform: "macos" }),
    layout: () => ({
      id: "root",
      theme: "ultra-brown",
      children: [{ id: "predictions-bar", size: { px: barPx } }],
    }),
    theme: () => ({
      chrome: "#1a1412",
      surface: "#241c19",
      hover: "#312622",
      border: "#3d302b",
      foreground: "#f5ebe6",
      muted: "#b8a59d",
      dim: "#7d6c65",
      accent: "#e5995c",
    }),
    shared: (k) => sharedMap.get(k),
    setShared: (k, v) => sharedMap.set(k, v),
    focused: () => currentFocus,
    panes: () => currentPanes,
    agents: () => currentAgents,
    terminals: () => currentTerminals,
    terminalRows: (addr) => {
      const txt = screenTextByTerminal[addr];
      if (!txt) return null;
      const rows = txt.split("\n").map((line) => ({
        cells: [...line].map((ch) => ({ text: ch, wide: false })),
        wrapped: false,
      }));
      return { total: rows.length, rows };
    },
    hc: async (args) => {
      hcCalls.push(args);
      return { code: 0, stdout: "" };
    },
    run: (cmd, args) => {
      runCalls.push([cmd, args]);
      if (cmd === "layout.resize" && args?.id === "predictions-bar") {
        barPx = args.px;
      }
      if (cmd === "pane.focus") {
        if (args?.pane === "p1" || args?.terminal === "t1") {
          currentFocus = { ...currentFocus, pane: "p1", terminal: "t1" };
        }
      }
      return null;
    },
    exec: async () => ({ code: 0, stdout: '{"suggestions":[],"model":"none"}' }),
    writeTextFile: async () => {},
    appHome: () => "/tmp/fake-herdr-home",
  };

  let clipboardContent = "USER_ORIGINAL_CLIPBOARD_SECRET";
  const clipboardWrites = [];
  const sleepCalls = [];
  const cxMock = {
    notify() {},
    stop_propagation() {},
    read_from_clipboard: () => clipboardContent,
    write_to_clipboard: (val) => {
      clipboardContent = val;
      clipboardWrites.push(val);
    },
    sleep: async (ms) => {
      sleepCalls.push(ms);
    },
    spawn: (fn) => {
      const p = Promise.resolve().then(() => fn(cxMock));
      spawned.push(p);
      return { cancel() {}, is_done: () => false };
    },
    timer: {
      after: (_ms, fn) => {
        let cancelled = false;
        return {
          cancel() {
            cancelled = true;
          },
          is_done: () => cancelled,
          fire: () => {
            if (!cancelled) fn(cxMock);
          },
        };
      },
    },
  };

  const vmContext = vm.createContext({
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Promise,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Error,
    RegExp,
    String,
    Number,
    Boolean,
    Array,
    Object,
  });

  const moduleCache = new Map();
  function synth(exportsObj) {
    return new vm.SyntheticModule(
      Object.keys(exportsObj),
      function () {
        for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
      },
      { context: vmContext },
    );
  }

  async function loadVmModule(relPath) {
    if (moduleCache.has(relPath)) return moduleCache.get(relPath);
    let fullPath = path.join(chromeDir, relPath);
    if (!existsSync(fullPath)) {
      const sharedCandidate = path.resolve(
        import.meta.dirname,
        "../src/shared",
        relPath.replace(/\.mjs$/, ".js"),
      );
      if (existsSync(sharedCandidate)) fullPath = sharedCandidate;
    }
    const src = await readFile(fullPath, "utf8");
    const m = new vm.SourceTextModule(src, { context: vmContext, identifier: relPath });
    moduleCache.set(relPath, m);
    await m.link(async (spec) => {
      if (spec === "gpui-kit")
        return synth({
          div: () => makeElem("div"),
          svg: () => makeElem("svg"),
          image: () => makeElem("image"),
        });
      if (spec === "gpui-base") return synth({ h_flex: () => makeElem("h_flex"), v_flex: () => makeElem("v_flex") });
      if (spec === "herdr") return synth(herdrMock);
      if (spec.startsWith("./")) {
        return await loadVmModule(spec.slice(2));
      }
      throw new Error(`Unexpected import in predictions.js: ${spec}`);
    });
    await m.evaluate();
    return m;
  }

  const predMod = await loadVmModule("predictions.js");
  const {
    NODE_BINARY_CANDIDATES,
    PredictionBarController,
    SKY_CHIP_PALETTE,
    createNodeEngineRunner,
    orderedNodeCandidates,
    renderPredictionsStatusToggle,
    shortcutLabelForIndex,
  } = predMod.namespace;

  assert.deepEqual([...NODE_BINARY_CANDIDATES], [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "C:/Program Files/nodejs/node.exe",
    "node",
  ]);
  assert.equal(orderedNodeCandidates("macos")[0], "/opt/homebrew/bin/node");
  assert.equal(orderedNodeCandidates("windows")[0], "C:/Program Files/nodejs/node.exe");

  // Node binary discovery & caching across macOS GUI LaunchServices ENOENT + timeout non-cascade guard.
  {
    const triedBins = [];
    const runner = createNodeEngineRunner({
      getAppHome: () => "/Users/test/.config/herdr-app",
      getWindow: () => ({ platform: "macos", visible: true }),
      execImpl: async (cmd) => {
        triedBins.push(cmd);
        if (cmd === "/opt/homebrew/bin/node") {
          const enoent = new Error("spawn /opt/homebrew/bin/node ENOENT");
          enoent.code = "ENOENT";
          throw enoent;
        }
        if (cmd === "/usr/local/bin/node") {
          return {
            code: 0,
            stdout: JSON.stringify({
              suggestions: ["노드 경로 폴백 테스트 진행해 줘"],
              model: "gemini-helium",
            }),
          };
        }
        throw new Error(`Should not reach ${cmd}`);
      },
    });

    const firstRun = await runner({
      prompt: "p",
      lastUserPrompt: "u",
      lastAssistantReply: "a",
      totalTimeoutMs: 2500,
    });
    assert.equal(firstRun.model, "gemini-helium");
    assert.equal(runner.getCachedNodeBinary(), "/usr/local/bin/node");
    assert.deepEqual(triedBins, ["/opt/homebrew/bin/node", "/usr/local/bin/node"]);

    // Second invocation MUST hit cached `/usr/local/bin/node` directly without retrying `/opt/homebrew/bin/node`.
    triedBins.length = 0;
    const secondRun = await runner({
      prompt: "p",
      lastUserPrompt: "u",
      lastAssistantReply: "a",
      totalTimeoutMs: 2500,
    });
    assert.equal(secondRun.model, "gemini-helium");
    assert.deepEqual(triedBins, ["/usr/local/bin/node"]);

    // Timeout error MUST NOT cascade across all 4 candidates.
    const timeoutBins = [];
    let fakeClock = 10_000;
    const timeoutRunner = createNodeEngineRunner({
      getAppHome: () => "/Users/test/.config/herdr-app",
      getWindow: () => ({ platform: "macos", visible: true }),
      now: () => fakeClock,
      execImpl: async (cmd) => {
        timeoutBins.push(cmd);
        fakeClock += 4_000;
        throw new Error("Process timed out after 3100ms");
      },
    });
    const timedOutRes = await timeoutRunner({
      prompt: "p",
      lastUserPrompt: "u",
      lastAssistantReply: "a",
      totalTimeoutMs: 2500,
    });
    assert.equal(timedOutRes.model, "none");
    assert.deepEqual(timeoutBins, ["/opt/homebrew/bin/node"], "Timeout must not cascade to other node paths");
  }

  assert.equal(SKY_CHIP_PALETTE.chipBg, "#7dd3fc");
  assert.equal(SKY_CHIP_PALETTE.ink, "#000000");
  assert.equal(shortcutLabelForIndex(0, { mac: true, compact: false }), "⌃⇧1");
  assert.equal(shortcutLabelForIndex(1, { mac: false, compact: false }), "Ctrl+Shift+2");
  assert.equal(shortcutLabelForIndex(1, { mac: false, compact: true }), "^⇧2");

  let runnerCalls = 0;
  const observedPrompts = [];
  const controller = new PredictionBarController({
    herdr: herdrMock,
    settleDelayMs: 0,
    restoreDelayMs: 10,
    remoteRunner: async ({ lastUserPrompt }) => {
      runnerCalls += 1;
      observedPrompts.push(lastUserPrompt);
      return {
        suggestions: [
          "1번 커밋으로 바로 진행해 줘\n절대개행전송금지",
          "추가 리팩터 대상이 뭔지 먼저 보여줘",
          "변경된 파일 diff 요약해 줘",
        ],
        model: "gemini-helium",
      };
    },
  });

  // (a) While agent is `working`, chips stay hidden with ZERO layout.resize SIGWINCH bounce.
  const workingTree = controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.ok(findById(workingTree, "ultra-predictions-hidden"));
  assert.equal(barPx, 30);
  assert.equal(runnerCalls, 0);

  // (b) Agent transitions `working -> idle` (turn completes) -> triggers async prediction in place!
  currentPanes[0].status = "idle";
  currentAgents[0].status = "idle";
  currentTerminals[0].status = { app: "codex", state: "idle" };
  currentTerminals[0].turn = 2;

  controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  const shownTree = controller.render(cxMock);
  assert.equal(runnerCalls, 1);
  assert.equal(observedPrompts[0], "테스트 돌려줘");
  assert.equal(barPx, 30, "Bar slot height stays constant (zero SIGWINCH)");
  assert.deepEqual(
    shownTree.__node.styles.bg,
    ["#1a1412"],
    "Outer bar background MUST match active theme chrome, not bright sky blue",
  );
  const chip0 = findById(shownTree, "ultra-pred-chip-0");
  assert.ok(chip0, "First suggestion chip must render");
  assert.deepEqual(chip0.styles.bg, ["#7dd3fc"], "Suggestion chip MUST be bright sky blue");
  assert.deepEqual(chip0.styles.text_color, ["#000000"], "Chip text must be black");
  const keyBadge0 = findById(shownTree, "ultra-pred-key-0");
  assert.ok(keyBadge0, "Shortcut keycap badge must render on chip");
  assert.ok(keyBadge0.childrenList.includes("⌃⇧1"));

  // (c) Clicking chip 0 MUST focus pane, strip newlines, write clipboard, run `terminal.paste`,
  //     restore original clipboard, hide chips for this turn, and NEVER call `hc send`!
  currentFocus = { space: "s1", tab: "tab1", pane: "p2", terminal: "t2", shown: null };
  chip0.handlers.click({}, cxMock);
  await Promise.all(spawned.splice(0));
  await Promise.all(spawned.splice(0));

  assert.equal(
    hcCalls.some((args) => args[0] === "send"),
    false,
    "hc send MUST NEVER be called",
  );
  assert.equal(
    runCalls.some(([cmd]) => cmd === "pane.focus"),
    true,
    "Target pane must be focused before paste",
  );
  assert.equal(
    runCalls.some(([cmd]) => cmd === "terminal.paste"),
    true,
    "terminal.paste must be invoked for non-submitting draft insertion",
  );
  assert.equal(
    clipboardWrites[0],
    "1번 커밋으로 바로 진행해 줘 절대개행전송금지",
    "Newlines must be stripped before writing to clipboard",
  );
  assert.equal(
    clipboardContent,
    "USER_ORIGINAL_CLIPBOARD_SECRET",
    "Original user clipboard must be restored after paste",
  );

  // Focusing back to t1 on the SAME turn keeps chips dismissed (`dismissedTurnKey` remembered!).
  currentFocus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", shown: null };
  const afterAcceptTree = controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.ok(findById(afterAcceptTree, "ultra-predictions-hidden"));

  // (d) New turn (`working -> idle` turn 3) resets dismissal, shows fresh chips; clicking `×` dismisses turn 3.
  currentAgents[0].status = "working";
  currentTerminals[0].status = { app: "codex", state: "working" };
  controller.render(cxMock);

  currentAgents[0].status = "idle";
  currentTerminals[0].status = { app: "codex", state: "idle" };
  currentTerminals[0].turn = 3;
  screenTextByTerminal.t1 = "› 다음 작업 해줘\n\n• 새 턴 응답이 완료되었습니다. 배포 전 점검을 진행할까요?";

  controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  const turn3Tree = controller.render(cxMock);
  assert.equal(observedPrompts[1], "다음 작업 해줘");
  const dismissBtn = findById(turn3Tree, "ultra-pred-dismiss");
  assert.ok(dismissBtn);
  dismissBtn.handlers.click({}, cxMock);
  const dismissedTree = controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.ok(findById(dismissedTree, "ultra-predictions-hidden"), "× dismissal hides chips for turn 3");

  // (e) `window()?.visible === false` hides chips and blocks background generation.
  currentTerminals[0].turn = 4;
  windowVisible = false;
  const callsBeforeHidden = runnerCalls;
  const hiddenWinTree = controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.ok(findById(hiddenWinTree, "ultra-predictions-hidden"));
  assert.equal(runnerCalls, callsBeforeHidden, "No generation while window is hidden");

  // Returning `window().visible = true` resumes generation on next render!
  windowVisible = true;
  controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  const resumedTree = controller.render(cxMock);
  assert.ok(findById(resumedTree, "ultra-pred-chip-0"));

  // Keyboard shortcut acceptance (`acceptByIndex(1)`) pastes 2nd suggestion without Enter!
  assert.equal(await controller.acceptByIndex(9, cxMock), false, "Out-of-range shortcut is a safe no-op");
  const prevWritesLen = clipboardWrites.length;
  assert.equal(await controller.acceptByIndex(1, cxMock), true);
  await Promise.all(spawned.splice(0));
  assert.equal(clipboardWrites[prevWritesLen], "추가 리팩터 대상이 뭔지 먼저 보여줘");
  assert.equal(hcCalls.some((args) => args[0] === "send"), false, "Shortcut accept must NEVER call hc send");

  // Advance to turn 5 for remaining shell & toggle checks.
  currentTerminals[0].turn = 5;
  controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.ok(findById(controller.render(cxMock), "ultra-pred-chip-0"));

  // (f) Plain shell focus (`t2` zsh) immediately hides chips without resizing PTY.
  currentFocus = { space: "s1", tab: "tab1", pane: "p2", terminal: "t2", shown: null };
  assert.ok(findById(controller.render(cxMock), "ultra-predictions-hidden"));

  // (g) Switching back to already-predicted `t1` turn 5 hits synchronous `turnUiCache` in 1 render!
  currentFocus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", shown: null };
  assert.ok(
    findById(controller.render(cxMock), "ultra-pred-chip-0"),
    "Warm turnUiCache must restore chips in 1 synchronous render",
  );
  assert.equal(
    runCalls.filter(([cmd]) => cmd === "layout.resize").length,
    0,
    "Zero layout.resize calls while predictions remain ON (zero SIGWINCH flicker)",
  );

  const toggleTree = renderPredictionsStatusToggle(cxMock, herdrMock);
  assert.deepEqual(toggleTree.__node.styles.bg, ["#1a1412"], "Status toggle container matches theme");
  const pill = findById(toggleTree, "ultra-pred-toggle-pill");
  assert.ok(pill);
  assert.deepEqual(pill.styles.bg, ["#241c19"], "Status toggle pill matches theme surface");
  pill.handlers.click({}, cxMock); // Turn OFF
  assert.equal(sharedMap.get("ultra.predictions.v1")?.enabled, false);
  assert.ok(findById(controller.render(cxMock), "ultra-predictions-hidden"));
  await Promise.all(spawned.splice(0));
  assert.equal(barPx, 0, "Turning predictions OFF collapses slot asynchronously");

  pill.handlers.click({}, cxMock); // Turn back ON
  assert.equal(sharedMap.get("ultra.predictions.v1")?.enabled, true);
  controller.render(cxMock);
  await Promise.all(spawned.splice(0));
  assert.equal(barPx, 30, "Turning predictions back ON restores 30px slot");

  // (h) Regression (3.6.6): Real Herdr capability sandbox denies `clipboard.read`
  //     (`cx.read_from_clipboard()` throws) AND `herdr.run` is synchronous (`returns null`)
  //     AND clicking Chip #3 (`ultra-pred-chip-2`) while `currentFocus` ALREADY points to `t1`
  //     must still synchronously write clipboard, call `pane.focus`, call `terminal.paste`,
  //     never throw, and dismiss the current turn's chips cleanly.
  {
    const syncRunCalls = [];
    const syncHerdr = {
      ...herdrMock,
      run: (cmd, args) => {
        syncRunCalls.push([cmd, args]);
        return null;
      },
    };
    const deniedClipboardWrites = [];
    let notifyCount = 0;
    const cxDeniedRead = {
      notify() {
        notifyCount += 1;
      },
      stop_propagation() {},
      read_from_clipboard() {
        throw new Error(
          "reading the clipboard is not granted; declare capabilities.clipboard.read in the manifest",
        );
      },
      write_to_clipboard(val) {
        deniedClipboardWrites.push(val);
      },
      sleep: cxMock.sleep,
      spawn: cxMock.spawn,
      timer: cxMock.timer,
    };

    currentFocus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", shown: null };
    currentTerminals[0].turn = 6;
    const realCtrl = new PredictionBarController({
      herdr: syncHerdr,
      settleDelayMs: 0,
      restoreDelayMs: 10,
      remoteRunner: async () => ({
        suggestions: [
          "1번 방안으로 바로 적용해 줘",
          "2번 방안 변경 범위 먼저 보여줘",
          "3번 세 기기에 바로 패치 배포해 줘",
        ],
        model: "gemini-helium",
      }),
    });

    realCtrl.render(cxDeniedRead);
    await Promise.all(spawned.splice(0));
    const tree6 = realCtrl.render(cxDeniedRead);
    const chip2 = findById(tree6, "ultra-pred-chip-2");
    assert.ok(chip2, "Chip #3 must render");

    // Click Chip #3 synchronously without `await` — must complete immediately in the click handler!
    syncRunCalls.length = 0;
    chip2.handlers.click({}, cxDeniedRead);

    assert.deepEqual(deniedClipboardWrites, ["3번 세 기기에 바로 패치 배포해 줘"]);
    assert.deepEqual(
      syncRunCalls.map(([c, a]) => [c, a ? { ...a } : null]),
      [
        ["pane.focus", { pane: "p1" }],
        ["terminal.paste", null],
      ],
      "Must focus target pane unconditionally before terminal.paste even when already logically focused",
    );
    assert.ok(notifyCount >= 1, "Must notify view synchronously after chip acceptance");
    assert.ok(
      findById(realCtrl.render(cxDeniedRead), "ultra-predictions-hidden"),
      "Accepted turn chips must hide cleanly after paste",
    );

    // Also verify keyboard shortcut `acceptByIndex(2)` under denied `clipboard.read`.
    currentTerminals[0].turn = 7;
    realCtrl.render(cxDeniedRead);
    await Promise.all(spawned.splice(0));
    assert.ok(findById(realCtrl.render(cxDeniedRead), "ultra-pred-chip-2"));
    syncRunCalls.length = 0;
    const shortcutOk = await realCtrl.acceptByIndex(2, cxDeniedRead);
    assert.equal(shortcutOk, true);
    assert.equal(deniedClipboardWrites.at(-1), "3번 세 기기에 바로 패치 배포해 줘");
    assert.deepEqual(
      syncRunCalls.map(([c, a]) => [c, a ? { ...a } : null]),
      [
        ["pane.focus", { pane: "p1" }],
        ["terminal.paste", null],
      ],
    );
  }
}

console.log("Composer predictions 3-tier pipeline, sanitizer, cache, and GPUI bar checks OK");
