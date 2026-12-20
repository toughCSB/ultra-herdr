// Pure ESM prediction core shared by Herdr GPUI views (QuickJS) and the Node
// network runner. Keep free of top-level node:* imports so `herdr-app check`
// loads this module directly inside QuickJS.

export const GEMINI_SUGGESTION_MODEL = "gemini-helium";
export const OPENAI_FALLBACK_MODEL = "gpt-6-luna";
export const HEURISTIC_FALLBACK_MODEL = "heuristic-fallback";

export const MAX_SUGGESTIONS = 3;
export const MIN_SUGGESTION_LEN = 4;
export const MAX_SUGGESTION_LEN = 68;
export const TARGET_SUGGESTION_MIN_LEN = 12;
export const TARGET_SUGGESTION_MAX_LEN = 42;

export const PRIOR_CONTEXT_MAX_CHARS = 400;
export const LAST_ASSISTANT_HEAD_CHARS = 600;
export const LAST_ASSISTANT_TAIL_CHARS = 600;

export const DEFAULT_TOTAL_TIMEOUT_MS = 5_000;
export const MIN_FALLBACK_BUDGET_MS = 500;

export const CACHE_TTL_MS = 15 * 60_000;
export const HEURISTIC_CACHE_TTL_MS = 45_000;
export const CACHE_MAX_ENTRIES = 48;

export const PREDICTIONS_SHARED_KEY = "ultra.predictions.v1";

export const SUGGESTION_SYSTEM_PROMPT = `당신은 코딩 에이전트 터미널(AGY, Codex, Claude Code, OmO 등)을 사용하는 개발자 옆에서 다음 입력을 예측하는 보조기입니다.
방금 끝난 에이전트의 마지막 대답(특히 끝부분의 결론, 선택지, 확인 질문, 멈춤 지점)과 직전 대화 흐름을 보고, 사용자가 바로 이어서 입력할 법한 현실적인 한국어 구어체 지시 또는 질문을 최대 3개 예측하세요.

규칙:
1. 반드시 JSON 문자열 배열만 출력하세요. 예: ["1번 방안으로 바로 진행해 줘", "변경된 파일 핵심 diff만 요약해 줘", "회귀 테스트까지 돌리고 결과 알려줘"]
2. 마크다운 코드펜스, 번호, 설명문, 키-값 객체를 절대 붙이지 마세요.
3. 각 항목은 사용자가 에이전트 입력창에 그대로 넣어 보낼 자연스러운 한국어 구어체 1문장(권장 12~42자)으로 작성하세요.
4. 에이전트가 선택지(1번/2번, A/B)나 승인 여부(커밋/배포/적용 진행 여부)를 물었다면 그 선택지를 바로 고르거나 비교·검토를 지시하는 문장을 우선 포함하세요.
5. "고마워", "알겠어", "네", "좋아" 같은 단순 인사·맞장구는 절대 넣지 마세요.
6. 사용자가 방금 보낸 지시와 똑같은 문장을 반복하지 마세요.`;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(input) {
  const str = String(input ?? "");
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(str);
  }
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

const rotr = (x, n) => (x >>> n) | (x << (32 - n));

export function sha256Hex(input) {
  const msg = utf8Bytes(input);
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;
  const totalLen = (((msg.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(totalLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, bitLenHi, false);
  view.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("");
}

export function sha256Hex16(input) {
  return sha256Hex(input).slice(0, 16);
}

const KNOWN_CODING_AGENTS = new Set([
  "agy",
  "antigravity",
  "codex",
  "claude",
  "claude-code",
  "omo",
  "opencode",
  "oh-my-opencode",
  "pi",
  "grok",
  "gemini",
  "gemini-cli",
  "cursor",
  "cursor-agent",
  "aider",
  "goose",
  "amp",
  "kiro",
  "windsurf",
  "cline",
  "roo",
  "droid",
  "hermes",
]);

const KNOWN_SHELLS = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "ksh",
  "csh",
  "tcsh",
  "pwsh",
  "powershell",
  "powershell.exe",
  "pwsh.exe",
  "cmd",
  "cmd.exe",
  "nu",
  "nushell",
  "xonsh",
  "login",
]);

const NON_AGENT_PROGRAMS = new Set([
  "vim",
  "nvim",
  "vi",
  "hx",
  "helix",
  "nano",
  "emacs",
  "lazygit",
  "tig",
  "htop",
  "btop",
  "top",
  "less",
  "more",
  "man",
  "ssh",
  "yazi",
  "tmux",
  "zellij",
  "docker",
  "tail",
  "watch",
]);

function baseProgramToken(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const cleaned = value.trim().replaceAll("\\", "/").split("/").pop() ?? "";
  return cleaned.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
}

function rawTerminalStatus(terminal) {
  if (!terminal) return null;
  if (typeof terminal.status === "string") return terminal.status;
  return terminal.status?.state ?? terminal.report?.state ?? null;
}

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function normalizeAgentApp({ agent, pane, terminal } = {}) {
  const candidates = [
    typeof terminal?.status === "object" ? terminal.status?.app : null,
    terminal?.report?.app,
    agent?.app,
    pane?.app,
    agent?.program?.key,
    pane?.program?.key,
    terminal?.program?.key,
    terminal?.foreground?.name,
    Array.isArray(terminal?.foreground?.argv) ? terminal.foreground.argv[0] : null,
    Array.isArray(terminal?.argv) ? terminal.argv[0] : null,
  ];
  for (const item of candidates) {
    const token = baseProgramToken(item);
    if (!token || KNOWN_SHELLS.has(token)) continue;
    if (token === "antigravity") return "agy";
    if (token === "claude-code") return "claude";
    if (token === "oh-my-opencode" || token === "opencode") return "omo";
    if (KNOWN_CODING_AGENTS.has(token)) return token;
  }
  if (parseJsonSafe(terminal?.labels?.["ultra.codex-task"])?.v === 1) return "codex";
  return "";
}

export function isCodingAgentTarget({ agent, pane, terminal } = {}) {
  if (pane?.mod && !pane?.terminal) return false;
  if (terminal && terminal.state && terminal.state !== "live") return false;

  const fgToken = baseProgramToken(
    terminal?.foreground?.name ??
      (Array.isArray(terminal?.foreground?.argv) ? terminal.foreground.argv[0] : ""),
  );
  if (fgToken && NON_AGENT_PROGRAMS.has(fgToken)) return false;

  const paneKey = baseProgramToken(pane?.program?.key);
  if (paneKey && NON_AGENT_PROGRAMS.has(paneKey)) return false;

  const app = normalizeAgentApp({ agent, pane, terminal });
  if (app) {
    // If foreground explicitly returned to a plain shell with no live agent status, treat as shell.
    const rawStatus = rawTerminalStatus(terminal);
    if (
      fgToken &&
      KNOWN_SHELLS.has(fgToken) &&
      !agent &&
      !rawStatus &&
      pane?.program?.shell === true
    ) {
      return false;
    }
    return true;
  }

  if (pane?.program?.shell === true || terminal?.program?.shell === true) return false;
  if (fgToken && KNOWN_SHELLS.has(fgToken) && !agent) return false;

  if (agent && agent.program?.shell !== true) return true;
  if (pane?.program?.agent === true || terminal?.program?.agent === true) return true;
  return false;
}

export function resolveCodingAgentState({
  agent,
  attentionAgent,
  pane,
  terminal,
  taskProof = null,
  sidebarState = null,
} = {}) {
  const address = terminal?.address ?? pane?.terminal ?? agent?.address ?? null;
  if (!address || !isCodingAgentTarget({ agent, pane, terminal })) {
    return {
      eligible: false,
      isAgent: false,
      address,
      pane: pane?.pane ?? agent?.pane ?? null,
      app: "",
      status: "none",
      turnKey: "",
    };
  }

  const app = normalizeAgentApp({ agent, pane, terminal }) || "agent";
  const raw = rawTerminalStatus(terminal);
  const effectiveStatus = attentionAgent?.status ?? agent?.status ?? pane?.status ?? raw ?? "idle";
  const sidebarAgent = sidebarState?.agents?.[address] ?? null;

  let status = effectiveStatus === "error" ? "blocked" : effectiveStatus;
  if (
    raw === "working" ||
    effectiveStatus === "working" ||
    sidebarAgent?.status === "working" ||
    (app === "codex" && taskProof?.status === "inProgress" && !taskProof?.question && raw === "working")
  ) {
    status = "working";
  } else if (
    raw === "blocked" ||
    raw === "error" ||
    effectiveStatus === "blocked" ||
    sidebarAgent?.status === "blocked" ||
    (app === "codex" && taskProof?.status === "inProgress" && taskProof?.question === true)
  ) {
    status = "blocked";
  } else if (
    status === "done" ||
    status === "idle" ||
    (app === "codex" && taskProof?.status === "completed")
  ) {
    status = status === "done" ? "done" : "idle";
  }

  const created = terminal?.created_ms ?? 0;
  const turnNum = Number(terminal?.turn) || 0;
  const codexMarker =
    app === "codex" && taskProof?.session
      ? `${taskProof.session}:${taskProof.turnId ?? taskProof.completedAt ?? ""}:${taskProof.status ?? ""}`
      : "";
  // Do NOT include transient `resultId` in `turnMarker`: `attentionAgents` clears `resultId`
  // when an unread `done` result is acknowledged (`done` -> `idle`) on pane focus/click,
  // which would otherwise flip `turnKey` mid-turn and clear already-visible chips.
  const turnMarker = codexMarker || `t${turnNum}`;
  const turnKey = `${address}:${created}:${turnMarker}`;

  return {
    eligible: status === "done" || status === "idle",
    isAgent: true,
    address,
    pane: pane?.pane ?? agent?.pane ?? null,
    app,
    status,
    turnKey,
    turnMarker,
  };
}

export function rowsToScreenText(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const out = [];
  let current = "";
  for (const row of rows) {
    const cells = Array.isArray(row?.cells) ? row.cells : [];
    const line = cells
      .map((cell) => {
        const t = typeof cell?.text === "string" ? cell.text : "";
        return t === "" ? " " : t;
      })
      .join("")
      .trimEnd();
    const trimmed = line.trim();
    const isBoxBordered = /^[│┃╭├╰┌└].*[│┃╮┤╯┐┘]$/.test(trimmed);
    if (isBoxBordered) {
      if (current) {
        out.push(current);
        current = "";
      }
      out.push(line);
      continue;
    }
    if (row?.wrapped) {
      current += line;
    } else {
      out.push(current + line);
      current = "";
    }
  }
  if (current) out.push(current);
  return out.join("\n");
}

function stripAnsiAndControl(raw) {
  return String(raw ?? "")
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, "")
    .replace(/\x1bP[\s\S]*?\x1b\\/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

const PURE_RULE_LINE_RE = /^[\s─━═╌╍┄┅┈┉╭╮╰╯┌┐└┘├┤┬┴┼│┃╴╶╷╵]+$/u;
const CODEX_HUD_TOP_RE = /^\s*╭─\s*(?:[▸▶>]|.*(?:\bID\s+[0-9a-f]{6,}|[•·]\s*[0-9a-f]{6,8}))/i;
const CODEX_HUD_MID_RE = /^\s*├─.*(?:\bPERM\b|\bCTX\b|\bGPT-|\bo[1-9]\b|\bClaude\b|\bGemini\b|✦|\b\d{1,3}%)/i;
const CODEX_HUD_BOT_RE = /^\s*╰─.*(?:\bWEEK\b|\bW\s+\d+%|\bCACHE\b|\bused\b|↓|↑)/i;
const AGY_HUD_BOX_START_RE = /^\s*[╭┌][─━]*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{12,}[─━]*[╮┐]?\s*$/i;
const BOX_BOTTOM_BORDER_RE = /^\s*[╰└][─━]+[╯┘]?\s*$/u;
const BOXED_UUID_BORDER_RE = /^\s*[╭╰┌└][─━]+(?:[0-9a-f]{8}-[0-9a-f-]{12,})?[─━]*[╮╯┐┘]?\s*$/i;
const TUI_SHORTCUT_FOOTER_RE =
  /^\s*(?:←\s*for agents|\?\s*for shortcuts|ctrl\+[a-z0-9]+\s+to\s+\w+|shift\+tab\s+to\s+cycle|▶▶\s*bypass permissions|⏵⏵\s*bypass permissions|bypass permissions on|accept edits on|plan mode on|auto-accept edits)/i;
const QUOTA_FOOTER_RE =
  /^\s*(?:Gemini|Claude|GPT|Codex|Astra|Carbon|Neon|Opus|Sonnet|Haiku|OmO)\b.*(?:\b5h\b.*\b7d\b|\bcontext\s+left\b|\bCTX\s+\d+%)/i;
const WORKED_FOR_LINE_RE = /^\s*(?:[─✻✢✶·•⏺]\s*)?(?:Worked|Cooked|Churned|Baked|Thought)\s+for\s+\d+/i;
const HOOK_NOISE_RE = /^\s*(?:[•·]\s*Hook\s+(?:failed|succeeded)\b|└\s*plugin contents changed\b)/i;
const SPINNER_STATUS_RE =
  /^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒✻✢✶]\s*(?:Thinking|Working|Running|Reading|Searching|Editing|Generating|생각 중|작업 중)\b/i;
const COMPOSER_PLACEHOLDER_RE =
  /^\s*[›❯>]\s*(?:Ask Codex[^\n]*|Ask Claude[^\n]*|Ask Gemini[^\n]*|Ask anything[^\n]*|Type a message[^\n]*|Send a message[^\n]*|Enter a prompt[^\n]*|메시지를 입력[^\n]*)?$/i;
const TOOL_SUMMARY_NOISE_RE =
  /^\s*(?:⎿\s*(?:\(No content\)|Interrupted|Waiting)|\(\s*ctrl\+o to expand\s*\))\s*$/i;

function unboxSideBorders(line) {
  const trimmed = line.trim();
  const match = trimmed.match(/^[│┃]\s?(.*?)\s?[│┃]$/u);
  if (match) return match[1].trimEnd();
  const leftOnly = line.match(/^\s*[┃│]\s?(.*)$/u);
  // Keep Markdown tables (`| a | b |` uses ASCII pipe `|`, not box-drawing `│`/`┃`).
  if (leftOnly) return leftOnly[1].trimEnd();
  return line;
}

export function stripTuiChrome(rawScreen) {
  const clean = stripAnsiAndControl(rawScreen);
  if (!clean.trim()) return "";

  const rawLines = clean.split("\n");
  const filtered = [];
  let skipBoxDepth = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const trimmed = rawLine.trim();

    if (skipBoxDepth > 0) {
      skipBoxDepth += 1;
      if (BOX_BOTTOM_BORDER_RE.test(trimmed) || skipBoxDepth > 8) {
        skipBoxDepth = 0;
      }
      continue;
    }

    if (AGY_HUD_BOX_START_RE.test(trimmed)) {
      skipBoxDepth = 1;
      continue;
    }

    if (!trimmed) {
      if (filtered.length > 0 && filtered[filtered.length - 1] !== "") {
        filtered.push("");
      }
      continue;
    }

    if (PURE_RULE_LINE_RE.test(trimmed)) continue;
    if (BOXED_UUID_BORDER_RE.test(trimmed)) continue;
    if (CODEX_HUD_TOP_RE.test(trimmed)) continue;
    if (CODEX_HUD_MID_RE.test(trimmed)) continue;
    if (CODEX_HUD_BOT_RE.test(trimmed)) continue;
    if (TUI_SHORTCUT_FOOTER_RE.test(trimmed)) continue;
    if (QUOTA_FOOTER_RE.test(trimmed)) continue;
    if (WORKED_FOR_LINE_RE.test(trimmed)) continue;
    if (HOOK_NOISE_RE.test(trimmed)) continue;
    if (SPINNER_STATUS_RE.test(trimmed)) continue;
    if (TOOL_SUMMARY_NOISE_RE.test(trimmed)) continue;

    const unboxed = unboxSideBorders(rawLine);
    const unboxedTrimmed = unboxed.trim();
    if (!unboxedTrimmed) continue;
    if (PURE_RULE_LINE_RE.test(unboxedTrimmed)) continue;
    if (COMPOSER_PLACEHOLDER_RE.test(unboxedTrimmed)) continue;
    if (TUI_SHORTCUT_FOOTER_RE.test(unboxedTrimmed)) continue;
    if (QUOTA_FOOTER_RE.test(unboxedTrimmed)) continue;

    filtered.push(unboxed);
  }

  // Strip trailing blank lines and any trailing live composer draft prompt at the very bottom
  // (e.g., `› partial draft` or `> partial draft` right above the HUD with no assistant output after it).
  while (filtered.length > 0 && filtered[filtered.length - 1].trim() === "") {
    filtered.pop();
  }
  while (
    filtered.length > 1 &&
    /^\s*(?:›|❯|>(?!\s*\[!))\s+\S/.test(filtered[filtered.length - 1])
  ) {
    filtered.pop();
    while (filtered.length > 0 && filtered[filtered.length - 1].trim() === "") {
      filtered.pop();
    }
  }

  return filtered.join("\n").trim();
}

function matchUserPromptLine(line, prevBlankOrStart) {
  // Codex (`› ...`) and Claude (`❯ ...`) prompts are unambiguous TUI user turn markers.
  const glyphMatch = line.match(/^\s*[›❯]\s+(.+)$/u);
  if (glyphMatch) {
    const body = glyphMatch[1].trim();
    if (!body || /^(?:Ask Codex|Ask Claude|Type a message|Enter a prompt)/i.test(body)) return null;
    return body;
  }
  // AGY / generic CLI (`> ...`): only treat as a user turn prompt at start or after a blank line,
  // and exclude GFM callouts like `> [!NOTE]` or quoted markdown citations when mid-paragraph.
  if (prevBlankOrStart) {
    const angleMatch = line.match(/^\s*>\s+(.+)$/u);
    if (angleMatch) {
      const body = angleMatch[1].trim();
      if (!body || /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(body)) return null;
      return body;
    }
  }
  const labeledMatch = line.match(/^\s*(?:User|You|사용자)\s*:\s+(.+)$/iu);
  if (labeledMatch && prevBlankOrStart) {
    return labeledMatch[1].trim();
  }
  return null;
}

function normalizeAssistantTurnText(lines) {
  const joined = lines
    .map((line, idx) => {
      if (idx === 0) {
        return line.replace(/^\s*[⏺●✦]\s+/u, "");
      }
      return line;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return joined;
}

export function extractTerminalConversation(rawScreen) {
  const cleaned = stripTuiChrome(rawScreen);
  if (!cleaned) {
    return {
      cleaned: "",
      messages: [],
      lastUserPrompt: "",
      lastAssistantReply: "",
    };
  }

  const lines = cleaned.split("\n");
  const messages = [];
  let currentRole = null;
  let buffer = [];

  const flush = () => {
    if (!currentRole || buffer.length === 0) {
      buffer = [];
      return;
    }
    const text =
      currentRole === "assistant"
        ? normalizeAssistantTurnText(buffer)
        : buffer.join("\n").replace(/\s+/g, " ").trim();
    if (text) {
      if (messages.length > 0 && messages[messages.length - 1].role === currentRole) {
        messages[messages.length - 1].content += "\n\n" + text;
      } else {
        messages.push({ role: currentRole, content: text });
      }
    }
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevBlankOrStart = i === 0 || lines[i - 1].trim() === "";
    const userPrompt = matchUserPromptLine(line, prevBlankOrStart);
    if (userPrompt !== null) {
      flush();
      currentRole = "user";
      buffer.push(userPrompt);
      flush();
      currentRole = "assistant";
      continue;
    }
    if (!currentRole) {
      currentRole = "assistant";
    }
    buffer.push(line);
  }
  flush();

  // Drop trailing user message if no assistant reply followed it yet.
  while (messages.length > 0 && messages[messages.length - 1].role !== "assistant") {
    messages.pop();
  }

  let lastUserPrompt = "";
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user" && messages[i].content.trim()) {
      lastUserPrompt = messages[i].content.trim();
      break;
    }
  }
  const lastAssistantReply =
    messages.length > 0 ? messages[messages.length - 1].content.trim() : "";

  return {
    cleaned,
    messages,
    lastUserPrompt,
    lastAssistantReply,
  };
}

export function clipMessageForSuggestionPrompt(text, opts = {}) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (!opts.isLatestAssistant) {
    return normalized.length <= PRIOR_CONTEXT_MAX_CHARS
      ? normalized
      : `${normalized.slice(0, PRIOR_CONTEXT_MAX_CHARS)}…`;
  }
  const fullBudget = LAST_ASSISTANT_HEAD_CHARS + LAST_ASSISTANT_TAIL_CHARS;
  if (normalized.length <= fullBudget) {
    return normalized;
  }
  const head = normalized.slice(0, LAST_ASSISTANT_HEAD_CHARS).trimEnd();
  const tail = normalized.slice(-LAST_ASSISTANT_TAIL_CHARS).trimStart();
  return `${head} … [중략] … ${tail}`;
}

export function compressPriorMessages(messages, maxChars = PRIOR_CONTEXT_MAX_CHARS) {
  if (!Array.isArray(messages) || messages.length === 0 || maxChars <= 0) return "";
  const formatted = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const body = String(m?.content ?? "").replace(/\s+/g, " ").trim();
    if (!body) continue;
    const label = m.role === "user" ? "사용자: " : "에이전트: ";
    const separatorLen = formatted.length > 0 ? 1 : 0;
    const remaining = maxChars - used - separatorLen;
    if (remaining <= label.length + 4) break;
    const maxBody = remaining - label.length;
    const clippedBody =
      body.length <= maxBody ? body : `${body.slice(0, Math.max(1, maxBody - 1))}…`;
    const line = `${label}${clippedBody}`;
    formatted.unshift(line);
    used += line.length + separatorLen;
  }
  return formatted.join("\n");
}

export function findLastAssistantIndex(messages) {
  if (!Array.isArray(messages)) return -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "assistant" && String(messages[i]?.content ?? "").trim()) {
      return i;
    }
  }
  return -1;
}

export function findLastUserBefore(messages, beforeIdx) {
  if (!Array.isArray(messages)) return "";
  const start = Math.min(beforeIdx - 1, messages.length - 1);
  for (let i = start; i >= 0; i--) {
    if (messages[i]?.role === "user" && String(messages[i]?.content ?? "").trim()) {
      return String(messages[i].content).trim();
    }
  }
  return "";
}

export function buildSuggestionUserPrompt({ messages, app = "" } = {}) {
  const lastIdx = findLastAssistantIndex(messages);
  if (lastIdx < 0) return "";
  const prior = compressPriorMessages(messages.slice(0, lastIdx), PRIOR_CONTEXT_MAX_CHARS);
  const latest = clipMessageForSuggestionPrompt(messages[lastIdx].content, {
    isLatestAssistant: true,
  });
  const sections = [];
  if (app) sections.push(`[코딩 에이전트]\n${app}`);
  if (prior) sections.push(`[이전 문맥 (400자 이내 압축)]\n${prior}`);
  sections.push(`[방금 끝난 에이전트 마지막 대답]\n${latest}`);
  sections.push(
    "위 마지막 대답이 끝난 직후 사용자가 이어서 입력할 한국어 구어체 지시·질문 최대 3개를 JSON 문자열 배열로만 출력하세요.",
  );
  return sections.join("\n\n");
}

function stripWrappingQuotesAndTrailingPunct(input) {
  let s = String(input ?? "").trim();
  for (let pass = 0; pass < 3; pass++) {
    const prev = s;
    s = s.replace(/[,;]+$/g, "").trim();
    if (
      (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
      (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
      (s.startsWith("“") && s.endsWith("”") && s.length >= 2) ||
      (s.startsWith("‘") && s.endsWith("’") && s.length >= 2)
    ) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s;
}

export function hasBalancedDelimiters(text) {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let asciiDoubleQuotes = 0;

  for (const ch of String(text ?? "")) {
    if (ch === '"') asciiDoubleQuotes++;
    else if (ch === "(") parens++;
    else if (ch === ")") {
      parens--;
      if (parens < 0) return false;
    } else if (ch === "[") brackets++;
    else if (ch === "]") {
      brackets--;
      if (brackets < 0) return false;
    } else if (ch === "{") braces++;
    else if (ch === "}") {
      braces--;
      if (braces < 0) return false;
    }
  }

  return parens === 0 && brackets === 0 && braces === 0 && asciiDoubleQuotes % 2 === 0;
}

export function sanitizeSuggestionCandidates(rawItems, lastUserPrompt = "") {
  if (!Array.isArray(rawItems)) return [];
  const normalizedLastUser = String(lastUserPrompt ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const seen = new Set();
  const out = [];

  for (const item of rawItems) {
    if (typeof item !== "string") continue;
    let cleaned = item
      .replace(/[\r\n\t]+/g, " ")
      .replace(/^\s*(?:\d+[.)]|[-*•‣])\s*/, "")
      .replace(/\s+/g, " ")
      .trim();

    cleaned = stripWrappingQuotesAndTrailingPunct(cleaned);
    if (!cleaned) continue;
    if (cleaned.length < MIN_SUGGESTION_LEN || cleaned.length > MAX_SUGGESTION_LEN) continue;

    // Reject structural JSON/code artifacts.
    if (/[[\]{}`]/.test(cleaned)) continue;
    if (!hasBalancedDelimiters(cleaned)) continue;

    // Reject mere greetings / acknowledgements.
    if (
      /^(?:고마워(?:요)?|감사(?:합니다|해요)?|알겠(?:어|어요|습니다)|확인(?:했어|했어요|했습니다)?|좋아(?:요)?|오케이|ok|okay|네|응|그래|아니(?:오|요)?|됐어(?:요)?)[.!?~]*$/i.test(
        cleaned,
      )
    ) {
      continue;
    }

    // Reject model preamble / meta-commentary lines or truncated fragments.
    if (
      /^(?:다음은|아래는|추천\s*(?:후속|질문|프롬프트)|후속\s*(?:질문|명령|지시)|예상\s*질문|예시\s*:|here\s+are\b|suggestions?\s*:|json\b)/i.test(
        cleaned,
      )
    ) {
      continue;
    }
    if (cleaned.endsWith(":")) continue;
    if (/(?:\.\.\.|…|\\)$/.test(cleaned)) continue;

    const dedupeKey = cleaned.toLowerCase();
    if (normalizedLastUser && dedupeKey === normalizedLastUser) continue;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(cleaned);
    if (out.length >= MAX_SUGGESTIONS) break;
  }

  return out;
}

function extractStringArrayFromParsed(parsed) {
  if (Array.isArray(parsed)) {
    return parsed.filter((x) => typeof x === "string");
  }
  if (parsed && typeof parsed === "object") {
    for (const key of ["suggestions", "items", "prompts", "questions", "followUps", "replies"]) {
      const candidate = parsed[key];
      if (Array.isArray(candidate)) {
        return candidate.filter((x) => typeof x === "string");
      }
    }
  }
  return null;
}

function parseJsonWithTrailingCommaRepair(candidate) {
  try {
    return JSON.parse(candidate);
  } catch {
    // Repair trailing commas immediately preceding `]` or `}` outside strings.
    let repaired = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        repaired += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        repaired += ch;
        continue;
      }
      if (ch === ",") {
        let j = i + 1;
        while (j < candidate.length && /\s/.test(candidate[j])) j++;
        if (candidate[j] === "]" || candidate[j] === "}") {
          continue;
        }
      }
      repaired += ch;
    }
    return JSON.parse(repaired);
  }
}

export function extractBalancedJsonBlocks(text, openChar, closeChar) {
  const results = [];
  const src = String(text ?? "");
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (start < 0) {
      if (ch === openChar) {
        start = i;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        results.push(src.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return results;
}

export function parseSuggestionsJsonText(rawText, lastUserPrompt = "") {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) return [];

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidatesToTry = [];
  if (fencedMatch?.[1]) candidatesToTry.push(fencedMatch[1].trim());
  candidatesToTry.push(trimmed);

  for (const block of extractBalancedJsonBlocks(trimmed, "[", "]")) {
    candidatesToTry.push(block);
  }
  for (const block of extractBalancedJsonBlocks(trimmed, "{", "}")) {
    candidatesToTry.push(block);
  }

  for (const candidate of candidatesToTry) {
    try {
      const parsed = parseJsonWithTrailingCommaRepair(candidate);
      const arr = extractStringArrayFromParsed(parsed);
      if (arr) {
        const sanitized = sanitizeSuggestionCandidates(arr, lastUserPrompt);
        if (sanitized.length > 0) return sanitized;
      }
    } catch {
      // Try next candidate or line fallback.
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith("```") &&
        line !== "[" &&
        line !== "]" &&
        line !== "{" &&
        line !== "}",
    );

  return sanitizeSuggestionCandidates(lines, lastUserPrompt);
}

export function buildHeuristicSuggestions({
  lastAssistantReply = "",
  lastUserPrompt = "",
} = {}) {
  const reply = String(lastAssistantReply ?? "").trim();
  const tail = reply.slice(-700);
  const candidates = [];

  if (
    /(?:1[.)번]|첫\s*번째|옵션\s*1|\bA안\b)/.test(tail) &&
    /(?:2[.)번]|두\s*번째|옵션\s*2|\bB안\b)/.test(tail)
  ) {
    candidates.push(
      "1번 방안으로 바로 진행해 줘",
      "각 선택지의 장단점만 짧게 비교해 줘",
      "추천안 기준으로 변경 범위 먼저 알려줘",
    );
  } else if (
    /(?:커밋|적용|배포|푸시|push|apply|seal|진행할까요|적용할까요|멈추고|승인)/i.test(tail)
  ) {
    candidates.push(
      "지금 상태로 바로 커밋하고 적용해 줘",
      "적용 전에 변경 파일과 리스크 점검해 줘",
      "검증 결과 핵심 수치만 다시 요약해 줘",
    );
  } else if (/(?:에러|오류|실패|버그|error|fail|exception|traceback|깨지)/i.test(tail)) {
    candidates.push(
      "실패한 근본 원인이 뭔지 핵심만 짚어줘",
      "원인 수정하고 회귀 테스트 다시 돌려줘",
      "영향받는 다른 경로도 같이 점검해 줘",
    );
  } else if (/(?:테스트|검증|통과|수정|구현|파일|diff|코드|함수|모듈)/i.test(reply)) {
    candidates.push(
      "변경된 핵심 내용만 짧게 요약해 줘",
      "놓친 예외 케이스나 회귀 위험 더 봐줘",
      "이어서 진행할 다음 단계 정리해 줘",
    );
  } else if (/[?？]\s*$/.test(tail) || /(?:어떤|어느|할까요|드릴까요|원하시나요)/.test(tail)) {
    candidates.push(
      "추천하는 방향으로 바로 진행해 줘",
      "판단 근거랑 주의할 점 먼저 알려줘",
      "가장 단순하고 안전한 방법으로 해 줘",
    );
  } else {
    candidates.push(
      "방금 내용 핵심만 3줄로 요약해 줘",
      "실제 적용하려면 다음 단계로 뭘 하면 돼?",
      "주의해야 할 예외 상황도 같이 짚어줘",
    );
  }

  return sanitizeSuggestionCandidates(candidates, lastUserPrompt);
}

export function safeFailureReason(err) {
  if (err && typeof err === "object") {
    const name = "name" in err && typeof err.name === "string" ? err.name : "";
    const msg = "message" in err && typeof err.message === "string" ? err.message : "";
    if (name === "AbortError" || name === "TimeoutError" || /abort|timeout/i.test(msg)) {
      return "timeout_or_aborted";
    }
    const statusMatch = msg.match(/\bHTTP\s+(\d{3})\b/i) ?? msg.match(/\bstatus\s+(\d{3})\b/i);
    if (statusMatch) {
      return `http_status_${statusMatch[1]}`;
    }
    if (name) return name;
  }
  return "request_failed";
}

function createAbortError() {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

export function makeCancelController() {
  if (typeof AbortController === "function") {
    return new AbortController();
  }
  const listeners = new Set();
  const signal = {
    aborted: false,
    addEventListener(type, fn) {
      if (type !== "abort" || typeof fn !== "function") return;
      if (signal.aborted) fn();
      else listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "abort") listeners.delete(fn);
    },
  };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      const pending = [...listeners];
      listeners.clear();
      for (const fn of pending) {
        try {
          fn();
        } catch {}
      }
    },
  };
}

function raceWithCallerAbort(promise, callerSignal, onCallerAbort) {
  if (!callerSignal) return promise;
  if (callerSignal.aborted) {
    onCallerAbort();
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      onCallerAbort();
      reject(createAbortError());
    };
    callerSignal.addEventListener("abort", handleAbort, { once: true });
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener("abort", handleAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener("abort", handleAbort);
        reject(err);
      },
    );
  });
}

function combineSignals(a, b) {
  if (!a) return { signal: b, cleanup() {} };
  if (!b) return { signal: a, cleanup() {} };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([a, b]), cleanup() {} };
  }
  const ctrl = makeCancelController();
  const forward = () => ctrl.abort();
  if (a.aborted || b.aborted) {
    ctrl.abort();
    return { signal: ctrl.signal, cleanup() {} };
  }
  a.addEventListener("abort", forward, { once: true });
  b.addEventListener("abort", forward, { once: true });
  return {
    signal: ctrl.signal,
    cleanup() {
      a.removeEventListener("abort", forward);
      b.removeEventListener("abort", forward);
    },
  };
}

export async function callGeminiHelium({
  apiKey,
  prompt,
  lastUserPrompt = "",
  timeoutMs,
  signal,
  fetchImpl = globalThis.fetch,
  apiBaseUrl = "https://generativelanguage.googleapis.com",
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("FetchUnavailable");
  }
  const timeoutCtrl = makeCancelController();
  const timer = setTimer(() => timeoutCtrl.abort(), Math.max(1, timeoutMs));
  const combined = combineSignals(signal, timeoutCtrl.signal);
  const base = String(apiBaseUrl).replace(/\/+$/, "");
  const url = `${base}/v1beta/models/${GEMINI_SUGGESTION_MODEL}:generateContent`;

  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SUGGESTION_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 512,
          responseMimeType: "application/json",
          thinkingConfig: {
            thinkingLevel: "LOW",
          },
        },
      }),
      signal: combined.signal,
    });

    if (!res.ok) {
      throw new Error(`Gemini suggestion HTTP ${res.status}`);
    }

    const data = await res.json();
    const parts = Array.isArray(data?.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    const rawText = parts
      .filter((p) => !p?.thought && typeof p?.text === "string")
      .map((p) => p.text)
      .join("\n")
      .trim();

    return parseSuggestionsJsonText(rawText, lastUserPrompt);
  } finally {
    clearTimer(timer);
    combined.cleanup();
  }
}

export async function callOpenAiGpt6Luna({
  apiKey,
  prompt,
  lastUserPrompt = "",
  timeoutMs,
  signal,
  fetchImpl = globalThis.fetch,
  apiBaseUrl = "https://api.openai.com",
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("FetchUnavailable");
  }
  const timeoutCtrl = makeCancelController();
  const timer = setTimer(() => timeoutCtrl.abort(), Math.max(1, timeoutMs));
  const combined = combineSignals(signal, timeoutCtrl.signal);
  const base = String(apiBaseUrl).replace(/\/+$/, "");
  const url = `${base}/v1/chat/completions`;

  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: OPENAI_FALLBACK_MODEL,
        max_completion_tokens: 480,
        messages: [
          { role: "system", content: SUGGESTION_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
      }),
      signal: combined.signal,
    });

    if (!res.ok) {
      throw new Error(`OpenAI suggestion HTTP ${res.status}`);
    }

    const data = await res.json();
    const rawText =
      typeof data?.choices?.[0]?.message?.content === "string"
        ? data.choices[0].message.content.trim()
        : "";
    return parseSuggestionsJsonText(rawText, lastUserPrompt);
  } finally {
    clearTimer(timer);
    combined.cleanup();
  }
}

export function createPredictionPipeline({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  logger = null,
  remoteRunner = null,
  geminiBaseUrl = "https://generativelanguage.googleapis.com",
  openAiBaseUrl = "https://api.openai.com",
} = {}) {
  const suggestionCache = new Map();
  const inFlightRequests = new Map();

  function readCached(key) {
    const entry = suggestionCache.get(key);
    if (!entry) return null;
    if (now() > entry.expiresAt) {
      suggestionCache.delete(key);
      return null;
    }
    // Refresh key position for true LRU ordering.
    suggestionCache.delete(key);
    suggestionCache.set(key, entry);
    return entry;
  }

  function writeCached(key, suggestions, model) {
    if (!Array.isArray(suggestions) || suggestions.length === 0) return;
    if (suggestionCache.has(key)) {
      suggestionCache.delete(key);
    } else if (suggestionCache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = suggestionCache.keys().next().value;
      if (oldestKey !== undefined) suggestionCache.delete(oldestKey);
    }
    const ttlMs = model === HEURISTIC_FALLBACK_MODEL ? HEURISTIC_CACHE_TTL_MS : CACHE_TTL_MS;
    suggestionCache.set(key, {
      suggestions: [...suggestions],
      model,
      expiresAt: now() + ttlMs,
    });
  }

  function logWarn(tag, reason) {
    if (typeof logger === "function") {
      logger(tag, reason);
    }
  }

  async function generate(opts = {}) {
    const targetId = String(opts.targetId ?? opts.threadId ?? "default").trim() || "default";
    const turnKey = String(opts.turnKey ?? "").trim();
    const app = String(opts.app ?? "").trim();
    const callerSignal = opts.signal;

    let messages = Array.isArray(opts.messages) ? opts.messages : null;
    if (!messages && typeof opts.rawScreen === "string") {
      messages = extractTerminalConversation(opts.rawScreen).messages;
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return { suggestions: [], model: "none", cached: false };
    }

    const trimmedMessages = messages.slice(-8);
    const lastAssistantIdx = findLastAssistantIndex(trimmedMessages);
    if (lastAssistantIdx < 0) {
      return { suggestions: [], model: "none", cached: false };
    }

    const lastAssistantReply = String(trimmedMessages[lastAssistantIdx].content ?? "").trim();
    if (!lastAssistantReply) {
      return { suggestions: [], model: "none", cached: false };
    }

    const lastUserPrompt = findLastUserBefore(trimmedMessages, lastAssistantIdx);
    const prompt = buildSuggestionUserPrompt({
      messages: trimmedMessages.slice(0, lastAssistantIdx + 1),
      app,
    });
    if (!prompt) {
      return { suggestions: [], model: "none", cached: false };
    }

    const inputHash = sha256Hex16(`${prompt}\n---\n${lastUserPrompt}`);
    const cacheKey = `${targetId}:${turnKey || "turn"}:${inputHash}`;

    if (callerSignal?.aborted) {
      return { suggestions: [], model: "none", cached: false };
    }

    const cached = readCached(cacheKey);
    if (cached) {
      return {
        suggestions: [...cached.suggestions],
        model: cached.model,
        cached: true,
        inputHash,
        cacheKey,
      };
    }

    let entry = inFlightRequests.get(cacheKey);
    if (!entry) {
      const upstreamAbort = makeCancelController();
      const totalTimeoutMs = opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
      const deadline = now() + totalTimeoutMs;
      const remainingBudget = () => deadline - now();

      const taskEntry = {
        promise: null,
        upstreamAbort,
        waiters: 0,
        settled: false,
      };

      taskEntry.promise = (async () => {
        try {
          if (typeof remoteRunner === "function") {
            let remoteResult = null;
            try {
              remoteResult = await remoteRunner({
                prompt,
                lastUserPrompt,
                lastAssistantReply,
                totalTimeoutMs: Math.max(1, remainingBudget()),
                signal: upstreamAbort.signal,
              });
            } catch (err) {
              if (!upstreamAbort.signal.aborted) {
                logWarn("remote-runner", safeFailureReason(err));
              }
            }
            if (upstreamAbort.signal.aborted) {
              return { suggestions: [], model: "none", cached: false };
            }
            const cleanRemote = sanitizeSuggestionCandidates(
              remoteResult?.suggestions ?? [],
              lastUserPrompt,
            );
            const remoteModel =
              typeof remoteResult?.model === "string" && remoteResult.model
                ? remoteResult.model
                : HEURISTIC_FALLBACK_MODEL;
            if (cleanRemote.length > 0) {
              writeCached(cacheKey, cleanRemote, remoteModel);
              return {
                suggestions: cleanRemote,
                model: remoteModel,
                cached: false,
                inputHash,
                cacheKey,
              };
            }
          } else {
            const googleKey =
              typeof opts.googleApiKey === "string" ? opts.googleApiKey.trim() : "";
            const openAiKey =
              typeof opts.openAiApiKey === "string" ? opts.openAiApiKey.trim() : "";

            // Tier 1: Gemini Helium (Low thinking)
            if (googleKey && !upstreamAbort.signal.aborted) {
              const budget = remainingBudget();
              if (budget > 0) {
                try {
                  const suggestions = await callGeminiHelium({
                    apiKey: googleKey,
                    prompt,
                    lastUserPrompt,
                    timeoutMs: budget,
                    signal: upstreamAbort.signal,
                    fetchImpl,
                    apiBaseUrl: opts.geminiBaseUrl ?? geminiBaseUrl,
                  });
                  if (suggestions.length > 0 && !upstreamAbort.signal.aborted) {
                    writeCached(cacheKey, suggestions, GEMINI_SUGGESTION_MODEL);
                    return {
                      suggestions,
                      model: GEMINI_SUGGESTION_MODEL,
                      cached: false,
                      inputHash,
                      cacheKey,
                    };
                  }
                } catch (err) {
                  if (!upstreamAbort.signal.aborted) {
                    logWarn(GEMINI_SUGGESTION_MODEL, safeFailureReason(err));
                  }
                }
              }
            }

            if (upstreamAbort.signal.aborted) {
              return { suggestions: [], model: "none", cached: false };
            }

            // Tier 2: OpenAI gpt-6-luna (only when >= 500ms budget remains)
            if (openAiKey && !upstreamAbort.signal.aborted) {
              const budget = remainingBudget();
              if (budget >= MIN_FALLBACK_BUDGET_MS) {
                try {
                  const suggestions = await callOpenAiGpt6Luna({
                    apiKey: openAiKey,
                    prompt,
                    lastUserPrompt,
                    timeoutMs: budget,
                    signal: upstreamAbort.signal,
                    fetchImpl,
                    apiBaseUrl: opts.openAiBaseUrl ?? openAiBaseUrl,
                  });
                  if (suggestions.length > 0 && !upstreamAbort.signal.aborted) {
                    writeCached(cacheKey, suggestions, OPENAI_FALLBACK_MODEL);
                    return {
                      suggestions,
                      model: OPENAI_FALLBACK_MODEL,
                      cached: false,
                      inputHash,
                      cacheKey,
                    };
                  }
                } catch (err) {
                  if (!upstreamAbort.signal.aborted) {
                    logWarn(OPENAI_FALLBACK_MODEL, safeFailureReason(err));
                  }
                }
              }
            }
          }

          if (upstreamAbort.signal.aborted) {
            return { suggestions: [], model: "none", cached: false };
          }

          // Tier 3: Instant Korean context heuristic fallback
          const fallback = buildHeuristicSuggestions({
            lastAssistantReply,
            lastUserPrompt,
          });
          writeCached(cacheKey, fallback, HEURISTIC_FALLBACK_MODEL);
          return {
            suggestions: fallback,
            model: HEURISTIC_FALLBACK_MODEL,
            cached: false,
            inputHash,
            cacheKey,
          };
        } finally {
          taskEntry.settled = true;
          inFlightRequests.delete(cacheKey);
        }
      })();

      entry = taskEntry;
      inFlightRequests.set(cacheKey, entry);
    }

    entry.waiters += 1;
    let released = false;
    const releaseOnAbort = () => {
      if (released) return;
      released = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0 && !entry.settled) {
        entry.upstreamAbort.abort();
      }
    };

    try {
      return await raceWithCallerAbort(entry.promise, callerSignal, releaseOnAbort);
    } catch {
      return { suggestions: [], model: "none", cached: false };
    } finally {
      if (!released) {
        released = true;
        entry.waiters = Math.max(0, entry.waiters - 1);
      }
    }
  }

  return {
    generate,
    clearCache() {
      suggestionCache.clear();
      inFlightRequests.clear();
    },
    cacheSize() {
      return suggestionCache.size;
    },
    inFlightSize() {
      return inFlightRequests.size;
    },
  };
}

const defaultPipeline = createPredictionPipeline({
  logger(tier, reason) {
    console.warn(`[Ultra Predictions] ${tier} failed (${reason})`);
  },
});

export function generatePromptSuggestions(opts) {
  return defaultPipeline.generate(opts);
}

export function clearPromptSuggestionsCacheForTest() {
  defaultPipeline.clearCache();
}
