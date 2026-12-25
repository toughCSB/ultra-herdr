const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function sameFolder(a,b,windows=false) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const clean = s => s.replaceAll('\\','/').replace(/\/+$/,'').replace(/^\/\/\?\//,'');
  const left=clean(a),right=clean(b);
  return windows ? left.toLowerCase()===right.toLowerCase() : left===right;
}

export function wrapResumeColorHost(argv) {
  if (!Array.isArray(argv) || !argv.length) return argv;
  const base = String(argv[0] ?? '').replaceAll('\\', '/').split('/').pop().replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
  if (base !== 'agy' && base !== 'antigravity' && base !== 'claude') return argv;
  const kind = base === 'claude' ? 'claude' : 'agy';
  const boot =
    'const p=require("path").join(require("os").homedir(),".config","herdr-app","mods","ultra-chrome","agent-colors-host.cjs");' +
    'if(require("fs").existsSync(p))require(p).runCli();' +
    'else{const r=require("child_process").spawnSync(process.argv[2],process.argv.slice(3),{stdio:"inherit"});process.exit(r.status??1);}';
  return ['node', '-e', boot, kind, ...argv];
}

export function resumeArgs(row, {colorHost = false} = {}) {
  if (!row || !UUID.test(row.id) || !['Codex','Claude','Grok','AGY'].includes(row.agent) ||
      typeof row.cwd !== 'string' || !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(row.cwd))
    throw Error('검증된 대화 ID와 절대 경로가 필요합니다.');
  let argv;
  if(row.agent==='AGY')argv=['agy','--conversation='+row.id];
  else if(row.agent==='Grok')argv=['grok','--resume',row.id];
  else argv=row.agent==='Codex' ? ['codex','--no-daemon','resume',row.id] : ['claude','--resume',row.id];
  return colorHost ? wrapResumeColorHost(argv) : argv;
}

function sameMachine(address,on) {
  if (typeof address !== 'string') return false;
  return on == null ? !address.includes('/') : address.toLowerCase().startsWith(String(on).toLowerCase()+'/');
}

function appOf(terminal) {
  const value=String(terminal.status?.app || terminal.report?.app || terminal.agent || terminal.program?.key || terminal.foreground?.name || '').toLowerCase();
  if (value.includes('codex')) return 'Codex';
  if (value.includes('claude')) return 'Claude';
  if (value.includes('antigravity') || value==='agy') return 'AGY';
  if (value.includes('grok')) return 'Grok';
  return '';
}

function codexId(t) {
  for (const [key,field] of [['ultra.resume','id'],['ultra.codex-task','session']]) {
    let proof;
    try { proof=JSON.parse(t.labels?.[key] || 'null'); } catch { continue; }
    if (proof && UUID.test(proof[field]) && proof.created===t.created_ms &&
        proof.rootPid===t.pid && proof.agentPid===(t.foreground?.pid??t.pid))
      return proof[field].toLowerCase();
  }
  return null;
}

export function liveMatch(row,terms,panes,proofs={}) {
  const same=(terms||[]).filter(t => t.state==='live' && sameMachine(t.address,row.on) &&
      appOf(t)===row.agent && sameFolder(t.foreground?.cwd || t.cwd,row.cwd,row.windows));
  const known=t => row.agent==='Codex' ? codexId(t) : row.agent==='Claude' ? proofs[t.address] : null;
  const matched=same.filter(t => String(known(t)||'').toLowerCase()===row.id.toLowerCase());
  if (matched.length>1) return {kind:'uncertain',reason:'같은 대화가 여러 터미널에서 실행 중입니다.'};
  if (matched.length===1) {
    const pane=(panes||[]).find(p=>p.terminal===matched[0].address);
    return pane ? {kind:'open',pane:pane.pane,address:matched[0].address}
      : {kind:'uncertain',reason:'실행 중인 대화에 표시된 페인이 없습니다.'};
  }
  if (same.some(t=>!known(t))) return {kind:'uncertain',reason:'이 폴더에 실행 중인 같은 종류의 에이전트가 있으며 대화 ID를 확인할 수 없습니다.'};
  return {kind:'closed'};
}

export function targetPlan(row,spaces,archived,{colorHost=false}={}) {
  const matches=(spaces||[]).filter(s=>(s.machine??null)===(row.on??null) &&
    sameFolder(s.folder,row.cwd,row.windows));
  const open=matches.filter(s=>!archived?.has(s.id));
  if (open.length>1) throw Error('같은 폴더의 프로젝트가 여러 개입니다. 하나를 선택한 후 다시 시도하세요.');
  const argv=resumeArgs(row,{colorHost});
  if (open.length===1) return ['tab.new',{space:open[0].id,folder:row.cwd,argv}];
  if (matches.length) throw Error('이 프로젝트를 보관함에서 복원한 뒤 이어 주세요.');
  return ['space.new',{machine:row.on??'',name:row.cwd.split(/[\\/]/).filter(Boolean).at(-1)||row.cwd,
    folder:row.cwd,argv}];
}
