// This catalog is display-only. Never pass a discovered native entry to a sync operation.
const agents = {codex: "Codex", claude: "Claude"};
const lower = x => String(x ?? "").toLowerCase();
const nativeKinds = ["agents", "mcp", "hooks", "extras"];
// Keep the existing inventory format, including for a peer still on 1.5.2.
// Directory-only categories do not depend on the JSON settings.
const settingsSources = new Map([
  [".codex/config.toml", ["Codex", ["agents","mcp","hooks"]]],
  [".codex/hooks.json", ["Codex", ["hooks"]]],
  ...[".claude.json",".claude/settings.json",".claude/settings.local.json"]
    .map(path => [path, ["Claude", ["mcp","hooks"]]]),
]);

export function catalog(native, raw, skills, filter) {
  const byKind = { skills: [], agents: [], mcp: [], plugins: [], hooks: [], extras: [] };
  const unavailable = new Set(), pending = new Set(), messages = [];
  const matches = name => !filter || name === filter;
  const ps = raw?.pending ?? [];
  function status(key, available) {
    const name = key === "list" ? "skills" : key;
    if (raw?.errors?.[key]) unavailable.add(name);
    else if (!available && (!raw || ps.includes(key))) pending.add(name);
    else if (!available) unavailable.add(name);
  }
  status("list", Array.isArray(raw?.list));
  for (const skill of skills) {
    if (skill.kind !== "skills" || skill.scope !== "global" || skill.disabled || skill.notice) continue;
    const rel = skill.rel.replaceAll("\\", "/");
    const agent = agents[rel.split("/")[0]] || "공용";
    if (agent === "공용" || matches(agent))
      byKind.skills.push({agent, name: skill.label, sources:[rel], skill});
  }
  const issues = new Map();
  if (!native || native.error || !Array.isArray(native.failures)) {
    for (const k of nativeKinds) (native ? unavailable : pending).add(k);
    if (native) for (const k of nativeKinds) issues.set(k, [native.error || "설치 목록 조회 실패"]);
  } else {
    for (const path of native.failures) {
      const [agent, kinds] = settingsSources.get(path) ?? [null, nativeKinds];
      if (agent && !matches(agent)) continue;
      for (const k of kinds) {
        unavailable.add(k);
        if (!issues.has(k)) issues.set(k, []);
        issues.get(k).push("설정 확인 필요 · " + path);
      }
    }
  }
  for (const row of native?.items ?? [])
    if (matches(row.agent) && Object.hasOwn(byKind, row.kind)) byKind[row.kind].push(row);

  const hosts = raw?.plugins?.hosts;
  status("plugins", Array.isArray(hosts));
  if (Array.isArray(hosts)) {
    for (const [key,agent] of Object.entries(agents)) {
      if (!matches(agent)) continue;
      const host = hosts.find(h => h.target === key);
      if (!host || host.status !== "ready" || !Array.isArray(host.installed)) {
        unavailable.add("plugins");
        messages.push(agent + " 플러그인 조회 불가");
        continue;
      }
      const seen = new Set();
      for (const entry of host.installed) {
        const name = entry.id || entry.name;
        // 0.38.6 reports installed=false even for Claude entries returned by
        // "claude plugin list". Only Codex provides a reliable per-entry flag.
        if (!name || (key === "codex" && entry.installed === false) || seen.has(name)) continue;
        seen.add(name);
        const state = entry.enabledKnown ? (entry.enabled ? "ON" : "OFF") : "";
        byKind.plugins.push({agent, name, sources: [entry.scope, entry.version].filter(Boolean), status:state});
      }
    }
  }
  for (const entries of Object.values(byKind))
    entries.sort((a,b) => lower(a.name).localeCompare(lower(b.name)) || a.agent.localeCompare(b.agent));
  function count(key) {
    const n = byKind[key].length;
    if (unavailable.has(key)) return n ? n + " !" : "!";
    return pending.has(key) ? "…" : String(n);
  }
  const warnings = key => key === "plugins" ? messages : issues.get(key) ?? [];
  return { byKind, unavailable, pending, count, warnings };
}

export function filterRows(entries, query) {
  const q = lower(query).trim();
  return q ? entries.filter(r => lower([r.name, r.agent, ...r.sources].join(" ")).includes(q)) : entries;
}
