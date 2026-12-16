import * as app from "herdr";

export const AGENT_PIN_LABEL = "ultra.agent.pin";
const MIGRATED_KEY = "pins.migrated.v1";
const OPTIMISTIC_TTL_MS = 5000;

const machineOf = addr => typeof addr === "string" && addr.includes("/") ? addr.split("/")[0] : "";

function parseList(raw) {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? [...new Set(parsed.filter(x => typeof x === "string" && x))] : [];
  } catch {
    return [];
  }
}

export function parseAgentPin(terminal) {
  const raw = terminal?.labels?.[AGENT_PIN_LABEL];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.v === 1 && parsed.created === terminal.created_ms && Number.isFinite(parsed.at) ? parsed : null;
  } catch {
    return null;
  }
}

export function encodeAgentPin(terminal, at = Date.now()) {
  return {v: 1, created: terminal.created_ms, at};
}

export function defaultWriteAgentPin(address, value) {
  const arg = value ? `${AGENT_PIN_LABEL}=${JSON.stringify(value)}` : `${AGENT_PIN_LABEL}=`;
  return app.hc(["label", address, arg]);
}

function matchesPin(got, want) {
  if (want === null) return !got;
  return Boolean(got && got.at === want.at && got.created === want.created);
}

export class AgentPinService {
  constructor(write = defaultWriteAgentPin, storage = globalThis.localStorage) {
    this.write = write;
    this.storage = storage ?? {getItem: () => null, setItem: () => {}};
    this.pending = new Map();
    this.written = new Map();
    this.active = new Set();
    this.seenRemote = new Set();
    this.migrated = new Set();
    this.legacy = this.storage.getItem(MIGRATED_KEY) === "1" ? [] : parseList(this.storage.getItem("pins"));
  }

  sync(cx, terminals, currentPins = []) {
    const now = Date.now();
    const list = Array.isArray(terminals) ? terminals : [];
    const heard = new Set(list.map(t => machineOf(t.address)));
    const live = new Map();
    const remote = new Map();
    for (const t of list) {
      if (t.state !== "live") continue;
      live.set(t.address, t);
      const pin = parseAgentPin(t);
      if (pin) {
        remote.set(t.address, pin);
        this.seenRemote.add(t.address);
      }
    }

    for (const [address, want] of this.pending) {
      const t = live.get(address);
      if (!t || (want && t.created_ms !== want.created) || matchesPin(remote.get(address), want)) {
        this.pending.delete(address);
      }
    }

    for (const [address, entry] of this.written) {
      const t = live.get(address);
      if (!t || (entry.value && t.created_ms !== entry.value.created)
          || matchesPin(remote.get(address), entry.value)
          || now - entry.at >= OPTIMISTIC_TTL_MS) {
        this.written.delete(address);
      }
    }

    if (!app.checking?.() && this.legacy.length) {
      this.legacy.forEach((address, idx) => {
        if (this.migrated.has(address)) return;
        const t = live.get(address);
        if (t) {
          if (!remote.has(address) && !this.pending.has(address) && !this.written.has(address)) {
            this.pending.set(address, encodeAgentPin(t, now + idx));
          }
          this.migrated.add(address);
        } else if (heard.has(machineOf(address))) {
          this.migrated.add(address);
        }
      });
      if (this.legacy.every(address => this.migrated.has(address))) {
        this.storage.setItem(MIGRATED_KEY, "1");
        this.legacy = [];
      }
    }

    if (this.pending.size && !app.checking?.()) this.flush(cx, list);

    const syncedEntries = [];
    const seenAddresses = new Set();
    const effective = address =>
      this.pending.has(address) ? this.pending.get(address)
        : this.written.has(address) ? this.written.get(address).value
        : remote.get(address) ?? null;

    const candidates = new Set([...remote.keys(), ...this.pending.keys(), ...this.written.keys()]);
    for (const address of candidates) {
      if (!live.has(address)) continue;
      const pin = effective(address);
      if (!pin) continue;
      syncedEntries.push({address, at: pin.at});
      seenAddresses.add(address);
    }
    syncedEntries.sort((a, b) => a.at - b.at || a.address.localeCompare(b.address));

    const out = syncedEntries.map(e => e.address);
    for (const address of currentPins) {
      if (seenAddresses.has(address)) continue;
      if (this.pending.has(address) || this.written.has(address) || this.seenRemote.has(address) || this.migrated.has(address)) continue;
      if (!heard.has(machineOf(address)) || live.has(address)) out.push(address);
    }
    return out;
  }

  toggle(cx, address, terminals, currentPins = []) {
    const list = Array.isArray(terminals) ? terminals : [];
    const isPinned = currentPins.includes(address);
    const t = list.find(item => item.address === address && item.state === "live");
    if (t) {
      this.written.delete(address);
      this.pending.set(address, isPinned ? null : encodeAgentPin(t, Date.now()));
      this.seenRemote.add(address);
      if (!app.checking?.()) this.flush(cx, list);
      return this.sync(cx, list, currentPins);
    }
    return isPinned ? currentPins.filter(p => p !== address) : [...currentPins, address];
  }

  flush(cx, terminals) {
    if (!cx?.spawn) return;
    for (const address of this.pending.keys()) {
      const live = terminals.find(t => t.address === address);
      if (!live || live.state !== "live") {
        this.pending.delete(address);
        continue;
      }
      if (this.active.has(address)) continue;
      this.active.add(address);
      cx.spawn(async () => {
        try {
          while (this.pending.has(address)) {
            const value = this.pending.get(address);
            const result = await this.write(address, value);
            if (!result || result.code !== 0) break;
            if (this.pending.get(address) === value) {
              this.pending.delete(address);
              this.written.set(address, {value, at: Date.now()});
            }
          }
        } catch {}
        finally {
          this.active.delete(address);
        }
      });
    }
  }
}
