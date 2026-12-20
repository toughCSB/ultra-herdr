// Standalone Node runner for the 3-tier Composer Predictions LLM pipeline.
// Reads a transient request file written by `predictions.js`, immediately wipes
// the file body so no prompt text remains on disk, and watches file existence
// as a live cancellation lease so pane/working/dismiss/OFF aborts immediately.

import { existsSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_TOTAL_TIMEOUT_MS,
  GEMINI_SUGGESTION_MODEL,
  HEURISTIC_FALLBACK_MODEL,
  MIN_FALLBACK_BUDGET_MS,
  OPENAI_FALLBACK_MODEL,
  buildHeuristicSuggestions,
  callGeminiHelium,
  callOpenAiGpt6Luna,
  safeFailureReason,
} from "./predictions-core.mjs";
import { resolvePredictionApiKeys } from "./predictions-keys.mjs";

export async function runThreeTierPrediction(payload, deps = {}) {
  const prompt = typeof payload?.prompt === "string" ? payload.prompt.trim() : "";
  const lastUserPrompt =
    typeof payload?.lastUserPrompt === "string" ? payload.lastUserPrompt.trim() : "";
  const lastAssistantReply =
    typeof payload?.lastAssistantReply === "string" ? payload.lastAssistantReply.trim() : "";
  if (!prompt || !lastAssistantReply) {
    return { suggestions: [], model: "none" };
  }

  const now = deps.now ?? (() => Date.now());
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const signal = deps.signal;
  const logger = deps.logger ?? null;
  const totalTimeoutMs = Math.min(
    DEFAULT_TOTAL_TIMEOUT_MS,
    Math.max(1, Number(payload?.totalTimeoutMs) || DEFAULT_TOTAL_TIMEOUT_MS),
  );
  const deadline = now() + totalTimeoutMs;
  const remainingBudget = () => deadline - now();

  if (signal?.aborted) {
    return { suggestions: [], model: "none", aborted: true };
  }

  const hasInjectedKeys = Boolean(deps.keys);
  const keyOptions = deps.keyOptions ?? {};
  const googleResolved = hasInjectedKeys
    ? {
        googleApiKey: typeof deps.keys?.googleApiKey === "string" ? deps.keys.googleApiKey.trim() : "",
        googleSource: "injected",
      }
    : resolvePredictionApiKeys({ ...keyOptions, includeOpenAi: false });
  const googleCandidates = [];
  if (typeof googleResolved.googleApiKey === "string" && googleResolved.googleApiKey.trim()) {
    googleCandidates.push({
      key: googleResolved.googleApiKey.trim(),
      source: googleResolved.googleSource ?? "unknown",
    });
  }

  // Tier 1: Gemini Helium (Low thinking), with lazy OS credential-store fallback if an env/profile key is rejected (400/401/403).
  for (let idx = 0; idx < googleCandidates.length; idx++) {
    if (signal?.aborted) {
      return { suggestions: [], model: "none", aborted: true };
    }
    const candidate = googleCandidates[idx];
    const budget = remainingBudget();
    if (budget <= 0) break;
    try {
      const suggestions = await callGeminiHelium({
        apiKey: candidate.key,
        prompt,
        lastUserPrompt,
        timeoutMs: budget,
        signal,
        fetchImpl,
        apiBaseUrl: deps.geminiBaseUrl,
      });
      if (signal?.aborted) {
        return { suggestions: [], model: "none", aborted: true };
      }
      if (suggestions.length > 0) {
        return { suggestions, model: GEMINI_SUGGESTION_MODEL };
      }
    } catch (err) {
      if (signal?.aborted) {
        return { suggestions: [], model: "none", aborted: true };
      }
      const reason = safeFailureReason(err);
      if (typeof logger === "function") {
        logger(GEMINI_SUGGESTION_MODEL, reason);
      }
      const isKeyAuthFailure =
        reason === "http_status_400" ||
        reason === "http_status_401" ||
        reason === "http_status_403";
      if (
        isKeyAuthFailure &&
        !hasInjectedKeys &&
        idx === 0 &&
        candidate.source !== "keychain" &&
        candidate.source !== "win32cred" &&
        remainingBudget() >= MIN_FALLBACK_BUDGET_MS
      ) {
        const storeOnly = resolvePredictionApiKeys({
          ...keyOptions,
          env: {
            ULTRA_PREDICTIONS_DISABLE_KEYCHAIN:
              (keyOptions.env ?? process.env)?.ULTRA_PREDICTIONS_DISABLE_KEYCHAIN ?? "",
          },
          envFiles: [],
          includeOpenAi: false,
        });
        const fallbackGoogleKey =
          typeof storeOnly.googleApiKey === "string" ? storeOnly.googleApiKey.trim() : "";
        if (fallbackGoogleKey && fallbackGoogleKey !== candidate.key) {
          googleCandidates.push({
            key: fallbackGoogleKey,
            source: storeOnly.googleSource ?? "store",
          });
        }
      }
    }
  }

  if (signal?.aborted) {
    return { suggestions: [], model: "none", aborted: true };
  }

  // Tier 2: OpenAI gpt-6-luna (resolved lazily only when Tier 1 did not return suggestions and >= 500ms budget remains)
  if (remainingBudget() >= MIN_FALLBACK_BUDGET_MS) {
    const openAiResolved = hasInjectedKeys
      ? {
          openAiApiKey:
            typeof deps.keys?.openAiApiKey === "string" ? deps.keys.openAiApiKey.trim() : "",
          openAiSource: "injected",
        }
      : resolvePredictionApiKeys({ ...keyOptions, includeGoogle: false, includeOpenAi: true });
    const openAiApiKey =
      typeof openAiResolved.openAiApiKey === "string" ? openAiResolved.openAiApiKey.trim() : "";

    if (openAiApiKey && !signal?.aborted) {
      const budget = remainingBudget();
      if (budget >= MIN_FALLBACK_BUDGET_MS) {
        try {
          const suggestions = await callOpenAiGpt6Luna({
            apiKey: openAiApiKey,
            prompt,
            lastUserPrompt,
            timeoutMs: budget,
            signal,
            fetchImpl,
            apiBaseUrl: deps.openAiBaseUrl,
          });
          if (signal?.aborted) {
            return { suggestions: [], model: "none", aborted: true };
          }
          if (suggestions.length > 0) {
            return { suggestions, model: OPENAI_FALLBACK_MODEL };
          }
        } catch (err) {
          if (signal?.aborted) {
            return { suggestions: [], model: "none", aborted: true };
          }
          if (typeof logger === "function") {
            logger(OPENAI_FALLBACK_MODEL, safeFailureReason(err));
          }
        }
      }
    }
  }

  if (signal?.aborted) {
    return { suggestions: [], model: "none", aborted: true };
  }

  // Tier 3: Korean context heuristic fallback
  const suggestions = buildHeuristicSuggestions({
    lastAssistantReply,
    lastUserPrompt,
  });
  return {
    suggestions,
    model: suggestions.length > 0 ? HEURISTIC_FALLBACK_MODEL : "none",
  };
}

async function runCli(reqPath) {
  if (!reqPath || !existsSync(reqPath)) {
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
    return;
  }

  let payload = null;
  try {
    const raw = readFileSync(reqPath, "utf8");
    if (raw === "ABORT") {
      try {
        unlinkSync(reqPath);
      } catch {}
      process.stdout.write(JSON.stringify({ suggestions: [], model: "none", aborted: true }));
      return;
    }
    // Wipe request payload immediately while preserving "LIVE" token as a cancellation lease.
    try {
      writeFileSync(reqPath, "LIVE");
    } catch {
      // Ignore if caller already unlinked it.
    }
    if (!existsSync(reqPath)) {
      process.stdout.write(JSON.stringify({ suggestions: [], model: "none", aborted: true }));
      return;
    }
    payload = JSON.parse(raw);
  } catch {
    try {
      unlinkSync(reqPath);
    } catch {}
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
    return;
  }

  const abortCtrl = new AbortController();
  const leaseWatch = setInterval(() => {
    try {
      if (!existsSync(reqPath) || readFileSync(reqPath, "utf8") !== "LIVE") {
        abortCtrl.abort();
      }
    } catch {
      abortCtrl.abort();
    }
  }, 60);
  if (typeof leaseWatch.unref === "function") leaseWatch.unref();

  const failures = [];
  try {
    const result = await runThreeTierPrediction(payload, {
      signal: abortCtrl.signal,
      logger(tier, reason) {
        failures.push(`${tier}:${reason}`);
      },
    });
    process.stdout.write(
      JSON.stringify({
        suggestions: Array.isArray(result.suggestions) ? result.suggestions : [],
        model: result.model ?? "none",
        aborted: Boolean(result.aborted),
        ...(failures.length > 0 ? { diagnostics: failures } : {}),
      }),
    );
  } catch {
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
  } finally {
    clearInterval(leaseWatch);
    try {
      unlinkSync(reqPath);
    } catch {}
  }
}

async function runInlineCli(rawJson) {
  if (typeof rawJson !== "string" || !rawJson.trim()) {
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
    return;
  }
  let payload = null;
  try {
    payload = JSON.parse(rawJson);
  } catch {
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
    return;
  }

  const failures = [];
  try {
    const result = await runThreeTierPrediction(payload, {
      logger(tier, reason) {
        failures.push(`${tier}:${reason}`);
      },
    });
    process.stdout.write(
      JSON.stringify({
        suggestions: Array.isArray(result.suggestions) ? result.suggestions : [],
        model: result.model ?? "none",
        aborted: Boolean(result.aborted),
        ...(failures.length > 0 ? { diagnostics: failures } : {}),
      }),
    );
  } catch {
    process.stdout.write(JSON.stringify({ suggestions: [], model: "none" }));
  }
}

function isDirectExecution() {
  if (typeof process.argv[1] !== "string" || !process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1];
  }
}

if (isDirectExecution()) {
  if (process.argv[2] === "--inline") {
    await runInlineCli(process.argv[3]);
  } else {
    await runCli(process.argv[2]);
  }
}
