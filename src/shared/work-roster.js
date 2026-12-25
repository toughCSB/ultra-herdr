import {resolveArchive} from "./archive-state.js";
import {attentionAgents,observeAttention,taskProof} from "./attention-state.js";

export const RANK = Object.freeze({blocked:4, working:3, done:2, idle:1, unknown:0});
// Only requests for input and live work override pins and recent activity.
export const workPriority = rank => rank>=RANK.working ? rank : 0;
export function statusOf(rows) {
  return rows.reduce((best,a)=>(RANK[a.status]??0)>(RANK[best]??0)?a.status:best,null);
}

// Use event time, never render, hover or focus time. A single tab can contain
// several agents, so a tab-wide timestamp is only safe for a lone pane.
export function recentWork(projects, agents, terminals, panes = []) {
  const live = new Map(terminals.map(t => [t.address, t]));
  const tabs = new Map(), tabSpace = new Map(), machine = new Map(), bySpace = new Map(), byAgent = new Map(), byTerminal = new Map();
  for (const s of projects) {
    machine.set(s.id, s.machine ?? "");
    for (const tab of s.tabs ?? []) {
      tabSpace.set(tab.id, s.id);
      if (tab.panes === 1) tabs.set(tab.id, tab);
    }
  }
  const time = n => Number.isFinite(n) && n > 0 ? n : 0;
  const agentSpaces = new Set();
  for (const a of agents) {
    const t = live.get(a.address), tab = tabs.get(a.tab);
    const task = providerKey(a) === "codex" ? taskProof(t) : null;
    const last = time(a.since) || time(t?.status_ms) || time(tab?.changed_at);
    const active = a.status === "working" || a.status === "blocked";
    const turn = Math.max(time(task?.startedAt), time(task?.completedAt));
    const at = active ? Math.max(last, turn, time(tab?.working_since)) : turn || last;
    byAgent.set(a.address, at);
    byTerminal.set(a.address, at);
    agentSpaces.add(a.space);
    bySpace.set(a.space, Math.max(at, bySpace.get(a.space) ?? 0));
  }
  for (const t of terminals) {
    if (!byTerminal.has(t.address)) {
      byTerminal.set(t.address, time(t.status_ms) || time(t.created_ms));
    }
  }
  for (const p of panes) {
    if (!p?.tab || !p?.terminal) continue;
    const spaceId = tabSpace.get(p.tab);
    if (!spaceId || agentSpaces.has(spaceId)) continue;
    const at = byTerminal.get(p.terminal) ?? 0;
    bySpace.set(spaceId, Math.max(at, bySpace.get(spaceId) ?? 0));
  }
  return {
    agent: address => byAgent.get(address) ?? 0,
    terminal: address => byTerminal.get(address) ?? byAgent.get(address) ?? 0,
    space: id => bySpace.get(id) ?? 0,
    deviceOrder(left, right) {
      const a=machine.get(left) ?? "", b=machine.get(right) ?? "";
      return a < b ? -1 : a > b ? 1 : 0;
    },
  };
}

// Labels are presentation only. Never rewrite a machine address or Core app ID.
export function machineLabel(machine, local) {
  if (!machine) return local;
  switch (machine.toLowerCase()) {
    case "mac": return "Mac";
    case "home": return "HOME";
    case "sv": return "SV";
    default: return machine;
  }
}
export function providerKey(agent) {
  const key=(agent.app || agent.program?.key || "").toLowerCase();
  return key==="claude-code" ? "claude" : key==="antigravity" ? "agy" : key;
}

export function projectView(spaces, archive) {
  const {bySpace,history}=resolveArchive(spaces,archive);
  const archived=new Set(spaces.filter(s=>bySpace.get(s.id)?.archived).map(s=>s.id));
  return {bySpace, history, archived, openSpaces:spaces.filter(s=>!archived.has(s.id))};
}

// One snapshot per view. Only the observer publishes state or acknowledges a result.
// Search and archive need all rows, including those hidden from the everyday list.
export function workView({spaces,agents,terminals,panes,focus,archive,attention},observe=false) {
  const projects=projectView(spaces,archive);
  const roster=workRoster(agents,terminals,panes);
  const observation=observe ? observeAttention(attention,roster.agents,terminals,focus,archive) : null;
  const rows=observation?.agents ?? attentionAgents(roster.agents,terminals,attention,archive,focus);
  const visible=rows.filter(a=>!projects.archived.has(a.space));
  return {...projects, rows, visible, branch:roster.branch, observation};
}

// Data belongs to one render or archive poll. Never keep an old pane alive
// by reusing the previous roster when a machine disconnects.
export function workRoster(agents, terminals, panes) {
  const live = new Map(), visible = new Set();
  for (const t of terminals) if (t.state === "live") live.set(t.address, t);
  for (const p of panes) if (p.pane && p.terminal && live.has(p.terminal)) visible.add(p.terminal);

  const listed = new Set();
  const rows = agents.filter(a => {
    if (!visible.has(a.address) || listed.has(a.address)) return false;
    listed.add(a.address);
    return true;
  });

  // Only Agents and the picker need child panes. Stop at other main rows,
  // including archived ones, and skip through helpers without panes.
  let children;
  function branch(address) {
    if (!children) {
      children = new Map();
      for (const t of live.values()) {
        if (!t.parent) continue;
        if (!children.has(t.parent)) children.set(t.parent, []);
        children.get(t.parent).push(t);
      }
    }
    if (!children.has(address)) return [];
    const seen = new Set([address]), result = [];
    function direct(parent) {
      const kids = [], stack = [...(children.get(parent) ?? [])].reverse();
      while (stack.length) {
        const k = stack.pop();
        if (seen.has(k.address) || listed.has(k.address)) continue;
        seen.add(k.address);
        if (visible.has(k.address)) kids.push(k);
        else {
          const next = children.get(k.address) ?? [];
          for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
        }
      }
      return kids;
    }
    const levels = [{ kids: direct(address), index: 0, lead: [] }];
    while (levels.length) {
      const level = levels[levels.length - 1];
      if (level.index >= level.kids.length) { levels.pop(); continue; }
      const t = level.kids[level.index++], last = level.index === level.kids.length;
      result.push({ t, lines: [...level.lead, last ? "└" : "├"] });
      if (children.has(t.address)) levels.push({ kids: direct(t.address), index: 0, lead: [...level.lead, last ? "" : "│"] });
    }
    return result;
  }
  return { agents: rows, branch };
}
