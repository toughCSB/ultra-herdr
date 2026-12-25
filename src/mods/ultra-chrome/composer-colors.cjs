'use strict';
// Presentation only. Never sends keys, changes a draft, or restarts an agent.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const rgb = h => (/^#[0-9a-f]{6}$/i.test(h ?? '') ? [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) : null);
const unpack = n => [(n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const luminance = c =>
  c
    .map(x => x / 255)
    .map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((v, x, i) => v + x * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) =>
  (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

// High-visibility inverted palettes for both the live bottom input box (`composer`)
// and submitted user messages in conversation history / scrollback (`user`).
const THEME_SURFACES = Object.freeze({
  'ultra-ray': {
    composer: { bg: '#eef8ff', fg: '#061b2e', borderFg: '#2d8ae0' },
    user: { bg: '#bfe8ff', fg: '#061b2e', borderFg: '#2170bd' },
  },
  'ultra-blue': {
    composer: { bg: '#e6f6ff', fg: '#082238', borderFg: '#247bc9' },
    user: { bg: '#a8e1fb', fg: '#082238', borderFg: '#1b65ab' },
  },
  'ultra-nova': {
    composer: { bg: '#eef8ff', fg: '#081c30', borderFg: '#3288d9' },
    user: { bg: '#bae6fd', fg: '#081c30', borderFg: '#1f6cb5' },
  },
  'ultra-brown': {
    composer: { bg: '#fff7ed', fg: '#231208', borderFg: '#a86b38' },
    user: { bg: '#f5e1c8', fg: '#231208', borderFg: '#8c5325' },
  },
  'ultra-pink': {
    composer: { bg: '#fbd0e2', fg: '#3d0a27', borderFg: '#a63262' },
    user: { bg: '#f4a0bf', fg: '#3d0a27', borderFg: '#8f2250' },
  },
});

function resolveThemeSurfaces(p) {
  const bg = rgb(p?.background);
  const fg = rgb(p?.foreground);
  if (!bg || !fg) return null;
  const preset = THEME_SURFACES[p?.name];
  if (preset) {
    return {
      composer: {
        bg: rgb(preset.composer.bg),
        fg: rgb(preset.composer.fg),
        borderFg: rgb(preset.composer.borderFg),
        bgHex: preset.composer.bg,
        fgHex: preset.composer.fg,
      },
      user: {
        bg: rgb(preset.user.bg),
        fg: rgb(preset.user.fg),
        borderFg: rgb(preset.user.borderFg),
        bgHex: preset.user.bg,
        fgHex: preset.user.fg,
      },
    };
  }
  const isLight = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2] > 140;
  if (isLight) {
    return {
      composer: { bg: rgb('#dff2ff'), fg: rgb('#072138'), borderFg: rgb('#2b7ec9'), bgHex: '#dff2ff', fgHex: '#072138' },
      user: { bg: rgb('#b6e3ff'), fg: rgb('#072138'), borderFg: rgb('#1d68ad'), bgHex: '#b6e3ff', fgHex: '#072138' },
    };
  }
  return {
    composer: { bg: rgb('#eef8ff'), fg: rgb('#061b2e'), borderFg: rgb('#2d8ae0'), bgHex: '#eef8ff', fgHex: '#061b2e' },
    user: { bg: rgb('#bfe8ff'), fg: rgb('#061b2e'), borderFg: rgb('#2170bd'), bgHex: '#bfe8ff', fgHex: '#061b2e' },
  };
}

function surface(p) {
  const resolved = resolveThemeSurfaces(p);
  return resolved ? { bg: resolved.composer.bg, fg: resolved.composer.fg } : null;
}

function userSurface(p) {
  const resolved = resolveThemeSurfaces(p);
  return resolved ? { bg: resolved.user.bg, fg: resolved.user.fg } : null;
}

const cleanChars = s => String(s ?? ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const rowText = (b, y, cols) => b.getLine(b.viewportY + y)?.translateToString(true, 0, cols) ?? '';
const isRuleRow = text => /^\s*[─━]{12,}\s*$/.test(text);
const AGY_IDLE_DEBOUNCE_MS = 1500;

function ensureOsc7501Observer(terminal) {
  if (!terminal || terminal.__ultraOsc7501Hooked) return;
  terminal.__ultraOsc7501Hooked = true;
  try {
    terminal.parser?.registerOscHandler?.(7501, data => {
      const raw = String(data ?? '');
      if (/(?:^|:)state=(?:idle|working|blocked|done|error|clear)(?:$|:)/.test(raw) &&
          !/(?:^|:)id=/.test(raw)) {
        terminal.__ultraNativeOsc7501 = true;
        terminal.__ultraSynthIdleDueAt = 0;
      }
      return false;
    });
  } catch {}
}

// Fallback status detector for legacy Windows AGY sessions started before
// AGY_CLI_OSC7501=on was injected into the nested ConPTY environment.
function detectLegacyAgyState(b, topRule, historyLimit, rows, cols) {
  let floor = Math.max(0, historyLimit - 24);
  for (let y = historyLimit - 1; y >= floor; y--) {
    if (y > 0 && isRuleRow(rowText(b, y - 1, cols)) && /^> \S/.test(rowText(b, y, cols))) {
      floor = y + 1;
      break;
    }
  }
  for (let y = historyLimit - 1; y >= floor; y--) {
    const text = rowText(b, y, cols);
    if (!text.trim()) continue;
    if (
      /^\s*[\u2801-\u28ff]\s+\S/.test(text) ||
      /^\s*○\s+(?:Running|Reading|Searching|Editing|Writing|Calling|Waiting)\b/.test(text) ||
      /^\s*●\s+\[\d{2}:\d{2}:\d{2}\].*\brunning\s*$/.test(text)
    ) {
      return 'working';
    }
  }
  if (topRule < 0) {
    for (let y = rows - 1; y >= Math.max(0, rows - 22); y--) {
      const text = rowText(b, y, cols);
      if (/^\s*(?:Allow|Approve|Confirm|Do you want to|Needs you)\b/i.test(text) || /\[y\/n\]|\(y\/n\)/i.test(text)) {
        return 'blocked';
      }
    }
    return null;
  }
  return 'idle';
}

function hasExplicitUserStyle(cell) {
  return Boolean(cell && (cell.isFgRGB?.() || cell.isFgPalette?.() || cell.isBold?.()));
}

function sameTextStyle(a, b) {
  if (!a || !b) return false;
  return (
    Boolean(a.isBold?.()) === Boolean(b.isBold?.()) &&
    Boolean(a.isFgRGB?.()) === Boolean(b.isFgRGB?.()) &&
    Boolean(a.isFgPalette?.()) === Boolean(b.isFgPalette?.()) &&
    a.getFgColor?.() === b.getFgColor?.()
  );
}

function isNeutralExplicitBg(cell) {
  if (!cell) return null;
  if (cell.isBgRGB()) {
    const color = cell.getBgColor();
    const old = unpack(color);
    if (Math.max(...old) - Math.min(...old) <= 60) {
      return { mode: 'rgb', color };
    }
    return null;
  }
  if (cell.isBgPalette()) {
    const color = cell.getBgColor();
    if (color === 0 || color === 7 || color === 8 || color === 15 || (color >= 232 && color <= 255)) {
      return { mode: 'palette', color };
    }
  }
  return null;
}

function matchesExplicitBg(cell, spec) {
  if (!cell || !spec) return false;
  if (spec.mode === 'rgb') return Boolean(cell.isBgRGB() && cell.getBgColor() === spec.color);
  if (spec.mode === 'palette') return Boolean(cell.isBgPalette() && cell.getBgColor() === spec.color);
  return false;
}

function readInstalledLayoutFallback(appDir) {
  try {
    const layoutRaw = fs.readFileSync(path.join(appDir, 'layouts', 'ultra-herdr.json'), 'utf8');
    const layout = JSON.parse(layoutRaw);
    const rawTheme = layout?.theme;
    const themeName =
      typeof rawTheme === 'string'
        ? rawTheme
        : typeof rawTheme?.dark === 'string'
          ? rawTheme.dark
          : typeof rawTheme?.light === 'string'
            ? rawTheme.light
            : null;
    if (!themeName || !themeName.startsWith('ultra-')) return null;
    let themeJson = null;
    try {
      themeJson = JSON.parse(fs.readFileSync(path.join(appDir, 'themes', themeName + '.json'), 'utf8'));
    } catch {}
    return {
      v: 1,
      name: themeName,
      background: themeJson?.background ?? '#000000',
      foreground: themeName === 'ultra-pink' ? '#a82f67' : (themeJson?.foreground ?? '#edf2f4'),
      ansi: Array.isArray(themeJson?.ansi) ? themeJson.ansi : [],
    };
  } catch {
    return null;
  }
}

function serializeRawLine(line, cols) {
  if (!line) return '';
  let end = Math.min(cols, line.length);
  while (end > 0) {
    const c = line.getCell(end - 1);
    if (!c || (c.getWidth() !== 0 && (!c.getChars() || c.getChars() === ' ') && c.isAttributeDefault?.())) end--;
    else break;
  }
  let out = '';
  let last = '';
  for (let x = 0; x < end; x++) {
    const c = line.getCell(x);
    if (!c) continue;
    const w = c.getWidth();
    if (w <= 0) continue;
    if (x + w > cols) break;
    const vals = ['0'];
    if (c.isBold()) vals.push('1');
    if (c.isDim()) vals.push('2');
    if (c.isItalic()) vals.push('3');
    if (c.isUnderline()) vals.push('4');
    if (c.isInverse()) vals.push('7');
    if (c.isFgRGB()) {
      const f = unpack(c.getFgColor());
      vals.push('38', '2', String(f[0]), String(f[1]), String(f[2]));
    } else if (c.isFgPalette()) {
      vals.push('38', '5', String(c.getFgColor()));
    }
    if (c.isBgRGB()) {
      const bg = unpack(c.getBgColor());
      vals.push('48', '2', String(bg[0]), String(bg[1]), String(bg[2]));
    } else if (c.isBgPalette()) {
      vals.push('48', '5', String(c.getBgColor()));
    }
    const style = `\x1b[${vals.join(';')}m`;
    if (style !== last) {
      out += style;
      last = style;
    }
    out += cleanChars(c.getChars() || ' ');
  }
  return out + '\x1b[0m';
}

function serializeOverlay(b, cols, regions, ansiPalette, restoreRows = []) {
  if (!regions.length && !restoreRows.length) return '';
  // Wrap the overlay in DEC Synchronized Output (?2026h .. ?2026l) so the
  // host renderer never composites a half-erased line mid-stream.
  let out = '\x1b[?2026h\x1b7';
  for (const y of restoreRows) {
    const line = b.getLine(b.viewportY + y);
    out += `\x1b[${y + 1};1H\x1b[0m\x1b[2K${serializeRawLine(line, cols)}`;
  }
  for (const region of regions) {
    const { y } = region;
    const base = `\x1b[0;38;2;${region.fg.join(';')};48;2;${region.bg.join(';')}m`;
    out += `\x1b[${y + 1};1H${base}\x1b[2K`;
    if (region.blankRow) continue;
    const line = b.getLine(b.viewportY + y);
    if (!line) continue;
    let end = Math.min(cols, line.length);
    while (end > 0 && !(line.getCell(end - 1)?.getChars() ?? '').trim()) end--;
    let last = base;
    for (let x = 0; x < end; x++) {
      const c = line.getCell(x);
      if (!c) continue;
      const w = c.getWidth();
      if (w <= 0) continue;
      if (x + w > cols) break;
      let fg = region.fg;
      if (!region.forceFg) {
        if (c.isFgRGB()) {
          const custom = unpack(c.getFgColor());
          if (contrast(custom, region.bg) >= 5.2) fg = custom;
        } else if (c.isFgPalette()) {
          const custom = rgb(ansiPalette?.[c.getFgColor()]);
          if (custom && contrast(custom, region.bg) >= 5.2) fg = custom;
        }
      }
      const attrs = ['0'];
      if (c.isBold()) attrs.push('1');
      if (c.isItalic()) attrs.push('3');
      if (c.isUnderline()) attrs.push('4');
      const style = `\x1b[${attrs.join(';')};38;2;${fg.join(';')};48;2;${region.bg.join(';')}m`;
      if (style !== last) {
        out += style;
        last = style;
      }
      out += cleanChars(c.getChars() || ' ');
    }
  }
  return out + '\x1b[0m\x1b8\x1b[?2026l';
}

class ComposerColors {
  constructor({
    env = process.env,
    getProfile,
    homeDir = os.homedir(),
    allowLayoutFallback = true,
    windowsAgyStatusFallback,
    idleDebounceMs = AGY_IDLE_DEBOUNCE_MS,
  } = {}) {
    this.env = env;
    this.getProfile = getProfile;
    this.homeDir = homeDir;
    this.allowLayoutFallback = allowLayoutFallback;
    this.windowsAgyStatusFallback =
      windowsAgyStatusFallback ?? (!getProfile && process.platform === 'win32' && Boolean(env?.HC_TERMINAL_ID));
    this.idleDebounceMs = idleDebounceMs;
    this._agyIdleDueAt = 0;
    this.nextRead = 0;
    this.nextFallbackRead = 0;
    this.profile = null;
    this.fallbackProfile = null;
    this.prevCodexRows = [];
    this.prevCodexViewportY = 0;
    this.prevAgentRows = [];
    this.prevAgentViewportY = 0;
    this._selfMtime = (() => {
      try { return fs.statSync(__filename).mtimeMs; } catch { return 0; }
    })();
    this._nextSelfCheck = Date.now() + 2000;
    this._delegate = null;
  }

  _checkHotReload() {
    if (this.getProfile) return false;
    const now = Date.now();
    if (now < this._nextSelfCheck) return false;
    this._nextSelfCheck = now + 2000;
    let mtime = 0;
    try { mtime = fs.statSync(__filename).mtimeMs; } catch { return false; }
    if (!mtime || mtime === this._selfMtime) return false;
    try {
      delete require.cache[__filename];
      const { ComposerColors: Next } = require(__filename);
      const src = this._delegate ?? this;
      const next = new Next({ env: this.env, homeDir: this.homeDir, allowLayoutFallback: this.allowLayoutFallback });
      next.prevCodexRows = src.prevCodexRows ?? [];
      next.prevCodexViewportY = src.prevCodexViewportY ?? 0;
      next.prevAgentRows = src.prevAgentRows ?? [];
      next.prevAgentViewportY = src.prevAgentViewportY ?? 0;
      next._agyIdleDueAt = src._agyIdleDueAt ?? 0;
      this._delegate = next;
      this._selfMtime = mtime;
      return true;
    } catch {
      return false;
    }
  }

  readProfile() {
    if (this.getProfile) return this.getProfile();
    const id = this.env.HC_TERMINAL_ID;
    const validId = /^t[0-9a-z]+$/.test(id ?? '');
    if (!validId && !this.allowLayoutFallback) return null;
    const now = Date.now();
    if (now < this.nextRead) {
      if (validId && this.profile && this.profile.expires > now) return this.profile;
      return this.allowLayoutFallback ? this.fallbackProfile : null;
    }
    this.nextRead = now + 200;
    const appDir = path.join(this.homeDir, '.config/herdr-app');
    if (validId) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(appDir, '.ultra-terminal-colors', id + '.json'), 'utf8'));
        this.profile = p.v === 1 && p.terminal === id && p.expires > now ? p : null;
      } catch {
        this.profile = null;
      }
      if (this.profile) return this.profile;
    } else {
      this.profile = null;
    }
    if (!this.allowLayoutFallback) return null;
    if (now >= this.nextFallbackRead) {
      this.nextFallbackRead = now + 5000;
      this.fallbackProfile = readInstalledLayoutFallback(appDir) ?? {
        v: 1,
        name: 'ultra-ray',
        background: '#000000',
        foreground: '#edf2f4',
        ansi: [],
      };
    }
    return this.fallbackProfile;
  }

  changed() {
    const reloaded = this._checkHotReload();
    if (this._delegate) return reloaded || this._delegate.changed();
    if (this._agyIdleDueAt > 0 && Date.now() >= this._agyIdleDueAt) return true;
    const p = this.readProfile();
    const stamp = p ? JSON.stringify([p.name, p.background, p.foreground]) : '';
    if (stamp === this.stamp) return reloaded;
    this.stamp = stamp;
    return true;
  }

  async paint(terminal, write, footer, cols, childRows) {
    if (this._delegate) return this._delegate.paint(terminal, write, footer, cols, childRows);
    const p = this.readProfile();
    const comp = surface(p);
    const user = userSurface(p);
    if (!comp || !user) return false;
    if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(childRows) || childRows < 1) return false;
    const b = terminal.buffer.active;
    if (!footer) {
      for (let y = b.cursorY + 1; y < Math.min(childRows, b.cursorY + 9); y++) {
        const text = rowText(b, y, cols);
        if (/^\s*[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i.test(text)) {
          footer = { row: y };
          break;
        }
      }
    }
    if (!footer || !Number.isInteger(footer.row)) return false;
    const status = footer.row;
    if (status < 1 || status > childRows) return false;

    let prompt = -1;
    for (let y = status - 1; y >= Math.max(0, status - 32); y--) {
      const text = rowText(b, y, cols);
      if (!/^\s?› /.test(text)) continue;
      const markerCell = b.getLine(b.viewportY + y)?.getCell(text.indexOf('›'));
      // Submitted history prompts in Codex carry BOLD+DIM on `›`; live composer never does.
      if (markerCell?.isBold?.() && markerCell?.isDim?.()) continue;
      let interruptedByTranscript = false;
      for (let r = y + 1; r < status; r++) {
        const between = rowText(b, r, cols);
        if (/^\s*(?:• |✻ |⏺ |Working\b|Thinking\b|Waiting\b|Worked for\b|╭─|├─|╰─)/.test(between)) {
          interruptedByTranscript = true;
          break;
        }
      }
      if (!interruptedByTranscript) {
        prompt = y;
      }
      break;
    }

    const hasLiveComposer = prompt >= 0 && b.cursorY >= prompt && b.cursorY < status;
    let start = prompt;
    if (prompt >= 0 && prompt > 0 && !rowText(b, prompt - 1, cols).trim()) start--;
    const historyLimit = prompt >= 0 ? start : status;

    const regions = [];
    const seenRows = new Set();
    const nextRows = [];
    const pushRegion = (y, style, { blankRow = false } = {}) => {
      if (y < 0 || y >= status || seenRows.has(y)) return;
      seenRows.add(y);
      nextRows.push(y);
      regions.push({ y, bg: style.bg, fg: style.fg, blankRow });
    };

    const isCodexPromptRow = y => {
      if (y < 0 || y >= historyLimit || y === b.cursorY) return false;
      const line = b.getLine(b.viewportY + y);
      const text = rowText(b, y, cols);
      if (!line || !/^\s?› \S/.test(text)) return false;
      const cell = line.getCell(text.indexOf('›'));
      if (!cell || cell.isInverse()) return false;
      if (isNeutralExplicitBg(cell)) return true;
      return (
        Boolean(cell.isBgDefault?.() ?? !cell.isBgRGB()) &&
        Boolean(cell.isBold?.() && cell.isDim?.()) &&
        (y === 0 || !rowText(b, y - 1, cols).trim())
      );
    };

    // Paint submitted user prompts above the composer as full-width 3+ row padded cards
    // matching the bottom composer's height, even while Codex is streaming.
    for (let y = 0; y < historyLimit; y++) {
      if (!isCodexPromptRow(y)) continue;
      const line = b.getLine(b.viewportY + y);
      const text = rowText(b, y, cols);
      const cell = line.getCell(text.indexOf('›'));
      const explicitBg = isNeutralExplicitBg(cell);

      if (
        y > 0 &&
        y - 1 !== b.cursorY &&
        !rowText(b, y - 1, cols).trim() &&
        !seenRows.has(y - 1) &&
        !seenRows.has(y - 2)
      ) {
        const prevCell = b.getLine(b.viewportY + y - 1)?.getCell(0);
        const hasPrevText = Boolean(rowText(b, y - 1, cols).trim());
        if (!hasPrevText && (!explicitBg || !prevCell || matchesExplicitBg(prevCell, explicitBg) || !(prevCell.isBgRGB() || prevCell.isBgPalette()))) {
          pushRegion(y - 1, user, { blankRow: true });
        }
      }

      pushRegion(y, user);

      if (explicitBg) {
        while (y + 1 < historyLimit && y + 1 !== b.cursorY) {
          const nextCell = b.getLine(b.viewportY + y + 1)?.getCell(0);
          if (!matchesExplicitBg(nextCell, explicitBg)) break;
          pushRegion(++y, user);
        }
      } else {
        while (y + 1 < historyLimit && y + 1 !== b.cursorY) {
          const nextText = rowText(b, y + 1, cols);
          const nextCell = b.getLine(b.viewportY + y + 1)?.getCell(0);
          if (!/^  \S/.test(nextText) || /^\s*[…⋮•▸✻⏺╭├╰]/.test(nextText)) break;
          if (nextCell && (nextCell.isBgRGB() || nextCell.isBgPalette())) break;
          pushRegion(++y, user);
        }
      }

      // Only add a trailing blank padding row if `explicitBg` did not already include one.
      if (
        Boolean(rowText(b, y, cols).trim()) &&
        y + 1 < historyLimit &&
        y + 1 !== b.cursorY &&
        !rowText(b, y + 1, cols).trim() &&
        !isCodexPromptRow(y + 2)
      ) {
        pushRegion(++y, user, { blankRow: true });
      }
    }

    // Dialogs and menus move the cursor out of the bottom composer; only paint the
    // live input box while it actively holds Codex's cursor.
    if (hasLiveComposer) {
      for (let y = start; y < status; y++) pushRegion(y, comp);
    }

    const delta = b.viewportY - this.prevCodexViewportY;
    const restoreRows = [];
    for (const oldY of this.prevCodexRows) {
      const shiftedY = oldY - delta;
      if (shiftedY >= 0 && shiftedY < status && !seenRows.has(shiftedY)) {
        restoreRows.push(shiftedY);
      }
    }
    this.prevCodexRows = nextRows;
    this.prevCodexViewportY = b.viewportY;

    if (!regions.length && !restoreRows.length) return false;
    regions.sort((a, bRow) => a.y - bRow.y);
    restoreRows.sort((a, bRow) => a - bRow);
    const out = serializeOverlay(b, cols, regions, p.ansi, restoreRows);
    if (!out) return false;
    await write(out);
    return true;
  }

  async paintAgent(terminal, write, cols, rows, kind) {
    if (this._delegate) return this._delegate.paintAgent(terminal, write, cols, rows, kind);
    const p = this.readProfile();
    const resolved = resolveThemeSurfaces(p);
    if (!resolved) return false;
    const comp = resolved.composer;
    const user = resolved.user;
    if (!Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 2) return false;
    const b = terminal?.buffer?.active;
    if (!b || b.type === 'alternate') return false;

    const isClaude = kind === 'claude';
    const isAgy = kind === 'agy';
    if (!isClaude && !isAgy) return false;

    if (isAgy && this.windowsAgyStatusFallback) {
      ensureOsc7501Observer(terminal);
    }

    const composerPromptRe = isClaude ? /^\s*❯(?:[\s\u00a0]|$)/ : /^\s*>(?:\s|$)/;

    // 1. Locate bottom live composer box sandwiched between two horizontal divider rules.
    let topRule = -1;
    let botRule = -1;
    const scanFloor = Math.max(1, rows - 26);
    for (let y = rows - 1; y >= scanFloor; y--) {
      if (!isRuleRow(rowText(b, y, cols))) continue;
      for (let top = y - 1; top >= Math.max(0, y - 15); top--) {
        if (!isRuleRow(rowText(b, top, cols))) continue;
        if (top + 1 < y && composerPromptRe.test(rowText(b, top + 1, cols))) {
          let validInterior = true;
          for (let mid = top + 1; mid < y; mid++) {
            if (isRuleRow(rowText(b, mid, cols))) {
              validInterior = false;
              break;
            }
          }
          if (validInterior) {
            topRule = top;
            botRule = y;
            break;
          }
        }
      }
      if (topRule >= 0) break;
    }

    const historyLimit = topRule >= 0 ? topRule : rows;
    const regions = [];
    const seenRows = new Set();
    const nextAgentRows = [];
    const pushRegion = (y, style, { blankRow = false } = {}) => {
      if (y < 0 || y >= rows || seenRows.has(y)) return;
      seenRows.add(y);
      nextAgentRows.push(y);
      regions.push({
        y,
        bg: style.bg,
        fg: style.fg,
        blankRow,
      });
    };

    const isAgySubmittedStart = y => {
      if (y <= 0 || y >= historyLimit || y === b.cursorY) return false;
      if (!isRuleRow(rowText(b, y - 1, cols))) return false;
      if (!/^> \S/.test(rowText(b, y, cols))) return false;
      for (let probe = y + 1; probe < Math.min(historyLimit, y + 8); probe++) {
        const pt = rowText(b, probe, cols);
        if (!pt.trim()) break;
        if (isRuleRow(pt)) return false;
      }
      return true;
    };

    const isClaudeSubmittedStart = y => {
      if (y < 0 || y >= historyLimit || y === b.cursorY) return false;
      if (y > 0 && rowText(b, y - 1, cols).trim()) return false;
      const text = rowText(b, y, cols);
      if (!/^\s?❯[\s\u00a0]+\S/.test(text)) return false;
      const line = b.getLine(b.viewportY + y);
      const cell = line?.getCell(text.indexOf('❯'));
      return Boolean(cell && !cell.isInverse());
    };

    // 2. Paint submitted user messages as full-width, 3+ row padded cards matching the
    // bottom input box height (top padding row + all user lines/paragraphs/attachments + bottom padding row).
    for (let y = 0; y < historyLimit; y++) {
      if (y === b.cursorY) continue;
      const text = rowText(b, y, cols);
      const line = b.getLine(b.viewportY + y);
      if (!line) continue;

      if (isAgy) {
        if (!isAgySubmittedStart(y)) continue;
        const anchorCell = line.getCell(2);
        const styledAnchor = hasExplicitUserStyle(anchorCell);

        // Replace AGY's half-width 60-dash top rule with a clean full-width top padding row.
        if (!seenRows.has(y - 1) && !seenRows.has(y - 2)) {
          pushRegion(y - 1, user, { blankRow: true });
        }
        pushRegion(y, user);

        while (y + 1 < historyLimit && y + 1 !== b.cursorY) {
          const nextText = rowText(b, y + 1, cols);
          const nextLine = b.getLine(b.viewportY + y + 1);
          if (nextText.trim()) {
            if (isRuleRow(nextText) || /^[○●▸•✻⏺╭├╰]/.test(nextText) || !/^  \S/.test(nextText) || /^\s*[╭├╰]/.test(nextText)) {
              break;
            }
            const isAttachmentRow = /^  [▸▾]\s*📎/.test(nextText);
            if (styledAnchor && !isAttachmentRow && !sameTextStyle(anchorCell, nextLine?.getCell(2))) {
              break;
            }
            pushRegion(++y, user);
            continue;
          }
          // Multi-paragraph Shift+Enter continuation inside the same user message:
          // AGY styles every user paragraph cell with bold + user accent foreground (#8ab4f8),
          // whereas assistant paragraphs use unbolded prose foreground (#e8eaed).
          const afterBlankLine = b.getLine(b.viewportY + y + 2);
          const afterBlankText = rowText(b, y + 2, cols);
          if (
            styledAnchor &&
            y + 2 < historyLimit &&
            y + 2 !== b.cursorY &&
            !isRuleRow(afterBlankText) &&
            /^  \S/.test(afterBlankText) &&
            sameTextStyle(anchorCell, afterBlankLine?.getCell(2))
          ) {
            pushRegion(y + 1, user, { blankRow: true });
            pushRegion(y + 2, user);
            y += 2;
            continue;
          }
          break;
        }

        // Paint the trailing blank row directly under the user message as a bottom padding row,
        // unless another user card starts immediately after without a dark separator row.
        if (
          y + 1 < historyLimit &&
          y + 1 !== b.cursorY &&
          !rowText(b, y + 1, cols).trim() &&
          !isAgySubmittedStart(y + 3)
        ) {
          pushRegion(++y, user, { blankRow: true });
        }
      } else if (isClaude) {
        if (!isClaudeSubmittedStart(y)) continue;
        const markerIdx = text.indexOf('❯');
        const cell = line.getCell(markerIdx);
        const explicitBg = isNeutralExplicitBg(cell);

        if (
          y > 0 &&
          y - 1 !== b.cursorY &&
          !rowText(b, y - 1, cols).trim() &&
          !seenRows.has(y - 1) &&
          !seenRows.has(y - 2)
        ) {
          pushRegion(y - 1, user, { blankRow: true });
        }

        pushRegion(y, user);
        if (explicitBg) {
          while (y + 1 < historyLimit && y + 1 !== b.cursorY) {
            const nextCell = b.getLine(b.viewportY + y + 1)?.getCell(0);
            if (!matchesExplicitBg(nextCell, explicitBg)) break;
            pushRegion(++y, user);
          }
        } else {
          while (y + 1 < historyLimit && y + 1 !== b.cursorY) {
            const nextText = rowText(b, y + 1, cols);
            if (nextText.trim()) {
              if (isRuleRow(nextText) || /^\s*[⏺✻⎿∷╭├╰•●]/.test(nextText) || !/^  \S/.test(nextText)) break;
              pushRegion(++y, user);
              continue;
            }
            if (
              y + 2 < historyLimit &&
              y + 2 !== b.cursorY &&
              !isRuleRow(rowText(b, y + 2, cols)) &&
              /^  [^ \t⏺✻⎿∷╭├╰•●│─]/.test(rowText(b, y + 2, cols))
            ) {
              pushRegion(y + 1, user, { blankRow: true });
              pushRegion(y + 2, user);
              y += 2;
              continue;
            }
            break;
          }
        }

        if (
          y + 1 < historyLimit &&
          y + 1 !== b.cursorY &&
          !rowText(b, y + 1, cols).trim() &&
          !isClaudeSubmittedStart(y + 2)
        ) {
          pushRegion(++y, user, { blankRow: true });
        }
      }
    }

    // 3. Paint a full-width, 3+ row padded input box identical to Codex's composer:
    // topRule and botRule become clean solid padding rows (`blankRow: true`, no crooked `────` glyphs).
    if (topRule >= 0 && botRule > topRule + 1) {
      pushRegion(topRule, comp, { blankRow: true });
      for (let y = topRule + 1; y < botRule; y++) pushRegion(y, comp);
      pushRegion(botRule, comp, { blankRow: true });
    }

    // 4. Clean up any viewport row previously painted as a card/composer row that shifted or vacated.
    const delta = b.viewportY - this.prevAgentViewportY;
    const restoreRows = [];
    for (const oldY of this.prevAgentRows) {
      const shiftedY = oldY - delta;
      if (shiftedY >= 0 && shiftedY < rows && !seenRows.has(shiftedY)) {
        restoreRows.push(shiftedY);
      }
    }
    this.prevAgentRows = nextAgentRows;
    this.prevAgentViewportY = b.viewportY;

    let synthOsc = '';
    if (isAgy && this.windowsAgyStatusFallback) {
      if (terminal.__ultraNativeOsc7501) {
        terminal.__ultraSynthIdleDueAt = 0;
        this._agyIdleDueAt = 0;
      } else {
        const detected = detectLegacyAgyState(b, topRule, historyLimit, rows, cols);
        const prevSent = terminal.__ultraSynthOsc7501Sent ?? null;
        const now = Date.now();
        if (detected === 'working' || detected === 'blocked') {
          terminal.__ultraSynthIdleDueAt = 0;
          this._agyIdleDueAt = 0;
          if (prevSent !== detected) {
            terminal.__ultraSynthOsc7501Sent = detected;
            synthOsc = `\x1b]7501;state=${detected}:app=antigravity\x1b\\`;
          }
        } else if (detected === 'idle') {
          if (prevSent === null) {
            terminal.__ultraSynthIdleDueAt = 0;
            this._agyIdleDueAt = 0;
            terminal.__ultraSynthOsc7501Sent = 'idle';
            synthOsc = '\x1b]7501;state=idle:app=antigravity\x1b\\';
          } else if (prevSent === 'working' || prevSent === 'blocked') {
            if (!terminal.__ultraSynthIdleDueAt) {
              terminal.__ultraSynthIdleDueAt = now + this.idleDebounceMs;
            }
            this._agyIdleDueAt = terminal.__ultraSynthIdleDueAt;
            if (now >= terminal.__ultraSynthIdleDueAt) {
              terminal.__ultraSynthIdleDueAt = 0;
              this._agyIdleDueAt = 0;
              terminal.__ultraSynthOsc7501Sent = 'idle';
              synthOsc = '\x1b]7501;state=idle:app=antigravity\x1b\\';
            }
          } else {
            terminal.__ultraSynthIdleDueAt = 0;
            this._agyIdleDueAt = 0;
          }
        }
      }
    }

    if (!regions.length && !restoreRows.length) {
      if (!synthOsc) return false;
      await write(synthOsc);
      return true;
    }
    regions.sort((a, bRow) => a.y - bRow.y);
    restoreRows.sort((a, bRow) => a - bRow);
    const out = serializeOverlay(b, cols, regions, p.ansi, restoreRows);
    if (!out && !synthOsc) return false;
    await write(synthOsc + out);
    return true;
  }
}

module.exports = {
  ComposerColors,
  THEME_SURFACES,
  resolveThemeSurfaces,
  serializeRawLine,
  surface,
  userSurface,
  contrast,
};
