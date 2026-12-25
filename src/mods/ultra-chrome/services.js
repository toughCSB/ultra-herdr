// The one tools command host owns these timers even when the footer is hidden.
import {currentTheme} from "./nova.js";
import {theme, shared, setShared, panes, exec, appHome, notify} from "herdr";
import * as herdr from "herdr";

export function startServices(cx) {
    if (herdr.checking?.()) return;
    const state = {};
    cx.timer.every(30000, cx => syncTerminalColors(state, cx, true));
    let active = null;
    const tick = (cx) => {
      if (active && Date.now() - active.started < 35000) {
        state.rescanPending = true;
        return;
      }
      state.rescanPending = false;
      const addresses = [...new Set(panes().map(p => p.terminal).filter(id => id && !id.includes('/')))];
      if (!addresses.length) return;
      const attempt = { started: Date.now() }; active = attempt;
      cx.spawn(async (cx) => {
        let changed = false;
        try {
          const r = await exec('node', [appHome() + '/mods/ultra-chrome/recovery.mjs', JSON.stringify({ addresses })], { timeout: 25000 });
          if (active !== attempt) return;
          const result = JSON.parse(r.stdout);
          if (!Array.isArray(result.events) || !Array.isArray(result.errors)) throw new Error('대화 복구 응답 형식 오류');
          const value = { events: result.events, errors: result.errors, observations: result.observations ?? [] };
          const previous = shared('ultra.recovery.status');
          if (JSON.stringify(previous) !== JSON.stringify(value)) {
            setShared('ultra.recovery.status', value);
            changed = true;
            if (value.errors.length) notify({ title: '대화 복구 확인 필요', body: value.errors.map(e => `${e.address ?? ''}: ${e.message}`).join('\n'), level: 'warning' });
          }
        } catch (error) {
          if (active === attempt) {
            const next = { events: [], errors: [{ message: String(error.message ?? error) }] };
            if (JSON.stringify(shared('ultra.recovery.status')) !== JSON.stringify(next)) {
              setShared('ultra.recovery.status', next);
              changed = true;
            }
          }
        } finally {
          if (active === attempt) {
            active = null;
            if (changed) cx.notify();
            if (state.rescanPending) {
              state.rescanPending = false;
              state.scheduleScan(cx);
            }
          }
        }
      });
    };
    state.scheduleScan = (cx) => {
      if (state.scanTimerQueued) return;
      if (typeof cx.timer?.after === 'function') {
        state.scanTimerQueued = true;
        cx.timer.after(250, (cx) => {
          state.scanTimerQueued = false;
          tick(cx);
        });
      } else {
        tick(cx);
      }
    };
    cx.timer.every(15000, tick);
    tick(cx);
    return state;
}

export function syncCodexTasks(state, cx) {
    if (herdr.checking?.() || !state?.scheduleScan) return;
    const stamp = herdr.terminals()
      .filter(t => t.state === 'live' && t.address && !t.address.includes('/') && String(t.status?.app ?? '').toLowerCase() === 'codex')
      .map(t => `${t.address}:${typeof t.status === 'string' ? t.status : t.status?.state ?? ''}:${t.status_ms ?? 0}`)
      .sort()
      .join('|');
    if (state.codexStamp === undefined) {
      state.codexStamp = stamp;
      return;
    }
    if (stamp !== state.codexStamp) {
      state.codexStamp = stamp;
      state.scheduleScan(cx);
    }
}

const COLORED_AGENT_APPS = new Set(['codex', 'claude-code', 'claude', 'antigravity', 'agy', 'omo', 'opencode']);

export function syncTerminalColors(state, cx, refresh = false, name = currentTheme()) {
    if (herdr.checking?.()) return;
    const t = theme();
    const request = { name, background: t.background, foreground: name === 'ultra-pink' ? '#a82f67' : t.foreground,
      addresses: [...new Set([...panes().map(p => p.terminal), ...herdr.terminals().filter(t => COLORED_AGENT_APPS.has(String(t.status?.app ?? '').toLowerCase())).map(t => t.address)].filter(Boolean))].sort() };
    const stamp = JSON.stringify(request);
    if (state.colorsBusy || Date.now() < (state.colorsRetryAt ?? 0) || (!refresh && stamp === state.colorsStamp)) return;
    state.colorsBusy = true;
    cx.spawn(async cx => {
      let receipt = {name, unconfirmed:true};
      try {
        const result = await exec('node', [appHome() + '/mods/ultra-chrome/theme-state.mjs', stamp], { timeout: 15000 });
        const summary = JSON.parse(result.stdout);
        const counts = [summary.written, summary.protected, summary.failed, summary.skipped];
        if (!counts.every(n => Number.isInteger(n) && n >= 0) ||
            (result.code !== 0 && !summary.failed) ||
            counts.reduce((sum,n) => sum+n, 0) !== request.addresses.length) throw new Error('Invalid palette receipt');
        receipt = {name, written:summary.written, protected:summary.protected, failed:summary.failed, skipped:summary.skipped};
        if (result.code !== 0 || summary.failed) throw new Error('Terminal color sync incomplete');
        state.colorsStamp = stamp;
        const cachedMenu = shared("new-menu.agents");
        if (cachedMenu && typeof cachedMenu === "object") {
          const stale = Object.values(cachedMenu).some(list =>
            Array.isArray(list) && list.some(a =>
              a?.installed && (a.key === "antigravity" || a.key === "claude") &&
              !a.run?.some?.(part => String(part).includes("agent-colors-host.cjs"))
            )
          );
          if (stale) setShared("new-menu.agents", null);
        }
      } catch (error) {
        state.colorsStamp = null;
        state.colorsRetryAt = Date.now() + 10000;
        console.log('ultra terminal colors:', String(error));
      } finally {
        state.colorsBusy = false;
        const last = shared("ultra.colors.last");
        if (Object.keys(receipt).some(key => last?.[key] !== receipt[key])) {
          setShared("ultra.colors.last", receipt);
          cx.notify();
        }
      }
    });
  }
