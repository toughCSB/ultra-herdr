// Native GPUI Composer Predictions controller, non-submitting draft insertion,
// and slim themed suggestion bar for Ultra-herdr.
//
// Safety invariants:
// 1. NEVER invoke `hc send` or append `\r` / `\n` (never auto-submit Enter).
// 2. Zero impact on terminal responsiveness; never emit error toasts (`notify`).
// 3. Auto-hide and pause timers/requests when `window()?.visible === false`,
//    when predictions are OFF, when focused pane is not a coding agent, or when
//    the focused coding agent is `working` / `blocked`.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import * as herdr from "herdr";
import { ATTENTION_KEY, attentionAgents, taskProof } from "./attention-state.mjs";
import { find } from "./brand.js";
import { currentTheme, sidebarColors } from "./nova.js";
import {
  DEFAULT_TOTAL_TIMEOUT_MS,
  PREDICTIONS_SHARED_KEY,
  createPredictionPipeline,
  makeCancelController,
  resolveCodingAgentState,
  rowsToScreenText,
} from "./predictions-core.mjs";

const BAR_HEIGHT_PX = 30;
const LOCAL_STORAGE_KEY = "ultra.predictions.enabled";
const SETTLE_DELAY_MS = 90;
const RETRY_DELAY_MS = 450;
const MAX_EMPTY_RETRIES = 2;
const CLIPBOARD_RESTORE_DELAY_MS = 150;
const MAX_TERMINAL_READ_ROWS = 220;
const TERMINAL_ROWS_CHUNK = 110;
const MAX_DISMISSED_KEYS = 96;
const MAX_TURN_UI_CACHE = 48;

// Only the clickable suggestion chips use bright sky-blue + pure black text;
// the outer bar container and status toggle follow the active Ultra theme.
export const SKY_CHIP_PALETTE = Object.freeze({
  chipBg: "#7dd3fc",
  chipHoverBg: "#bae6fd",
  chipBorder: "#38bdf8",
  chipHoverBorder: "#e0f2fe",
  ink: "#000000",
  badgeBg: "#091521",
  badgeText: "#8be0ff",
});

let lastCommandToggleAt = 0;

function readLocalEnabledFallback() {
  try {
    if (typeof localStorage !== "undefined" && localStorage?.getItem) {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (saved === "false") return false;
      if (saved === "true") return true;
    }
  } catch {}
  return true;
}

function writeLocalEnabledFallback(enabled) {
  try {
    if (typeof localStorage !== "undefined" && localStorage?.setItem) {
      localStorage.setItem(LOCAL_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch {}
}

export function predictionsEnabled(readShared = herdr.shared) {
  const state = readShared?.(PREDICTIONS_SHARED_KEY);
  if (state && typeof state === "object" && typeof state.enabled === "boolean") {
    return state.enabled;
  }
  if (typeof state === "boolean") return state;
  return readLocalEnabledFallback();
}

export function setPredictionsEnabled(
  enabled,
  { readShared = herdr.shared, writeShared = herdr.setShared } = {},
) {
  const nextBool = Boolean(enabled);
  writeLocalEnabledFallback(nextBool);
  const current = readShared?.(PREDICTIONS_SHARED_KEY);
  const base = current && typeof current === "object" && !Array.isArray(current) ? current : {};
  if (base.enabled !== nextBool) {
    writeShared?.(PREDICTIONS_SHARED_KEY, { ...base, enabled: nextBool });
  }
  return nextBool;
}

export function togglePredictionsEnabled(io = {}) {
  const next = !predictionsEnabled(io.readShared ?? herdr.shared);
  return setPredictionsEnabled(next, io);
}

export function togglePredictionsFromCommand(io = {}) {
  const nowMs = Date.now();
  if (nowMs - lastCommandToggleAt < 80) {
    return predictionsEnabled(io.readShared ?? herdr.shared);
  }
  lastCommandToggleAt = nowMs;
  return togglePredictionsEnabled(io);
}

export function shortcutLabelForIndex(index, { mac = false, compact = false } = {}) {
  const n = index + 1;
  if (compact) return mac ? `⌃⇧${n}` : `^⇧${n}`;
  return mac ? `⌃⇧${n}` : `Ctrl+Shift+${n}`;
}

export function sanitizePasteDraft(suggestion) {
  return String(suggestion ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readClipboardIfPermitted(cx) {
  if (typeof cx?.read_from_clipboard !== "function") {
    return { readable: false, text: undefined };
  }
  try {
    const value = cx.read_from_clipboard();
    return {
      readable: typeof value === "string",
      text: typeof value === "string" ? value : undefined,
    };
  } catch {
    return { readable: false, text: undefined };
  }
}

function isThenable(value) {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof value.then === "function"
  );
}

function finishPasteRestore(state, token, cleanText, cx, restoreDelayMs) {
  const restore = (activeCx) => {
    if (state.token !== token) return;
    try {
      if (state.hadText && typeof state.saved === "string") {
        const current = readClipboardIfPermitted(activeCx);
        if (!current.readable || current.text === cleanText) {
          activeCx.write_to_clipboard(state.saved);
        }
      }
    } catch {}
    state.pending = false;
    state.saved = undefined;
    state.hadText = false;
  };

  if (
    state.hadText &&
    restoreDelayMs > 0 &&
    typeof cx.sleep === "function" &&
    typeof cx.spawn === "function"
  ) {
    cx.spawn(async (restoreCx) => {
      try {
        await (restoreCx ?? cx).sleep(restoreDelayMs);
      } catch {}
      restore(restoreCx ?? cx);
    });
  } else {
    restore(cx);
  }

  return true;
}

function rollbackPasteFailure(state, token, cx) {
  if (state.token === token) {
    if (state.hadText && typeof state.saved === "string") {
      try {
        cx.write_to_clipboard(state.saved);
      } catch {}
    }
    state.pending = false;
    state.saved = undefined;
    state.hadText = false;
  }
  return false;
}

export function pasteSuggestionWithoutSubmit(
  suggestion,
  target,
  cx,
  {
    runCommand = herdr.run,
    getTerminals = null,
    clipboardState = null,
    restoreDelayMs = CLIPBOARD_RESTORE_DELAY_MS,
  } = {},
) {
  const cleanText = sanitizePasteDraft(suggestion);
  const address = target?.address ?? null;
  const paneId = target?.pane ?? null;
  if (!cleanText || !address || !cx || typeof cx.write_to_clipboard !== "function") {
    return false;
  }

  const liveTerminals = typeof getTerminals === "function" ? getTerminals() : null;
  if (
    Array.isArray(liveTerminals) &&
    liveTerminals.length > 0 &&
    !liveTerminals.some(
      (t) => t?.address === address && t?.state !== "exited" && t?.state !== "dead",
    )
  ) {
    return false;
  }

  const state = clipboardState ?? { pending: false, saved: undefined, hadText: false, token: 0 };
  if (!state.pending) {
    const snap = readClipboardIfPermitted(cx);
    state.saved = snap.text;
    state.hadText = snap.readable;
  }
  state.pending = true;
  const token = ++state.token;

  try {
    cx.write_to_clipboard(cleanText);
    const focusArg = paneId ? { pane: paneId } : { terminal: address };
    const focusRes = runCommand("pane.focus", focusArg);
    if (isThenable(focusRes)) {
      return focusRes
        .then(() => runCommand("terminal.paste"))
        .then(
          () => finishPasteRestore(state, token, cleanText, cx, restoreDelayMs),
          () => rollbackPasteFailure(state, token, cx),
        );
    }
    const pasteRes = runCommand("terminal.paste");
    if (isThenable(pasteRes)) {
      return pasteRes.then(
        () => finishPasteRestore(state, token, cleanText, cx, restoreDelayMs),
        () => rollbackPasteFailure(state, token, cx),
      );
    }
  } catch {
    return rollbackPasteFailure(state, token, cx);
  }

  return finishPasteRestore(state, token, cleanText, cx, restoreDelayMs);
}

export async function readRecentTerminalScreen(
  address,
  {
    readRows = herdr.terminalRows,
    runHc = herdr.hc,
    maxRows = MAX_TERMINAL_READ_ROWS,
  } = {},
) {
  if (!address) return "";

  if (typeof readRows === "function") {
    try {
      const probe = readRows(address, 0, 1);
      const total = probe?.total;
      if (Number.isInteger(total) && total > 0) {
        const start = Math.max(0, total - maxRows);
        const collected = [];
        let cursor = start;
        let consistent = true;
        while (cursor < total) {
          const count = Math.min(TERMINAL_ROWS_CHUNK, total - cursor);
          const slice = readRows(address, cursor, count);
          if (!slice || !Array.isArray(slice.rows)) {
            consistent = false;
            break;
          }
          collected.push(...slice.rows);
          cursor += count;
        }
        if (consistent && collected.length > 0) {
          const text = rowsToScreenText(collected);
          if (text.trim()) return text;
        }
      }
    } catch {
      // Fall back to `hc read` when view detaches mid-read.
    }
  }

  if (typeof runHc === "function") {
    try {
      const res = await runHc(["read", address, "--lines", "140"]);
      if (res?.code === 0 && typeof res.stdout === "string" && res.stdout.trim()) {
        return res.stdout;
      }
    } catch {}
  }

  return "";
}

export const NODE_BINARY_CANDIDATES = Object.freeze([
  "/opt/homebrew/bin/node",
  "/usr/local/bin/node",
  "C:/Program Files/nodejs/node.exe",
  "node",
]);

export function orderedNodeCandidates(platform = "", baseHome = "") {
  const isWindows =
    platform === "windows" ||
    platform === "win32" ||
    /^[A-Za-z]:[\\/]/.test(String(baseHome ?? ""));
  if (isWindows) {
    return [
      "C:/Program Files/nodejs/node.exe",
      "node",
      "/opt/homebrew/bin/node",
      "/usr/local/bin/node",
    ];
  }
  return [...NODE_BINARY_CANDIDATES];
}

function isExecTimeoutError(err, elapsedMs, timeoutMs) {
  const msg = String(err?.message ?? err ?? "");
  if (/timed?\s*out/i.test(msg)) return true;
  if (Number.isFinite(elapsedMs) && Number.isFinite(timeoutMs) && elapsedMs >= timeoutMs - 80) {
    return true;
  }
  return false;
}

// Zero-disk-write Node runner: never creates or deletes files inside `appHome()`,
// avoiding any file-watcher hot-reload flicker in Herdr. Resolves and caches an
// executable `node` path across macOS LaunchServices GUI (`/opt/homebrew/bin/node`,
// `/usr/local/bin/node`) and Windows (`C:/Program Files/nodejs/node.exe`, `node`).
export function createNodeEngineRunner({
  execImpl = herdr.exec,
  getAppHome = herdr.appHome,
  getWindow = herdr.window,
  now = () => Date.now(),
} = {}) {
  let cachedNodeBinary = null;

  async function runNodeEngine({
    prompt,
    lastUserPrompt,
    lastAssistantReply,
    totalTimeoutMs,
    signal,
  }) {
    if (signal?.aborted) {
      return { suggestions: [], model: "none" };
    }
    const baseHome = getAppHome?.();
    if (!baseHome || typeof execImpl !== "function") {
      return { suggestions: [], model: "none" };
    }

    const payloadJson = JSON.stringify({
      prompt,
      lastUserPrompt,
      lastAssistantReply,
      totalTimeoutMs: Math.min(DEFAULT_TOTAL_TIMEOUT_MS, Math.max(250, totalTimeoutMs)),
    });
    const timeout = Math.min(DEFAULT_TOTAL_TIMEOUT_MS + 700, Math.max(800, totalTimeoutMs + 600));
    const engineScript = `${baseHome}/mods/ultra-chrome/predictions-engine.mjs`;
    const args = [engineScript, "--inline", payloadJson];

    const platform = getWindow?.()?.platform ?? "";
    const ordered = orderedNodeCandidates(platform, baseHome);
    const candidates = cachedNodeBinary
      ? [cachedNodeBinary, ...ordered.filter((item) => item !== cachedNodeBinary)]
      : ordered;

    let res = null;
    for (const candidate of candidates) {
      if (signal?.aborted) {
        return { suggestions: [], model: "none" };
      }
      const startedAt = now();
      try {
        const attempt = await execImpl(candidate, args, { timeout });
        if (attempt && (attempt.code === 127 || attempt.code === 9009)) {
          if (cachedNodeBinary === candidate) cachedNodeBinary = null;
          continue;
        }
        cachedNodeBinary = candidate;
        res = attempt;
        break;
      } catch (err) {
        if (signal?.aborted) {
          return { suggestions: [], model: "none" };
        }
        if (isExecTimeoutError(err, now() - startedAt, timeout)) {
          cachedNodeBinary = candidate;
          return { suggestions: [], model: "none" };
        }
        if (cachedNodeBinary === candidate) cachedNodeBinary = null;
      }
    }

    if (!res || signal?.aborted || res.code !== 0 || typeof res.stdout !== "string") {
      return { suggestions: [], model: "none" };
    }

    try {
      const parsed = JSON.parse(res.stdout);
      if (parsed?.aborted) {
        return { suggestions: [], model: "none" };
      }
      return {
        suggestions: Array.isArray(parsed?.suggestions) ? parsed.suggestions : [],
        model: typeof parsed?.model === "string" ? parsed.model : "none",
      };
    } catch {
      return { suggestions: [], model: "none" };
    }
  }

  runNodeEngine.getCachedNodeBinary = () => cachedNodeBinary;
  runNodeEngine.resetCachedNodeBinary = () => {
    cachedNodeBinary = null;
  };
  return runNodeEngine;
}

export class PredictionBarController {
  constructor(deps = {}) {
    this.barId = deps.barId ?? "predictions-bar";
    this.api = deps.herdr ?? herdr;
    this.now = deps.now ?? (() => Date.now());
    this.settleDelayMs = deps.settleDelayMs ?? SETTLE_DELAY_MS;
    this.retryDelayMs = deps.retryDelayMs ?? RETRY_DELAY_MS;
    this.restoreDelayMs = deps.restoreDelayMs ?? CLIPBOARD_RESTORE_DELAY_MS;

    const remoteRunner =
      deps.remoteRunner !== undefined
        ? deps.remoteRunner
        : createNodeEngineRunner({
            execImpl: this.api.exec,
            getAppHome: this.api.appHome,
            getWindow: this.api.window,
            now: this.now,
          });

    this.pipeline =
      deps.pipeline ??
      createPredictionPipeline({
        now: this.now,
        remoteRunner,
      });

    this.statusByAddress = new Map();
    this.epochByAddress = new Map();
    this.dismissedTurnKeys = new Set();
    this.turnUiCache = new Map();

    this.activeAddress = null;
    this.activePane = null;
    this.activeApp = "";
    this.activeTurnKey = "";
    this.requestKey = "";
    this.activeAbort = null;
    this.retryTask = null;
    this.retryCount = 0;

    this.suggestions = [];
    this.model = "none";
    this.lastRequestedPx = null;
    this.clipboardState = { pending: false, saved: undefined, hadText: false, token: 0 };
  }

  rememberTurnUi(turnKey, suggestions, model) {
    if (!turnKey || !Array.isArray(suggestions) || suggestions.length === 0) return;
    if (this.turnUiCache.has(turnKey)) this.turnUiCache.delete(turnKey);
    else if (this.turnUiCache.size >= MAX_TURN_UI_CACHE) {
      const oldest = this.turnUiCache.keys().next().value;
      if (oldest !== undefined) this.turnUiCache.delete(oldest);
    }
    this.turnUiCache.set(turnKey, { suggestions: [...suggestions], model });
  }

  cancelRetryTask() {
    if (this.retryTask) {
      try {
        this.retryTask.cancel?.();
      } catch {}
      this.retryTask = null;
    }
  }

  cancelInFlight() {
    this.cancelRetryTask();
    if (this.activeAbort) {
      const ctrl = this.activeAbort;
      this.activeAbort = null;
      try {
        ctrl.abort();
      } catch {}
    }
    this.requestKey = "";
  }

  clearVisibleSuggestions() {
    this.suggestions = [];
    this.model = "none";
  }

  rememberDismissed(turnKey) {
    if (!turnKey) return;
    if (this.dismissedTurnKeys.size >= MAX_DISMISSED_KEYS) {
      const oldest = this.dismissedTurnKeys.values().next().value;
      if (oldest !== undefined) this.dismissedTurnKeys.delete(oldest);
    }
    this.dismissedTurnKeys.add(turnKey);
  }

  dismissCurrentTurn(cx) {
    if (this.activeTurnKey) {
      this.rememberDismissed(this.activeTurnKey);
    }
    this.cancelInFlight();
    this.clearVisibleSuggestions();
    cx?.notify?.();
  }

  turnOff(cx) {
    setPredictionsEnabled(false, {
      readShared: this.api.shared,
      writeShared: this.api.setShared,
    });
    this.cancelInFlight();
    this.clearVisibleSuggestions();
    this.syncBarHeight(0, cx);
    cx?.notify?.();
  }

  // Only resizes the layout slot when toggling predictions ON <-> OFF, and always
  // asynchronously via `cx.spawn` so GPUI never interrupts active sibling renders
  // or sends per-turn SIGWINCH resizes to running terminals.
  syncBarHeight(desiredPx, cx) {
    if (this.api.checking?.() || !this.barId) return;
    const root = this.api.layout?.();
    const block = find(root, this.barId);
    if (!block) return;
    const currentPx = block?.size?.px ?? 0;
    if (currentPx === desiredPx) {
      this.lastRequestedPx = desiredPx;
      return;
    }
    if (this.lastRequestedPx === desiredPx) return;
    this.lastRequestedPx = desiredPx;
    const applyResize = async () => {
      try {
        await this.api.run?.("layout.resize", { id: this.barId, px: desiredPx });
      } catch {}
    };
    if (typeof cx?.spawn === "function") {
      cx.spawn(applyResize);
    } else {
      void applyResize();
    }
  }

  inspectFocusedTarget() {
    const focus = this.api.focused?.() ?? null;
    const allPanes = this.api.panes?.() ?? [];
    const allAgents = this.api.agents?.() ?? [];
    const allTerminals = this.api.terminals?.() ?? [];
    const attention = this.api.shared?.(ATTENTION_KEY) ?? null;
    const archive = this.api.shared?.("ultra.archive.v1") ?? null;
    const sidebar = this.api.shared?.("ultra.agentdeck.sidebar.v1") ?? null;

    const projected = attentionAgents(allAgents, allTerminals, attention, archive, focus);
    const address = focus?.shown ?? focus?.terminal ?? null;

    // Observe working states across all live coding agent terminals so transitions
    // from `working` -> `done`/`idle` are tracked accurately even across brief focus hops.
    const terminalByAddr = new Map(allTerminals.map((t) => [t.address, t]));
    const agentByAddr = new Map(allAgents.map((a) => [a.address, a]));
    const projectedByAddr = new Map(projected.map((a) => [a.address, a]));
    const paneByAddr = new Map();
    for (const p of allPanes) {
      if (p.terminal && (!paneByAddr.has(p.terminal) || p.focused)) {
        paneByAddr.set(p.terminal, p);
      }
    }

    const candidates = new Set([
      ...agentByAddr.keys(),
      ...paneByAddr.keys(),
      ...(address ? [address] : []),
    ]);

    let focusedResolved = null;
    for (const addr of candidates) {
      const terminal = terminalByAddr.get(addr) ?? null;
      const pane =
        addr === address && focus?.pane
          ? allPanes.find((p) => p.pane === focus.pane) ?? paneByAddr.get(addr) ?? null
          : paneByAddr.get(addr) ?? null;
      const agent = agentByAddr.get(addr) ?? null;
      const attentionAgent = projectedByAddr.get(addr) ?? null;
      const proof = terminal ? taskProof(terminal) : null;
      const resolved = resolveCodingAgentState({
        agent,
        attentionAgent,
        pane,
        terminal,
        taskProof: proof,
        sidebarState: sidebar,
      });

      const prevStatus = this.statusByAddress.get(addr);
      if (resolved.isAgent) {
        if (
          prevStatus === "working" &&
          (resolved.status === "done" || resolved.status === "idle")
        ) {
          this.epochByAddress.set(addr, (this.epochByAddress.get(addr) ?? 0) + 1);
        }
        this.statusByAddress.set(addr, resolved.status);
      } else {
        this.statusByAddress.delete(addr);
      }

      if (addr === address) {
        const epoch = this.epochByAddress.get(addr) ?? 0;
        const transitionedFromWorking =
          prevStatus === "working" && (resolved.status === "done" || resolved.status === "idle");
        focusedResolved = {
          ...resolved,
          turnKey: resolved.turnKey ? `${resolved.turnKey}:e${epoch}` : "",
          transitionedFromWorking,
        };
      }
    }

    if (!address || !focusedResolved) {
      return {
        eligible: false,
        isAgent: false,
        address: null,
        pane: focus?.pane ?? null,
        app: "",
        status: "none",
        turnKey: "",
        transitionedFromWorking: false,
      };
    }

    return focusedResolved;
  }

  schedulePrediction(target, cx, { delayMs = 0, isRetry = false } = {}) {
    const reqKey = `${target.address}::${target.turnKey}`;
    if (!isRetry && this.requestKey === reqKey && this.activeAbort) {
      return;
    }

    this.cancelInFlight();
    if (!isRetry) this.retryCount = 0;

    const abortCtrl = makeCancelController();
    this.activeAbort = abortCtrl;
    this.requestKey = reqKey;

    cx.spawn(async (asyncCx) => {
      try {
        if (delayMs > 0 && typeof asyncCx.sleep === "function") {
          await asyncCx.sleep(delayMs);
        }
        if (
          abortCtrl.signal.aborted ||
          this.activeAbort !== abortCtrl ||
          this.api.window?.()?.visible === false ||
          !predictionsEnabled(this.api.shared)
        ) {
          return;
        }

        const rawScreen = await readRecentTerminalScreen(target.address, {
          readRows: this.api.terminalRows,
          runHc: this.api.hc,
        });

        if (
          abortCtrl.signal.aborted ||
          this.activeAbort !== abortCtrl ||
          this.api.window?.()?.visible === false ||
          !predictionsEnabled(this.api.shared)
        ) {
          return;
        }

        if (!rawScreen.trim()) {
          this.queueRetryIfEligible(target, abortCtrl, asyncCx);
          return;
        }

        const result = await this.pipeline.generate({
          targetId: target.address,
          turnKey: target.turnKey,
          app: target.app,
          rawScreen,
          signal: abortCtrl.signal,
        });

        if (
          abortCtrl.signal.aborted ||
          this.activeAbort !== abortCtrl ||
          this.activeAddress !== target.address ||
          this.activeTurnKey !== target.turnKey ||
          this.dismissedTurnKeys.has(target.turnKey) ||
          this.api.window?.()?.visible === false ||
          !predictionsEnabled(this.api.shared)
        ) {
          return;
        }

        this.activeAbort = null;
        this.requestKey = "";

        if (Array.isArray(result?.suggestions) && result.suggestions.length > 0) {
          this.retryCount = 0;
          this.suggestions = result.suggestions;
          this.model = result.model ?? "none";
          this.rememberTurnUi(target.turnKey, result.suggestions, this.model);
          asyncCx.notify();
        } else {
          this.queueRetryIfEligible(target, null, asyncCx);
        }
      } catch {
        if (this.activeAbort === abortCtrl) {
          this.activeAbort = null;
          this.requestKey = "";
        }
      }
    });
  }

  queueRetryIfEligible(target, expectedCtrl, asyncCx) {
    if (expectedCtrl && this.activeAbort !== expectedCtrl) return;
    if (this.activeAbort === expectedCtrl) {
      this.activeAbort = null;
      this.requestKey = "";
    }
    if (
      this.retryCount >= MAX_EMPTY_RETRIES ||
      this.api.window?.()?.visible === false ||
      !predictionsEnabled(this.api.shared) ||
      this.dismissedTurnKeys.has(target.turnKey)
    ) {
      return;
    }
    this.retryCount += 1;
    this.cancelRetryTask();
    if (typeof asyncCx.timer?.after === "function") {
      this.retryTask = asyncCx.timer.after(this.retryDelayMs, (timerCx) => {
        this.retryTask = null;
        if (
          this.api.window?.()?.visible === false ||
          !predictionsEnabled(this.api.shared) ||
          this.activeAddress !== target.address ||
          this.activeTurnKey !== target.turnKey ||
          this.dismissedTurnKeys.has(target.turnKey)
        ) {
          return;
        }
        this.schedulePrediction(target, timerCx, { delayMs: 0, isRetry: true });
      });
    }
  }

  acceptByIndex(index, cx) {
    if (!Number.isInteger(index) || index < 0 || index >= this.suggestions.length) {
      return false;
    }
    return this.acceptChip(this.suggestions[index], cx);
  }

  acceptChip(suggestion, cx) {
    if (!this.activeAddress || !this.activeTurnKey) return false;
    const target = { address: this.activeAddress, pane: this.activePane };
    const turnKey = this.activeTurnKey;
    const finalize = (ok) => {
      if (ok) {
        this.rememberDismissed(turnKey);
        this.cancelInFlight();
        this.clearVisibleSuggestions();
        cx?.notify?.();
      }
      return ok;
    };
    const result = pasteSuggestionWithoutSubmit(suggestion, target, cx, {
      runCommand: this.api.run,
      getTerminals: this.api.terminals,
      clipboardState: this.clipboardState,
      restoreDelayMs: this.restoreDelayMs,
    });
    return isThenable(result) ? result.then(finalize) : finalize(result);
  }

  reconcile(cx) {
    if (this.api.checking?.()) {
      return false;
    }

    const enabled = predictionsEnabled(this.api.shared);
    this.syncBarHeight(enabled ? BAR_HEIGHT_PX : 0, cx);
    if (!enabled) {
      this.cancelInFlight();
      this.clearVisibleSuggestions();
      return false;
    }

    const windowVisible = this.api.window?.()?.visible !== false;
    if (!windowVisible) {
      this.cancelInFlight();
      return false;
    }

    const target = this.inspectFocusedTarget();

    if (!target.isAgent || !target.eligible) {
      this.cancelInFlight();
      this.clearVisibleSuggestions();
      this.activeAddress = target.address;
      this.activePane = target.pane;
      this.activeApp = target.app;
      this.activeTurnKey = target.turnKey;
      return false;
    }

    const focusOrTurnChanged =
      target.address !== this.activeAddress || target.turnKey !== this.activeTurnKey;

    if (focusOrTurnChanged) {
      this.cancelInFlight();
      this.activeAddress = target.address;
      this.activePane = target.pane;
      this.activeApp = target.app;
      this.activeTurnKey = target.turnKey;
      const warm = !this.dismissedTurnKeys.has(target.turnKey)
        ? this.turnUiCache.get(target.turnKey)
        : null;
      if (warm) {
        this.suggestions = [...warm.suggestions];
        this.model = warm.model;
      } else {
        this.clearVisibleSuggestions();
      }
    } else {
      this.activePane = target.pane;
      this.activeApp = target.app;
    }

    if (this.dismissedTurnKeys.has(target.turnKey)) {
      this.cancelInFlight();
      this.clearVisibleSuggestions();
      return false;
    }

    if (
      this.suggestions.length === 0 &&
      !this.activeAbort &&
      !this.retryTask &&
      (focusOrTurnChanged || this.retryCount === 0)
    ) {
      const delayMs = target.transitionedFromWorking ? this.settleDelayMs : 0;
      this.schedulePrediction(target, cx, { delayMs, isRetry: false });
    }

    return this.suggestions.length > 0;
  }

  render(cx) {
    const show = this.reconcile(cx);
    const root = this.api.layout?.();
    const rawTheme = this.api.theme?.() ?? {};
    const t = sidebarColors(rawTheme, root);
    const ray = currentTheme(root) === "ultra-ray";

    if (!show || this.suggestions.length === 0) {
      return div().id("ultra-predictions-hidden").size_full().bg(t.chrome);
    }

    const mac = this.api.window?.()?.platform === "macos";
    const dismissHint = mac ? "⌃⇧0" : "Ctrl+Shift+0";
    const accentColor = ray ? "#ffc791" : t.accent;
    const chip = SKY_CHIP_PALETTE;

    return h_flex()
      .id("ultra-predictions-bar")
      .size_full()
      .min_w(0)
      .overflow_hidden()
      .px(12)
      .gap(7)
      .items_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .child(
        h_flex()
          .flex_none()
          .gap(5)
          .items_center()
          .pr(2)
          .text_color(t.muted)
          .child(svg("mods/ultra-chrome/ui-sparkles.svg").size(13).flex_none().text_color(accentColor))
          .child(div().text_size(11.5).font_semibold().text_color(t.muted).child("예측 제안")),
      )
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(6)
          .items_center()
          .overflow_hidden()
          .children(
            this.suggestions.map((item, idx) => {
              const badge = shortcutLabelForIndex(idx, { mac, compact: true });
              const fullShortcut = shortcutLabelForIndex(idx, { mac, compact: false });
              return h_flex()
                .id(`ultra-pred-chip-${idx}`)
                .h(23)
                .px(8)
                .gap(6)
                .min_w(0)
                .max_w(430)
                .items_center()
                .rounded(7)
                .bg(chip.chipBg)
                .border_1()
                .border_color(chip.chipBorder)
                .text_size(12)
                .text_color(chip.ink)
                .cursor_pointer()
                .hover((s) => s.bg(chip.chipHoverBg).border_color(chip.chipHoverBorder))
                .tooltip(`${item} · 클릭 또는 ${fullShortcut} 입력창 채움 (자동 전송 안 함)`)
                .accessibility_label(`예측 제안 ${idx + 1} (${fullShortcut}): ${item}`)
                .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                .on_click((_e, evCx) => {
                  void this.acceptChip(item, evCx);
                })
                .child(
                  h_flex()
                    .id(`ultra-pred-key-${idx}`)
                    .h(17)
                    .px(5)
                    .flex_none()
                    .items_center()
                    .justify_center()
                    .rounded(4)
                    .bg(chip.badgeBg)
                    .text_size(10.2)
                    .font_bold()
                    .text_color(chip.badgeText)
                    .child(badge),
                )
                .child(div().min_w(0).truncate().font_semibold().text_color(chip.ink).child(item));
            }),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .child(
            h_flex()
              .id("ultra-pred-bar-off")
              .h(22)
              .px(6)
              .items_center()
              .justify_center()
              .rounded(5)
              .text_size(11)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("프롬프트 예측 제안 끄기 (하단 예측 버튼에서 다시 켤 수 있음)")
              .accessibility_label("프롬프트 예측 제안 끄기")
              .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
              .on_click((_e, evCx) => this.turnOff(evCx))
              .child("OFF"),
          )
          .child(
            div()
              .id("ultra-pred-dismiss")
              .size(22)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(5)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(`이번 턴 제안 닫기 (${dismissHint})`)
              .accessibility_label("이번 턴 제안 닫기")
              .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
              .on_click((_e, evCx) => this.dismissCurrentTurn(evCx))
              .child(svg("mods/ultra-chrome/x.svg").size(12)),
          ),
      );
  }

  close() {
    this.cancelInFlight();
  }
}

export function renderPredictionsStatusToggle(cx, api = herdr) {
  const root = api.layout?.();
  const rawTheme = api.theme?.() ?? {};
  const t = sidebarColors(rawTheme, root);
  const ray = currentTheme(root) === "ultra-ray";
  const enabled = predictionsEnabled(api.shared);
  const mac = api.window?.()?.platform === "macos";
  const keyHint = mac ? "⌃⇧1~3 수락 · ⌃⇧0 닫기" : "Ctrl+Shift+1~3 수락 · Ctrl+Shift+0 닫기";
  const accentColor = ray ? "#ffc791" : t.accent;

  return h_flex()
    .id("ultra-pred-status-toggle")
    .size_full()
    .px(4)
    .items_center()
    .justify_center()
    .bg(t.chrome)
    .child(
      h_flex()
        .id("ultra-pred-toggle-pill")
        .h(20)
        .px(7)
        .gap(4)
        .items_center()
        .justify_center()
        .rounded(5)
        .text_size(11.2)
        .text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (el) => el.bg(t.surface))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(
          enabled
            ? `프롬프트 예측 제안 켜짐 (${keyHint}) · 클릭하여 끄기`
            : "프롬프트 예측 제안 꺼짐 · 클릭하여 켜기",
        )
        .accessibility_label(enabled ? "프롬프트 예측 제안 끄기" : "프롬프트 예측 제안 켜기")
        .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
        .on_click((_e, evCx) => {
          togglePredictionsEnabled({
            readShared: api.shared,
            writeShared: api.setShared,
          });
          evCx.notify();
        })
        .child(
          svg("mods/ultra-chrome/ui-sparkles.svg")
            .size(11)
            .flex_none()
            .text_color(enabled ? accentColor : t.dim),
        )
        .child(enabled ? "예측 ON" : "예측 OFF"),
    );
}
