// The build places this single source in each independent mod sandbox.
// Only the agents observer writes the shared state. Other views project it.
export const ATTENTION_KEY='ultra.attention.v1';
export const TASK_LABEL='ultra.codex-task',SEEN_LABEL='ultra.codex-seen';
const word=t=>typeof t?.status==='string'?t.status:t?.status?.state??t?.report?.state??null;
const active=(a,focus)=>a.focused===true||focus?.terminal===a.address||focus?.shown===a.address;
const codex=(a,t)=>String(t?.status?.app??a.app??a.program?.key??'').toLowerCase()==='codex';
function parse(raw){
  // Missing optional labels are normal, especially on remote shells.
  if(typeof raw!=='string'||!raw)return null;
  try{return JSON.parse(raw);}catch{return null;}
}
export function encodeTask(t,session,value){
  return {v:1,session,created:t.created_ms,rootPid:t.pid,agentPid:t.foreground?.pid??t.pid,...value};
}
export function taskProof(t){
  const p=parse(t?.labels?.[TASK_LABEL]);
  if(p?.v!==1)return null;
  const resume=parse(t.labels['ultra.resume']);
  return p.created===t.created_ms&&p.rootPid===t.pid
    &&(!t.foreground||p.agentPid===t.foreground.pid)&&(!resume||resume.id===p.session)
    &&typeof p.session==='string'&&['idle','inProgress','completed','interrupted','failed'].includes(p.status)
    &&(p.turnId==null||typeof p.turnId==='string')?p:null;
}
const sameTask=(a,b)=>a?.session===b?.session&&a?.turnId===b?.turnId;
function latestTask(previous,observed){
  if(!previous||previous.session!==observed.session)return observed;
  if(sameTask(previous,observed)){
    // A delayed running snapshot cannot reopen a terminal task.
    return previous.status!=='inProgress'&&observed.status==='inProgress'?previous:observed;
  }
  const hasSequence=Number.isFinite(previous.sequence)&&Number.isFinite(observed.sequence);
  const order=p=>hasSequence?p.sequence:p.startedAt??p.completedAt;
  const a=order(previous),b=order(observed);
  return Number.isFinite(a)&&Number.isFinite(b)&&b<a?previous:observed;
}
function seen(t,p){
  const ack=parse(t?.labels?.[SEEN_LABEL]);
  return ack?.v===1&&ack.created===t.created_ms&&sameTask(ack,p);
}
function completedSeen(agent,t,focus,p=taskProof(t)){
  return active(agent,focus)&&word(t)!=='working'&&agent.status!=='working'&&p?.status==='completed'&&p.turnId&&!seen(t,p)
    ?{v:1,created:t.created_ms,session:p.session,turnId:p.turnId}:null;
}
// Core IDs arrive asynchronously. A name can bootstrap an identity once, but
// cannot transfer results between different Cores registered under that name.
function identity(t,archive,state){
  const slash=t.address.indexOf('/'),machine=slash<0?'@local':t.address.slice(0,slash);
  const suffix=':'+t.address.slice(slash+1)+':'+(t.created_ms??0);
  const core=archive?.machines?.[machine]?.coreId??state?.cores?.[machine];
  const key=(core??machine)+suffix;
  const provisional=core&&core!==machine&&t.created_ms>0?machine+suffix:null;
  return {key,provisional};
}
function previousRecord(records,{key,provisional}){
  return records[key]??(provisional?records[provisional]:undefined);
}

// A disconnected machine is not evidence that a terminal ended. Keep unread
// results and require a second observation after the grace period.
export function retireRecords(state,terminals,archive,now){
  if(!state?.records)return state;
  const connected=new Set();
  for(const [name,m] of Object.entries(archive?.machines??{})){
    if(m.connected&&m.coreId){connected.add(m.coreId);connected.add(name);}
  }
  const live=new Set();
  for(const t of terminals){
    if(t.state!=='live')continue;
    const {key,provisional}=identity(t,archive,state);
    live.add(key);if(provisional)live.add(provisional);
  }
  let records;
  for(const [key,r] of Object.entries(state.records)){
    const gone=!live.has(key)&&connected.has(key.split(':')[0])&&!r.unread;
    if(!gone&&r.goneAt==null)continue;
    if(gone&&r.goneAt!=null&&now-r.goneAt<7*86400000)continue;
    records??={...state.records};
    if(!gone){records[key]={...r};delete records[key].goneAt;}
    else if(r.goneAt==null)records[key]={...r,goneAt:now};
    else delete records[key];
  }
  return records?{...state,records}:state;
}
export function observeAttention(previous,agents,terminals,focus,archive){
  const state=previous?.schema===1?previous:{schema:1,records:{}};
  const records={...state.records},byAddress=new Map(terminals.map(t=>[t.address,t]));
  let changed=previous?.schema!==1;
  const cores={...state.cores};
  for(const [name,m] of Object.entries(archive?.machines??{})){
    if(m.coreId&&cores[name]!==m.coreId){cores[name]=m.coreId;changed=true;}
  }
  for(const agent of agents){
    const terminal=byAddress.get(agent.address);
    if(!terminal||terminal.state!=='live')continue;
    const id=identity(terminal,archive,state),key=id.key,turn=Number(terminal.turn)||0,status=word(terminal);
    const old=previousRecord(records,id);
    if(id.provisional&&records[id.provisional]){
      if(!records[key])records[key]=old;
      delete records[id.provisional];changed=true;
    }
    const next=!old||(!codex(agent,terminal)&&turn<old.turn)
      ?{turn,word:status,working:status==='working',unread:false}
      :{...old,turn,word:status};
    delete next.goneAt;
    const observed=codex(agent,terminal)?taskProof(terminal):null;
    const proof=observed?latestTask(old?.task,observed):null;
    if(codex(agent,terminal)){
      // Only the provider's task identity can turn a Codex result unread.
      // A status replay, startup pulse or Core counter bump cannot do so.
      if(proof){
        const prior=old?.task;
        if(!prior||prior.session!==proof.session){
          // Migrate a genuine cached completion only if its actual end time
          // matches the Core report. Historical replays get a quiet baseline.
          next.unread=old?.unread===true&&proof.status==='completed'&&proof.completedAt!=null
            &&Math.abs(Number(terminal.status_ms)-proof.completedAt)<30000
            &&Number(terminal.labels?.['herdr.seen']??-1)<turn;
        }else if(proof.status==='completed'){
          if(!sameTask(prior,proof)||prior.status==='inProgress')next.unread=true;
        }else next.unread=false;
        next.task=proof;
        if(seen(terminal,proof))next.unread=false;
      }else if(old?.task&&(old.task.rootPid!==terminal.pid||(terminal.foreground&&old.task.agentPid!==terminal.foreground.pid))){
        next.unread=false;delete next.task;
      }else if(!old?.task)next.unread=old?.unread===true;
      next.working=proof?.status==='inProgress';
    }else if(old&&turn>=old.turn){
      const seenTurn=Number(terminal.labels?.['herdr.seen']??-1);
      if(status==='working'){next.working=true;next.unread=false;next.seenAtWork=seenTurn;}
      else if(status==='idle'||status==='done'){
        if(old.working){
          next.unread=true;
          next.completion=(old.completion??0)+1;
          next.completedTurn=turn;
        }else if(old.unread&&old.completedTurn==null&&!old.task){
          // Old clients stored the observed turn only. Pin it once so that a
          // counter replay cannot become evidence on the following redraw.
          next.completedTurn=old.turn;
          next.seenAtWork=-1;
        }
        // Acknowledgement on another client is meaningful for this completed
        // turn only. An existing seen label never consumes a subsequent task.
        if(next.completedTurn>0&&turn===next.completedTurn&&seenTurn===turn&&seenTurn>next.seenAtWork)
          next.unread=false;
        next.working=false;
      }
    }
    if(!old&&next.working&&!codex(agent,terminal))next.seenAtWork=Number(terminal.labels?.['herdr.seen']??-1);
    // Seeing a running turn clears older results, but its later completion can
    // still become unread after the user leaves that pane.
    if(active(agent,focus)&&(!codex(agent,terminal)||(status!=='working'&&agent.status!=='working')))next.unread=false;
    if(!old||JSON.stringify(old)!==JSON.stringify(next)){records[key]=next;changed=true;}
  }
  const updated=changed?{schema:1,records,cores}:state;
  const acknowledgements=[];
  for(const agent of agents){
    const t=byAddress.get(agent.address);
    if(!t||!active(agent,focus)||!taskProof(t))continue;
    const ack=completedSeen(agent,t,focus,records[identity(t,archive,updated).key]?.task);
    if(ack)acknowledgements.push({address:agent.address,value:ack});
  }
  return {state:updated,changed,agents:attentionAgents(agents,terminals,updated,archive,focus),acknowledgements};
}
export function attentionAgents(agents,terminals,state,archive,focus){
  const byAddress=new Map(terminals.map(t=>[t.address,t]));
  return agents.map(agent=>{
    const terminal=byAddress.get(agent.address),raw=word(terminal);
    const status=raw==='error'?'blocked':raw;
    // An async Codex question waits for the person while the turn keeps working.
    if(status==='working'&&codex(agent,terminal)){
      const p=taskProof(terminal);
      if(p?.status==='inProgress'&&p.question===true)return {...agent,status:'blocked'};
    }
    if(status==='blocked'||status==='working')return {...agent,status};
    if(agent.status==='blocked'||agent.status==='working')return agent;
    const record=terminal&&state?.schema===1?previousRecord(state.records,identity(terminal,archive,state)):null;
    const proof=record?.unread===true&&(record.task??taskProof(terminal));
    const done=record?.unread===true&&!active(agent,focus)&&!(proof&&seen(terminal,proof));
    const resultId=proof?.turnId?JSON.stringify([proof.session,proof.turnId]):
      record?.completion?JSON.stringify([terminal.created_ms,record.completion]):null;
    return done?{...agent,status:'done',resultId}:
      {...agent,status:agent.status==='done'||raw==='done'?'idle':agent.status};
  });
}
