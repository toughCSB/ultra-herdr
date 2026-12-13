const finiteTime = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const nameOf = (agent, fallback) => agent?.label || agent?.name || agent?.address || fallback;

// Ray's watcher records hc traffic from agent session histories. Keep its
// generation-qualified keys: a reused terminal address is a different agent.
export function threadsFromRay(raw) {
  const agents = raw?.agents && typeof raw.agents === "object" && !Array.isArray(raw.agents) ? raw.agents : {};
  const items = Array.isArray(raw?.items) ? raw.items : [];
  const groups = new Map();
  for (const [key, agent] of Object.entries(agents)) {
    if (!agent || typeof agent !== "object") continue;
    const root = typeof agent.root === "string" && agent.root ? agent.root : key;
    if (!groups.has(root)) groups.set(root, {key: "ray:" + root, title: nameOf(agents[root], "대화"), members: [], messages: [], source: "hc"});
    groups.get(root).members.push({key, label: nameOf(agent, key), address: agent.address || ""});
  }
  const owner = new Map();
  for (const group of groups.values()) for (const member of group.members) owner.set(member.key, group);
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const group = owner.get(item.to) || owner.get(item.agent) || owner.get(item.from);
    if (!group) continue;
    const from = item.from === "you" ? "사용자" : nameOf(agents[item.from], item.fromLabel || "hc");
    const to = item.to ? nameOf(agents[item.to], "수신자") : "";
    group.messages.push({id: String(item.id ?? group.messages.length), at: finiteTime(item.ts),
      from, to, kind: item.kind || "message", text: typeof item.text === "string" ? item.text :
        typeof item.task === "string" ? item.task : "", what: typeof item.what === "string" ? item.what : "",
      outgoing:item.from === "you"});
  }
  return [...groups.values()].filter(g => g.messages.length).map(g => ({...g,
    messages: g.messages.sort((a,b) => a.at-b.at), last: Math.max(...g.messages.map(m => m.at))}))
    .sort((a,b) => b.last-a.last);
}

export function threadsFromCollab(rows) {
  if (!Array.isArray(rows)) return [];
  const groups = new Map();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || typeof row.target !== "string") continue;
    const source = typeof row.source === "string" ? row.source : "사용자";
    const target = row.agent || row.target;
    const key = "collab:" + source + ":" + row.target;
    if (!groups.has(key)) groups.set(key,{key,title: row.project || "협업",members:[
      {key:source,label:source,address:source},{key:row.target,label:target,address:row.target}],messages:[],source:"ultra"});
    const group = groups.get(key), at = finiteTime(row.at);
    if (typeof row.text === "string" && row.text) group.messages.push({id:row.id+":request",at,from:source,
      to:target,kind:"message",text:row.text,what:"작업 요청",outgoing:true});
    if (typeof row.reply === "string" && row.reply) group.messages.push({id:row.id+":reply",
      at:finiteTime(row.checked) || at+1,from:target,to:source,kind:"message",text:row.reply,what:"답변",outgoing:false});
  }
  return [...groups.values()].filter(g=>g.messages.length).map(g=>({...g,
    messages:g.messages.sort((a,b)=>a.at-b.at),last:Math.max(...g.messages.map(m=>m.at))}))
    .sort((a,b)=>b.last-a.last);
}

export function mergeThreads(ray, collab, hc=[]) {
  const byKey = new Map();
  for (const group of [...ray,...hc]) {
    const current = byKey.get(group.key);
    if (!current) { byKey.set(group.key,{...group,members:[...group.members],messages:[...group.messages]});continue; }
    const members = new Map(current.members.map(m=>[m.key,m]));
    for(const member of group.members) if(!members.has(member.key)) members.set(member.key,member);
    const messages = new Map(current.messages.map(m=>[m.id,m]));
    for(const message of group.messages) if(!messages.has(message.id)) messages.set(message.id,message);
    current.members=[...members.values()];
    current.messages=[...messages.values()].sort((a,b)=>a.at-b.at);
    current.last=Math.max(current.last,group.last);
  }
  const recorded=[...byKey.values()];
  // A manual Ultra request may also appear in the hc log. Its request ID is
  // stable; show that exchange only once when both sources captured it.
  const logged = new Set(recorded.flatMap(g=>g.messages.map(m=>{
    const match=m.text.match(/\[Ultra 협업 요청 ([^\]]+)\]/);
    return match ? match[1] : null;
  }).filter(Boolean)));
  const manual = collab.map(g=>({...g,messages:g.messages.filter(m=>
    !m.id.endsWith(":request") || !logged.has(m.id.slice(0,-8)))}))
    .filter(g=>g.messages.length).map(g=>({...g,last:Math.max(...g.messages.map(m=>m.at))}));
  return [...recorded,...manual].sort((a,b)=>b.last-a.last);
}
