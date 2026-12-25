'use strict';
// Transparent PTY host for AGY and Claude Code inside Herdr terminals.
// Paints user messages and live input boxes via ComposerColors while keeping
// full native scrollback, OSC 7501 agent reports, signals, and fail-open direct fallback.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { ComposerColors, serializeRawLine } = require('./composer-colors.cjs');

const NON_INTERACTIVE_FLAGS = new Set([
  '-p',
  '--print',
  '--prompt',
  '-h',
  '--help',
  '-V',
  '-v',
  '--version',
  '--hub',
]);

const NON_INTERACTIVE_SUBCOMMANDS = new Set([
  'acp',
  'help',
  'login',
  'logout',
  'auth',
  'install',
  'update',
  'upgrade',
  'doctor',
  'mcp',
  'plugin',
  'plugins',
  'conversations',
  'changelog',
  'agents',
  'agent',
]);

function isBypassInvocation(agentArgs) {
  if (!Array.isArray(agentArgs) || agentArgs.length === 0) return false;
  const first = String(agentArgs[0] ?? '').trim();
  if (NON_INTERACTIVE_SUBCOMMANDS.has(first)) return true;
  for (const arg of agentArgs) {
    if (arg === '--') break;
    if (NON_INTERACTIVE_FLAGS.has(arg)) return true;
    if (typeof arg === 'string' && (arg.startsWith('--output-format') || arg.startsWith('--input-format'))) {
      return true;
    }
  }
  return false;
}

function resolveHudRoot(env = process.env, homeDir = os.homedir(), platform = process.platform) {
  const candidates = [];
  if (env.CODEX_HUD_HOME) candidates.push(env.CODEX_HUD_HOME);
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'CodexHudIntegration', 'current'));
  } else {
    candidates.push(path.join(homeDir, '.local', 'share', 'codex-hud-integration', 'current'));
  }
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'node_modules', '@xterm', 'headless'))) {
      return dir;
    }
  }
  return null;
}

function loadPtyDeps(hudRoot) {
  if (!hudRoot) return null;
  try {
    const { Terminal } = require(path.join(hudRoot, 'node_modules', '@xterm', 'headless'));
    const pty = require(path.join(hudRoot, 'node_modules', '@lydell', 'node-pty'));
    let vtFrame = null;
    let termIo = null;
    let sizeMod = null;
    const vtFramePath = path.join(hudRoot, 'vt-frame.cjs');
    try { vtFrame = require(vtFramePath); } catch {}
    try { termIo = require(path.join(hudRoot, 'terminal-io.cjs')); } catch {}
    try { sizeMod = require(path.join(hudRoot, 'size-replies.cjs')); } catch {}
    return { Terminal, pty, vtFrame, vtFramePath, termIo, sizeMod };
  } catch {
    return null;
  }
}

function isColorHostShimFile(filePath, size) {
  if (size <= 0 || size > 8192) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(Math.min(size, 2048));
      const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, bytes).toString('utf8').includes('agent-colors-host.cjs');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function resolveExecutable(exe, env = process.env, homeDir = os.homedir(), platform = process.platform) {
  if (!exe) return null;
  if (path.isAbsolute(exe) && fs.existsSync(exe)) return exe;
  const selfReal = (() => {
    try { return fs.realpathSync(__filename); } catch { return __filename; }
  })();
  const normDir = d => {
    const r = path.resolve(d);
    return platform === 'win32' ? r.toLowerCase() : r;
  };
  const shimDir = normDir(path.join(homeDir, '.config', 'herdr-app', 'bin'));
  const baseName = path.basename(exe).replace(/\.(?:exe|cmd|bat|com)$/i, '').toLowerCase();
  if (platform !== 'win32' && (baseName === 'agy' || baseName === 'antigravity')) {
    const nativeBackup = path.join(homeDir, '.local', 'share', 'antigravity-cli', 'agy-native');
    try {
      const st = fs.statSync(nativeBackup);
      if (st.isFile() && st.size > 8192) return nativeBackup;
    } catch {}
  }
  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  const rawDirs = String(env[pathKey] || '').split(path.delimiter).filter(Boolean);
  const extraDirs = platform === 'win32'
    ? [
        path.join(homeDir, '.local', 'bin'),
        path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'agy', 'bin'),
        path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'Programs', 'claude'),
        path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'npm'),
      ]
    : [
        path.join(homeDir, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];
  const hasWinExt = /\.(?:exe|cmd|bat|com)$/i.test(exe);
  const exts = platform === 'win32' ? (hasWinExt ? [''] : ['.exe', '.cmd', '.bat', '.com']) : [''];
  const seen = new Set();
  for (const dir of [...rawDirs, ...extraDirs]) {
    if (normDir(dir) === shimDir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, exe.endsWith(ext) && ext ? exe : exe + ext);
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        const real = fs.realpathSync(candidate);
        if (real === selfReal) continue;
        if (isColorHostShimFile(real, st.size)) continue;
        return candidate;
      } catch {}
    }
  }
  return exe;
}

// Split large multi-line output bursts only at safe newline boundaries outside
// ANSI escape sequences, so resumed session transcripts paint user messages
// before subsequent lines scroll them off the top of the primary viewport.
function splitSafeLineBatches(chunk, maxNewlines) {
  if (typeof chunk !== 'string' || chunk.length === 0 || maxNewlines < 1) return [chunk];
  if (!chunk.includes('\n')) return [chunk];
  const batches = [];
  let start = 0;
  let newlines = 0;
  let state = 'normal'; // 'normal' | 'esc' | 'csi' | 'osc' | 'osc_esc'

  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk.charCodeAt(i);
    if (state === 'normal') {
      if (ch === 0x1b) {
        state = 'esc';
      } else if (ch === 0x0a) {
        newlines++;
        if (newlines >= maxNewlines) {
          batches.push(chunk.slice(start, i + 1));
          start = i + 1;
          newlines = 0;
        }
      }
    } else if (state === 'esc') {
      if (ch === 0x5b) state = 'csi'; // [
      else if (ch === 0x5d || ch === 0x50 || ch === 0x5f || ch === 0x5e) state = 'osc'; // ], P, _, ^
      else state = 'normal';
    } else if (state === 'csi') {
      if (ch >= 0x40 && ch <= 0x7e) state = 'normal';
    } else if (state === 'osc') {
      if (ch === 0x07) state = 'normal';
      else if (ch === 0x1b) state = 'osc_esc';
    } else if (state === 'osc_esc') {
      state = ch === 0x5c ? 'normal' : 'osc';
    }
  }
  if (start < chunk.length) batches.push(chunk.slice(start));
  return batches.length ? batches : [chunk];
}

function buildChildEnv(kind, env = process.env, forceOsc7501 = true) {
  const next = { ...env, COLORTERM: env.COLORTERM || 'truecolor' };
  // Windows ConPTY drops Herdr's OSC 7501 capability reply on stdin.
  // Enable AGY's native OSC 7501 status stream directly inside Herdr terminals.
  if (forceOsc7501 && kind === 'agy' && Boolean(env?.HC_TERMINAL_ID) && !env?.AGY_CLI_OSC7501) {
    next.AGY_CLI_OSC7501 = 'on';
  }
  return next;
}

function sameDirectory(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !path.isAbsolute(a) || !path.isAbsolute(b)) return false;
  if (path.relative(a, b) === '') return true;
  try {
    return path.relative(fs.realpathSync.native(a), fs.realpathSync.native(b)) === '';
  } catch {
    return false;
  }
}

function runDirect(exe, args, env = process.env, cwd = process.cwd()) {
  const useShell = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(exe);
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(exe, args, { env, cwd, stdio: 'inherit', shell: useShell, windowsHide: true });
    } catch {
      resolve(1);
      return;
    }
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const handlers = new Map(
      signals.map(sig => [
        sig,
        () => {
          try { if (!child.killed) child.kill(sig); } catch {}
        },
      ]),
    );
    for (const [sig, fn] of handlers) process.on(sig, fn);
    let settled = false;
    const done = code => {
      if (settled) return;
      settled = true;
      for (const [sig, fn] of handlers) process.off(sig, fn);
      resolve(code ?? 1);
    };
    child.once('error', () => done(1));
    child.once('exit', (code, signal) => done(code ?? (signal === 'SIGINT' ? 130 : 1)));
  });
}

// The stock Windows npm shim just forwards arguments. Launching its exact
// target makes child.pid the Claude PID. Never bypass a customized launcher.
function claudeBinary(exe) {
  if (path.basename(exe).toLowerCase() !== 'claude.cmd') return exe;
  try {
    const shim = fs.readFileSync(exe, 'utf8').trim().replace(/[ \t\r\n]+/g, ' ');
    const target = 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
    const stock = '@ECHO off GOTO start :find_dp0 SET dp0=%~dp0 EXIT /b :start SETLOCAL CALL :find_dp0 ';
    const file = path.join(path.dirname(exe), ...target.split('\\'));
    if (shim === stock + '"%dp0%\\' + target + '" %*' && fs.statSync(file).isFile()) return file;
  } catch {}
  return exe;
}

// Nested Windows ConPTY can swallow the OSC 7501 capability reply. Use the
// interactive client's own record only until a native root report arrives.
function claudeStatus({ terminal, pid, cwd, started, directory }) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const file = path.join(directory, 'sessions', String(pid) + '.json');
  const states = { idle: 'idle', busy: 'working', working: 'working', running: 'working',
    responding: 'working', thinking: 'working', streaming: 'working', tool_use: 'working',
    blocked: 'blocked', waiting_for_permission: 'blocked', waiting_for_input: 'blocked',
    done: 'done', error: 'error' };
  let native = false;
  let sent = null;
  let pending = null;
  let stopped = false;
  let boundSessionId = null;
  let boundProcStart = null;
  function refresh() {
    if (native || stopped) return;
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (record.pid !== pid || record.kind !== 'interactive' ||
          !Number.isSafeInteger(record.startedAt) || record.startedAt < started ||
          typeof record.cwd !== 'string' || !path.isAbsolute(record.cwd)) return;
      const sameBoundSession =
        (boundProcStart !== null && record.procStart === boundProcStart) ||
        (boundSessionId !== null && record.sessionId === boundSessionId);
      if (!sameBoundSession && !sameDirectory(cwd, record.cwd)) return;
      if (typeof record.procStart === 'string' && record.procStart) boundProcStart = record.procStart;
      if (typeof record.sessionId === 'string' && record.sessionId) boundSessionId = record.sessionId;
      if (Object.hasOwn(states, record.status)) pending = states[record.status];
    } catch {} // The first write may not have happened yet, or the file is being replaced.
  }
  fs.watchFile(file, { persistent: false, interval: 500 }, refresh);
  refresh();
  terminal.parser.registerOscHandler(7501, data => {
    if (!native && /(?:^|:)state=(idle|working|blocked|done|error|clear)(?:$|:)/.test(data) &&
        !/(?:^|:)id=/.test(data)) {
      native = true;
      fs.unwatchFile(file, refresh);
    }
    return false;
  });
  return {
    get changed() { return !native && !stopped && pending !== null && pending !== sent; },
    next() {
      if (!this.changed) return '';
      sent = pending;
      return '\x1b]7501;state=' + sent + ':app=claude-code\x1b\\';
    },
    close() {
      fs.unwatchFile(file, refresh);
      const clear = !stopped && !native && sent;
      stopped = true;
      return clear ? '\x1b]7501;state=clear\x1b\\' : '';
    },
  };
}

function runColorHost({ kind, exe, args = [], env = process.env, cwd = process.cwd(), deps }) {
  const { Terminal, pty, vtFrame, vtFramePath, termIo, sizeMod } = deps;
  let cols = Math.max(20, process.stdout.columns || 100);
  let rows = Math.max(6, process.stdout.rows || 30);
  let lastStdoutCols = process.stdout.columns || cols;
  let lastStdoutRows = process.stdout.rows || rows;
  let finished = false;
  let stopping = false;
  let stopCode = null;
  let stopDeadline = null;
  let ending = null;

  const boundary = vtFrame?.FrameBoundary ? new vtFrame.FrameBoundary() : null;
  const safeHerdrMouse = process.platform === 'win32' && Boolean(env.HC_TERMINAL_ID);
  let sgrInput = Boolean(env.HC_TERMINAL_ID) && vtFrame?.SgrMouseBuffer ? new vtFrame.SgrMouseBuffer() : null;
  let vtFrameMtime = (() => {
    try { return vtFramePath ? fs.statSync(vtFramePath).mtimeMs : 0; } catch { return 0; }
  })();
  let sgrFlushTimer = null;
  const clearSgrTimer = () => {
    if (sgrFlushTimer) {
      clearTimeout(sgrFlushTimer);
      sgrFlushTimer = null;
    }
  };

  const terminal = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
  const composerColorsPath = path.join(__dirname, 'composer-colors.cjs');
  let composerColorsMtime = (() => {
    try { return fs.statSync(composerColorsPath).mtimeMs; } catch { return 0; }
  })();
  let composerColors = new ComposerColors({ env });
  let nextHotReloadCheck = Date.now() + 2000;

  function maybeReloadComposerColors(now) {
    if (now < nextHotReloadCheck) return false;
    nextHotReloadCheck = now + 2000;
    if (sgrInput && vtFramePath) {
      let vmtime = 0;
      try { vmtime = fs.statSync(vtFramePath).mtimeMs; } catch { vmtime = 0; }
      if (vmtime && vmtime !== vtFrameMtime) {
        try {
          const vres = require.resolve(vtFramePath);
          delete require.cache[vres];
          const { SgrMouseBuffer: NextSgr } = require(vtFramePath);
          if (NextSgr) {
            const nextSgr = new NextSgr();
            nextSgr.pending = sgrInput.pending || '';
            nextSgr.paste = Boolean(sgrInput.paste);
            nextSgr.lastMouseAt = sgrInput.lastMouseAt || 0;
            nextSgr.dropOrphanUntil = sgrInput.dropOrphanUntil || 0;
            sgrInput = nextSgr;
            vtFrameMtime = vmtime;
          }
        } catch {}
      }
    }
    let mtime = 0;
    try { mtime = fs.statSync(composerColorsPath).mtimeMs; } catch { return false; }
    if (!mtime || mtime === composerColorsMtime) return false;
    try {
      const resolved = require.resolve(composerColorsPath);
      delete require.cache[resolved];
      const { ComposerColors: NextComposerColors } = require(composerColorsPath);
      const next = new NextComposerColors({ env });
      next.prevAgentRows = composerColors.prevAgentRows ?? [];
      next.prevAgentViewportY = composerColors.prevAgentViewportY ?? 0;
      composerColors = next;
      composerColorsMtime = mtime;
      return true;
    } catch {
      return false;
    }
  }

  const childEnv = buildChildEnv(kind, env, true);
  const windowsClaude = process.platform === 'win32' && env.HC_TERMINAL_ID && kind === 'claude';
  if (windowsClaude) exe = claudeBinary(exe);
  const started = Date.now();
  const spawnCmd = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(exe) ? 'cmd.exe' : exe;
  const spawnArgs = spawnCmd === 'cmd.exe' ? ['/d', '/s', '/c', exe, ...args] : args;

  const child = pty.spawn(spawnCmd, spawnArgs, {
    name: env.TERM || 'xterm-256color',
    cols,
    rows,
    cwd,
    env: childEnv,
  });

  const status = windowsClaude && path.basename(spawnCmd).toLowerCase() === 'claude.exe'
    ? claudeStatus({ terminal, pid: child.pid, cwd, started,
        directory: env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude') })
    : null;

  const output =
    process.platform !== 'win32' && termIo?.TerminalWriter
      ? new termIo.TerminalWriter(process.stdout.fd)
      : process.stdout;
  const input =
    process.platform !== 'win32' && termIo?.TerminalWriter
      ? new termIo.TerminalWriter(child.fd)
      : null;

  const writeOutput = data =>
    new Promise((resolve, reject) => output.write(data, err => (err ? reject(err) : resolve())));

  function writeInput(data) {
    if (!data || finished || stopping) return;
    if (input) {
      if (!input.write(data)) process.stdin.pause();
    } else {
      child.write(data);
    }
  }

  function scheduleSgrFlush() {
    clearSgrTimer();
    const delay = sgrInput?.delayMs() || 0;
    if (delay > 0) {
      sgrFlushTimer = setTimeout(() => {
        sgrFlushTimer = null;
        const tail = sgrInput.flush();
        if (tail) writeInput(tail);
      }, delay);
    }
  }

  input?.on('drain', () => {
    if (!finished && !stopping) process.stdin.resume();
  });
  input?.on('error', () => {
    if (!finished) requestStop('SIGTERM', 1);
  });
  output.on('error', () => {
    if (!finished) finish(1);
  });

  let queue = Promise.resolve();
  let nextSizeQuery = 0;
  let resizeRepaintUntil = 0;
  let resizePendingFlush = false;

  const canPaint = () =>
    !finished && (!boundary || (boundary.safe && !boundary.cursorSaved && !boundary.inSync()));

  async function repaintViewportFromBuffer() {
    const b = terminal.buffer.active;
    if (!b || b.type === 'alternate') return;
    let out = '\x1b[?2026h\x1b7';
    for (let y = 0; y < rows; y++) {
      const line = b.getLine(b.viewportY + y);
      out += `\x1b[${y + 1};1H\x1b[0m\x1b[2K${serializeRawLine(line, cols)}`;
    }
    await writeOutput(out + '\x1b[0m\x1b8\x1b[?2026l');
  }

  async function paintNow() {
    if (!canPaint()) return;
    if (resizeRepaintUntil > 0) {
      if (Date.now() <= resizeRepaintUntil) {
        await repaintViewportFromBuffer();
        resizePendingFlush = false;
      } else {
        resizeRepaintUntil = 0;
        resizePendingFlush = false;
      }
    }
    await composerColors.paintAgent(terminal, writeOutput, cols, rows, kind);
  }

  function resizeTo(nextRows, nextCols) {
    if (nextCols < 20 || nextRows < 6 || (nextCols === cols && nextRows === rows)) return;
    cols = nextCols;
    rows = nextRows;
    resizeRepaintUntil = Date.now() + 1200;
    resizePendingFlush = true;
    queue = queue
      .then(async () => {
        if (finished) return;
        composerColors.prevAgentRows = [];
        if (composerColors._delegate) composerColors._delegate.prevAgentRows = [];
        terminal.resize(cols, rows);
        child.resize(cols, rows);
      })
      .catch(() => {});
  }

  function checkStdoutSize() {
    const w = process.stdout.columns;
    const h = process.stdout.rows;
    if (w >= 20 && h >= 6 && (w !== lastStdoutCols || h !== lastStdoutRows)) {
      lastStdoutCols = w;
      lastStdoutRows = h;
      resizeTo(h, w);
    }
  }

  const sizeReplies = sizeMod?.SizeReplies ? new sizeMod.SizeReplies(resizeTo) : null;

  let pendingData = 0;
  let exitProbe = null;
  let drainingChildExit = false;

  function watchPausedChild() {
    if (process.platform === 'win32' || exitProbe || drainingChildExit) return;
    exitProbe = setInterval(() => {
      try {
        process.kill(child.pid, 0);
      } catch (err) {
        if (err.code === 'ESRCH') {
          drainingChildExit = true;
          clearInterval(exitProbe);
          exitProbe = null;
          child.resume();
        }
      }
    }, 25);
  }

  child.onData(rawData => {
    if (finished) return;
    pendingData++;
    if (process.platform !== 'win32' && !drainingChildExit) {
      child.pause();
      watchPausedChild();
    }
    const maxBatchLines = Math.max(4, Math.floor(rows * 0.35));
    const hasInPlaceRedraw = /\x1b\[\d*[A-HJKf]/.test(rawData);
    const slices =
      (!boundary || !boundary.inSync()) && !hasInPlaceRedraw
        ? splitSafeLineBatches(rawData, maxBatchLines)
        : [rawData];

    for (const slice of slices) {
      queue = queue
        .then(() => new Promise(resolve => terminal.write(slice, resolve)))
        .then(async () => {
          sizeReplies?.noteChildOutput(slice);
          const display = boundary ? boundary.forDisplay(slice, safeHerdrMouse) : slice;
          if (display) await writeOutput(display);
          await paintNow();
        })
        .catch(() => {});
    }

    queue = queue.finally(() => {
      pendingData--;
      if (!pendingData) {
        clearInterval(exitProbe);
        exitProbe = null;
        if (process.platform !== 'win32' && !finished) child.resume();
      }
    });
  });

  const wasRaw = Boolean(process.stdin.isRaw);
  const utf8 = new StringDecoder('utf8');

  function onInput(buf) {
    const value = utf8.write(buf);
    const afterSize = sizeReplies ? sizeReplies.feed(value) : value;
    if (!sgrInput) {
      writeInput(afterSize);
      return;
    }
    const ready = sgrInput.feed(afterSize, { inPaste: Boolean(sizeReplies?.paste) });
    if (ready) writeInput(ready);
    scheduleSgrFlush();
  }

  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', onInput);

  function onTerminalResize() {
    checkStdoutSize();
    nextSizeQuery = 0;
  }
  process.stdout.on('resize', onTerminalResize);

  const timer = setInterval(() => {
    if (status?.changed) {
      queue = queue.then(async () => {
        if (!canPaint()) return;
        const report = status.next();
        if (report) await writeOutput(report);
      }).catch(() => {});
    }
    const now = Date.now();
    if (maybeReloadComposerColors(now) || composerColors.changed() || (resizePendingFlush && now <= resizeRepaintUntil)) {
      queue = queue.then(() => paintNow()).catch(() => {});
    }
    if (sizeReplies) {
      const expired = sizeReplies.expire(now, 1000);
      if (expired) {
        if (sgrInput) {
          const ready = sgrInput.feed(expired, { inPaste: Boolean(sizeReplies.paste), now });
          if (ready) writeInput(ready);
          scheduleSgrFlush();
        } else {
          writeInput(expired);
        }
      }
    }
    if (process.platform !== 'win32') {
      resizeTo(process.stdout.rows || rows, process.stdout.columns || cols);
    } else {
      checkStdoutSize();
      if (
        !env.HC_TERMINAL_ID &&
        sizeReplies &&
        now >= nextSizeQuery &&
        !sizeReplies.paste &&
        !sizeReplies.queue.length &&
        (!boundary || boundary.safe)
      ) {
        if (sizeReplies.noteParentQuery(now)) {
          queue = queue.then(() => writeOutput('\x1b[18t')).catch(() => {});
        }
        nextSizeQuery = now + 2000;
      }
    }
    if (boundary?.syncOutput && !boundary.inSync(now)) {
      boundary.syncOutput = false;
      queue = queue.then(() => paintNow()).catch(() => {});
    }
  }, 250);

  function finish(exitCode, forced = false) {
    if (ending) return ending;
    finished = true;
    clearSgrTimer();
    clearTimeout(stopDeadline);
    clearInterval(exitProbe);
    exitProbe = null;
    clearInterval(timer);
    process.stdout.off('resize', onTerminalResize);
    process.stdin.pause();
    process.stdin.off('data', onInput);
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(wasRaw); } catch {}
    }
    input?.destroy();

    let deadline;
    const flush = Promise.allSettled([queue]).then(async () => {
      const remaining = boundary?.flushDisplay?.() || '';
      if (remaining) await writeOutput(remaining);
      const clear = status?.close();
      if (clear) await writeOutput(clear);
      if (process.platform !== 'win32' && termIo?.resetModes) {
        await writeOutput(termIo.resetModes);
      } else if (safeHerdrMouse && vtFrame?.herdrMouseReset) {
        await writeOutput(vtFrame.herdrMouseReset);
      }
    });
    const completion = forced
      ? Promise.race([flush, new Promise(r => { deadline = setTimeout(r, 1200); })])
      : flush;

    ending = completion.catch(() => {}).finally(() => {
      clearTimeout(deadline);
      terminal.dispose();
      try { child.destroy(); } catch {}
      if (output !== process.stdout) {
        output.destroy();
        process.exit(exitCode);
      } else {
        process.stdout.write('', () => process.exit(exitCode));
      }
    });
    return ending;
  }

  function requestStop(signal, code) {
    if (stopping) return;
    stopping = true;
    stopCode = code;
    clearSgrTimer();
    process.stdin.pause();
    input?.destroy();
    clearInterval(timer);
    try {
      if (process.platform === 'win32') child.kill();
      else child.kill(signal);
    } catch {}
    stopDeadline = setTimeout(() => {
      if (ending) {
        if (output !== process.stdout) output.destroy();
      } else {
        finish(code, true);
      }
    }, 1500);
  }

  child.onExit(({ exitCode }) => {
    finish(stopCode ?? exitCode ?? 0);
  });

  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.once(signal, () => requestStop(signal, code));
  }
}

async function runCli(rawArgs = null, env = process.env) {
  // Supports both:
  //   node agent-colors-host.cjs <kind> <exe> [args...]
  //   node -e "...require(...).runCli()" <kind> <exe> [args...]
  const argv = rawArgs ?? (
    process.argv[1] && path.basename(process.argv[1]) === 'agent-colors-host.cjs'
      ? process.argv.slice(2)
      : process.argv.slice(1)
  );
  const [kind, exeName, ...agentArgs] = argv;
  const resolvedExe = resolveExecutable(exeName, env);
  if (!resolvedExe) {
    console.error(`Agent executable not found: ${exeName ?? ''}`);
    process.exitCode = 127;
    return 127;
  }

  const bypass = isBypassInvocation(agentArgs);
  const directEnv = buildChildEnv(kind, env, !bypass);

  if (
    (kind !== 'agy' && kind !== 'claude') ||
    env.ULTRA_NO_COLOR_HOST === '1' ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    bypass
  ) {
    const code = await runDirect(resolvedExe, agentArgs, directEnv);
    process.exitCode = code;
    return code;
  }

  const hudRoot = resolveHudRoot(env);
  const deps = loadPtyDeps(hudRoot);
  if (!deps) {
    const code = await runDirect(resolvedExe, agentArgs, directEnv);
    process.exitCode = code;
    return code;
  }

  try {
    runColorHost({ kind, exe: resolvedExe, args: agentArgs, env, deps });
    return null;
  } catch {
    const code = await runDirect(resolvedExe, agentArgs, directEnv);
    process.exitCode = code;
    return code;
  }
}

module.exports = {
  buildChildEnv,
  claudeBinary,
  claudeStatus,
  isBypassInvocation,
  resolveExecutable,
  resolveHudRoot,
  runCli,
  runColorHost,
  splitSafeLineBatches,
};

if (require.main === module) {
  runCli().catch(() => {
    process.exitCode = 1;
  });
}
