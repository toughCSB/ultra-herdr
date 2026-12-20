// Modular cross-platform (macOS + Windows) API key discovery for Composer
// Predictions. Zero hardcoded secrets; never logs, persists, or exposes keys.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const GOOGLE_KEY_RE = /^(?:AIza|AQ\.)[A-Za-z0-9._-]{16,512}$/;
export const OPENAI_KEY_RE = /^sk-[A-Za-z0-9_-]{16,500}$/;

const GOOGLE_ENV_NAMES = [
  "ULTRA_PREDICTIONS_GEMINI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
];

const OPENAI_ENV_NAMES = [
  "ULTRA_PREDICTIONS_OPENAI_API_KEY",
  "OPENAI_API_KEY",
];

function stripQuotes(raw) {
  const s = String(raw ?? "").trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function parseStaticEnvAssignments(content, allowedNames) {
  const allowed = new Set(allowedNames);
  const found = new Map();
  if (typeof content !== "string" || !content) return found;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.+)$/);
    if (!match) continue;
    const [, key, rawVal] = match;
    if (!allowed.has(key)) continue;
    let val = rawVal.trim();
    if (val.startsWith('"')) {
      const end = val.indexOf('"', 1);
      if (end > 0) val = val.slice(1, end);
    } else if (val.startsWith("'")) {
      const end = val.indexOf("'", 1);
      if (end > 0) val = val.slice(1, end);
    } else {
      val = val.replace(/\s+#.*$/, "").trim();
    }
    val = stripQuotes(val);
    // Ignore dynamic shell expansions like $(...) or ${...}
    if (!val || val.includes("$(") || val.includes("${") || val.includes("`")) continue;
    found.set(key, val);
  }
  return found;
}

function firstValidKey(lookup, names, validator) {
  for (const name of names) {
    const candidate = stripQuotes(lookup(name) ?? "");
    if (candidate && validator.test(candidate)) {
      return { key: candidate, source: name };
    }
  }
  return { key: null, source: "none" };
}

function defaultEnvFilePaths(env, homeDir, platform) {
  const paths = [];
  const custom = typeof env?.ULTRA_PREDICTIONS_ENV_FILE === "string"
    ? env.ULTRA_PREDICTIONS_ENV_FILE.trim()
    : "";
  if (custom) paths.push(custom);
  if (homeDir) {
    paths.push(path.join(homeDir, ".config", "ultra-herdr", "predictions.env"));
    if (platform !== "win32") {
      paths.push(path.join(homeDir, ".zshenv"));
      paths.push(path.join(homeDir, ".zprofile"));
    }
  }
  return paths;
}

export function unwrapSecretValue(raw) {
  const trimmed = stripQuotes(raw);
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed?.value === "string") {
        return stripQuotes(parsed.value);
      }
    } catch {
      return "";
    }
  }
  return trimmed;
}

const WIN32_CRED_SCRIPT = `
import ctypes, ctypes.wintypes as wt, json, re, sys

out = {"openai_key": None, "google_key": None}
try:
  class FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", wt.DWORD), ("dwHighDateTime", wt.DWORD)]

  class CREDENTIALW(ctypes.Structure):
    _fields_ = [
      ("Flags", wt.DWORD),
      ("Type", wt.DWORD),
      ("TargetName", wt.LPWSTR),
      ("Comment", wt.LPWSTR),
      ("LastWritten", FILETIME),
      ("CredentialBlobSize", wt.DWORD),
      ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
      ("Persist", wt.DWORD),
      ("AttributeCount", wt.DWORD),
      ("Attributes", ctypes.c_void_p),
      ("TargetAlias", wt.LPWSTR),
      ("UserName", wt.LPWSTR),
    ]

  PCREDENTIALW = ctypes.POINTER(CREDENTIALW)
  advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
  CredReadW = advapi32.CredReadW
  CredReadW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ctypes.POINTER(PCREDENTIALW)]
  CredReadW.restype = wt.BOOL
  CredFree = advapi32.CredFree
  CredFree.argtypes = [ctypes.c_void_p]
except Exception:
  print(json.dumps(out))
  sys.exit(0)

def unwrap(val):
  if not isinstance(val, str):
    return ""
  s = val.strip().strip("\\x00")
  if s.startswith("{"):
    try:
      v = json.loads(s).get("value", "")
      s = v.strip() if isinstance(v, str) else ""
    except Exception:
      s = ""
  return s

def read_cred(target):
  pcred = PCREDENTIALW()
  if not CredReadW(target, 1, 0, ctypes.byref(pcred)):
    return ""
  try:
    cred = pcred.contents
    if not cred.CredentialBlobSize or not cred.CredentialBlob:
      return ""
    raw = bytes(cred.CredentialBlob[:cred.CredentialBlobSize])
    val = raw.decode("utf-16-le" if b"\\x00" in raw else "utf-8", errors="ignore")
    return unwrap(val)
  except Exception:
    return ""
  finally:
    CredFree(pcred)

for target in [
  "UltraHerdr.OpenAI",
  "OPENAI_API_KEY",
  "stt.openai-transcribe.api_key.OpenTypeless",
]:
  val = read_cred(target)
  if val and re.fullmatch(r"sk-[A-Za-z0-9_-]{16,500}", val):
    out["openai_key"] = val
    break

gval = read_cred("UltraHerdr.Google.Gemini") or read_cred("GEMINI_API_KEY")
if gval and re.fullmatch(r"(?:AIza|AQ\\.)[A-Za-z0-9._-]{16,512}", gval):
  out["google_key"] = gval

print(json.dumps(out))
`;

function readWindowsCredentials(execSyncImpl) {
  let fallback = { googleApiKey: null, openAiApiKey: null };
  for (const bin of ["python", "py"]) {
    try {
      const stdout = execSyncImpl(bin, ["-c", WIN32_CRED_SCRIPT], {
        encoding: "utf8",
        timeout: 2500,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const parsed = JSON.parse(String(stdout ?? "").trim());
      const googleApiKey =
        typeof parsed?.google_key === "string" && GOOGLE_KEY_RE.test(parsed.google_key)
          ? parsed.google_key
          : null;
      const openAiApiKey =
        typeof parsed?.openai_key === "string" && OPENAI_KEY_RE.test(parsed.openai_key)
          ? parsed.openai_key
          : null;
      fallback = { googleApiKey, openAiApiKey };
      if (googleApiKey || openAiApiKey) {
        return fallback;
      }
    } catch {
      // Try next Python launcher or fall back quietly.
    }
  }
  return fallback;
}

export const MAC_GOOGLE_KEYCHAIN_QUERIES = Object.freeze([
  { service: "UltraHerdr.Google.Gemini" },
  { service: "GEMINI_API_KEY" },
]);

export const MAC_OPENAI_KEYCHAIN_QUERIES = Object.freeze([
  { service: "UltraHerdr.OpenAI" },
  { service: "OPENAI_API_KEY" },
  { service: "UltraHerdr.OpenAI.Fallback", account: "openai-api-key" },
  { service: "OpenTypeless", account: "stt.openai-transcribe.api_key" },
  { service: "OpenTypeless" },
]);

function readMacKeychainSecret(query, validator, execSyncImpl) {
  const service = typeof query === "string" ? query : query?.service;
  const account = typeof query === "object" && query ? query.account : null;
  if (!service) return null;
  const args = ["find-generic-password", "-s", service];
  if (account) {
    args.push("-a", account);
  }
  args.push("-w");
  try {
    const stdout = execSyncImpl("security", args, {
      encoding: "utf8",
      timeout: 700,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const val = unwrapSecretValue(stdout);
    return val && validator.test(val) ? val : null;
  } catch {
    return null;
  }
}

function firstMacKeychainMatch(queries, validator, execSyncImpl) {
  for (const query of queries) {
    const hit = readMacKeychainSecret(query, validator, execSyncImpl);
    if (hit) return hit;
  }
  return null;
}

export function resolvePredictionApiKeys(opts = {}) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const readFileImpl = opts.readFileImpl ?? ((p) => readFileSync(p, "utf8"));
  const existsImpl = opts.existsImpl ?? existsSync;
  const execSyncImpl = opts.execSyncImpl ?? execFileSync;
  const includeGoogle = opts.includeGoogle !== false;
  const includeOpenAi = opts.includeOpenAi !== false;
  const allowCredentialStore =
    opts.allowCredentialStore !== false && env?.ULTRA_PREDICTIONS_DISABLE_KEYCHAIN !== "1";

  const hasExplicitGoogle = Object.prototype.hasOwnProperty.call(opts, "googleApiKey");
  const hasExplicitOpenAi = Object.prototype.hasOwnProperty.call(opts, "openAiApiKey");

  let googleApiKey = !includeGoogle
    ? null
    : hasExplicitGoogle
      ? GOOGLE_KEY_RE.test(unwrapSecretValue(opts.googleApiKey))
        ? unwrapSecretValue(opts.googleApiKey)
        : null
      : firstValidKey((k) => unwrapSecretValue(env?.[k] ?? ""), GOOGLE_ENV_NAMES, GOOGLE_KEY_RE).key;
  let googleSource = !includeGoogle
    ? "none"
    : hasExplicitGoogle
      ? googleApiKey
        ? "injected"
        : "none"
      : googleApiKey
        ? "env"
        : "none";

  let openAiApiKey = !includeOpenAi
    ? null
    : hasExplicitOpenAi
      ? OPENAI_KEY_RE.test(unwrapSecretValue(opts.openAiApiKey))
        ? unwrapSecretValue(opts.openAiApiKey)
        : null
      : firstValidKey((k) => unwrapSecretValue(env?.[k] ?? ""), OPENAI_ENV_NAMES, OPENAI_KEY_RE).key;
  let openAiSource = !includeOpenAi
    ? "none"
    : hasExplicitOpenAi
      ? openAiApiKey
        ? "injected"
        : "none"
      : openAiApiKey
        ? "env"
        : "none";

  const needFileGoogle = includeGoogle && !hasExplicitGoogle && !googleApiKey;
  const needFileOpenAi = includeOpenAi && !hasExplicitOpenAi && !openAiApiKey;

  if (needFileGoogle || needFileOpenAi) {
    const candidateFiles = opts.envFiles ?? defaultEnvFilePaths(env, homeDir, platform);
    const wanted = [...GOOGLE_ENV_NAMES, ...OPENAI_ENV_NAMES];
    for (const filePath of candidateFiles) {
      if ((!needFileGoogle || googleApiKey) && (!needFileOpenAi || openAiApiKey)) break;
      if (!filePath || !existsImpl(filePath)) continue;
      try {
        const raw = readFileImpl(filePath);
        const map = parseStaticEnvAssignments(raw, wanted);
        if (needFileGoogle && !googleApiKey) {
          const hit = firstValidKey(
            (k) => unwrapSecretValue(map.get(k) ?? ""),
            GOOGLE_ENV_NAMES,
            GOOGLE_KEY_RE,
          );
          if (hit.key) {
            googleApiKey = hit.key;
            googleSource = "config_file";
          }
        }
        if (needFileOpenAi && !openAiApiKey) {
          const hit = firstValidKey(
            (k) => unwrapSecretValue(map.get(k) ?? ""),
            OPENAI_ENV_NAMES,
            OPENAI_KEY_RE,
          );
          if (hit.key) {
            openAiApiKey = hit.key;
            openAiSource = "config_file";
          }
        }
      } catch {
        // Ignore unreadable optional config files.
      }
    }
  }

  const needStoreGoogle = includeGoogle && allowCredentialStore && !hasExplicitGoogle && !googleApiKey;
  const needStoreOpenAi = includeOpenAi && allowCredentialStore && !hasExplicitOpenAi && !openAiApiKey;

  if (needStoreGoogle || needStoreOpenAi) {
    if (platform === "win32") {
      const creds = readWindowsCredentials(execSyncImpl);
      if (needStoreGoogle && creds.googleApiKey) {
        googleApiKey = creds.googleApiKey;
        googleSource = "win32cred";
      }
      if (needStoreOpenAi && creds.openAiApiKey) {
        openAiApiKey = creds.openAiApiKey;
        openAiSource = "win32cred";
      }
    } else if (platform === "darwin") {
      if (needStoreGoogle) {
        const gKey = firstMacKeychainMatch(MAC_GOOGLE_KEYCHAIN_QUERIES, GOOGLE_KEY_RE, execSyncImpl);
        if (gKey) {
          googleApiKey = gKey;
          googleSource = "keychain";
        }
      }
      if (needStoreOpenAi) {
        const oKey = firstMacKeychainMatch(MAC_OPENAI_KEYCHAIN_QUERIES, OPENAI_KEY_RE, execSyncImpl);
        if (oKey) {
          openAiApiKey = oKey;
          openAiSource = "keychain";
        }
      }
    }
  }

  return {
    googleApiKey,
    googleSource,
    openAiApiKey,
    openAiSource,
  };
}
