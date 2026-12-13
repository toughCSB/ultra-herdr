import {workView} from './work-roster.js';
import {resolveArchive} from './archive-state.js';
import {sameProjectFolder} from './project-identity.js';

export function switchRows({spaces, agents, terminals, panes, focus, archive, attention, recent, query}) {
  const roster = workView({spaces,agents,terminals,panes,focus,archive,attention});
  const open = new Set(roster.openSpaces.map(s=>s.id));
  const rank = id => id === focus?.terminal ? Infinity : recent.includes(id) ? recent.indexOf(id) : recent.length;
  const words = query.trim().toLowerCase().split(/\s+/);
  return roster.visible
    .filter(a => open.has(a.space) && panes.some(p => p.terminal === a.address && p.pane === a.pane && p.tab === a.tab))
    .filter(a => {
      const desc = [a.device, a.address, a.space_name, a.tab_name, a.pane_name, a.program?.name, a.title, a.app].join(' ').toLowerCase();
      return words.every(word => desc.includes(word));
    })
    .sort((a,b) => rank(a.address) - rank(b.address) || (b.seq ?? 0) - (a.seq ?? 0));
}

export function projectMatches(spaces, archive, machine, folder) {
  const bindings = resolveArchive(spaces,archive).bySpace;
  const matches = spaces.filter(s => (s.machine ?? null) === machine && sameProjectFolder(s.folder,folder));
  return {open:matches.filter(s => !bindings.get(s.id)?.archived),
    archived:matches.some(s => bindings.get(s.id)?.archived)};
}

export function agentOptions(list, hasAgy) {
  const options = list.filter(a => a.installed && a.run?.length).map(a => {
    const run = [...a.run];
    if (/^(codex|codex\.exe)$/i.test(run[0]) && !run.includes('--no-daemon')) run.splice(1,0,'--no-daemon');
    return {name:/^agy(\.exe)?$/i.test(run[0])?"AGY":a.name,run,icon:a.icon,tint:a.tint};
  });
  if (hasAgy && !options.some(a => /^(agy|antigravity)(\.exe)?$/i.test(a.run[0])))
    options.push({name:'AGY',run:['agy'],icon:'icons/antigravity.svg',tint:false});
  const order = a => ({codex:0,agy:1,claude:2})[a.run[0]] ?? 3;
  return [...options.sort((a,b)=>order(a)-order(b)), {name:'터미널',run:null}];
}

export function launchPlan({spaces, archive, machine, folder, agent, target}) {
  if (!folder || !agent || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(folder)) throw Error('절대 경로와 실행할 프로그램을 선택하세요.');
  const {open,archived} = projectMatches(spaces,archive,machine,folder);
  const args = {folder, ...(agent.run ? {argv:agent.run} : {})};
  if (target) {
    if (!open.some(s => s.id === target)) throw Error('선택한 프로젝트가 바뀌었습니다.');
    return ['tab.new', {...args, space:target}];
  }
  if (archived && !open.length) throw Error('이 폴더는 보관함에서 먼저 복원하세요.');
  const name = folder.split(/[\\/]/).filter(Boolean).at(-1) || folder;
  return ['space.new',{...args,machine:machine ?? '',name}];
}

// Only offer loopback origins, never scrape query strings, login URLs or page content.
export function origins(rows) {
  const out = new Set();
  for (const row of rows) {
    const line = row.cells.map(c => c.text || ' ').join('');
    for (const m of line.matchAll(/\b(https?):\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?![\w.])/gi))
      if (+m[3] > 0 && +m[3] < 65536) out.add(m[1]+'://'+(m[2]==='0.0.0.0'?'127.0.0.1':m[2])+':'+m[3]);
  }
  return [...out].reverse().slice(0,5);
}

export function webUrl(input) {
  let s = input.trim();
  if (/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+/i.test(s)) s = 'http://' + s;
  const m = /^https?:\/\/(\[::1\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?(?:[/?#][^\s\\"<>]*)?$/i.exec(s);
  if (!m || /[\x00-\x1f\x7f]/.test(s) || (m[2] && !(+m[2] > 0 && +m[2] <= 65535)))
    throw Error('http 또는 https 주소를 확인하세요.');
  return s;
}
