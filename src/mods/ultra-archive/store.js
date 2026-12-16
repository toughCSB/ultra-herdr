import {launchFolder,PROJECT_PINS} from "./project-identity.js";
import { DEVICE } from "./release.js";
import {shared,setShared,spaces,agents,terminals,panes,focused,run,openOverlay,notify,exec,appHome,layout} from 'herdr';
import {effectiveRecords} from './archive-state.js';
import {ATTENTION_KEY} from './attention-state.js';
import {FAVORITES_KEY,SIDEBAR_KEY,migrateLegacySidebar,normalizeSidebar,resolveSidebar} from './sidebar-state.js';
import {workView,machineLabel,statusOf} from './work-roster.js';
function currentWork(archive=shared('ultra.archive.v1'),focus=focused()){
  return workView({spaces:spaces(),agents:agents(),terminals:terminals(),panes:panes(),
    attention:shared(ATTENTION_KEY),archive,focus});
}

const KEY='ultra.archive.v1';
const STATE_LIMIT=2000;
const empty=()=>({schema:1,machines:{},records:{},pending:[],conflicts:[],attention:{},sync:{ready:false,errors:[],lastSynced:0,inflight:[]}});
const machineKey=on=>on??'@local';
const label=on=>machineLabel(on,DEVICE);
const token=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,11);
const state=()=>{const s=shared(KEY);return s?.schema===1?{...empty(),...s,sync:{...empty().sync,...s.sync}}:empty();};
function save(value){
  const existing=shared(KEY);
  if(existing&&existing.schema!==1) throw new Error('지원하지 않는 보관함 데이터입니다. 기존 기록은 유지됩니다.');
  setShared(KEY,value);
}
function field(record,name){return record?.[name]??{value:name==='archived'?false:'',rev:null,at:0};}
export function archiveEntries(s=state(),work=currentWork(s)){
  const {bySpace,history,rows:all}=work,out=[];
  for(const {space,key,valid,available,localSpaceId,coreId,archived,note} of bySpace.values()){
    const own=all.filter(a=>a.space===space.id);
    const status=available?statusOf(own):null;
    const events=available?Object.values(s.attention[key]?.events??{}):[];
    out.push({key,spaceId:space.id,localSpaceId,coreId,
      on:space.machine??null,machine:label(space.machine),name:space.name,folder:space.folder,
      archived,note,available,pending:s.pending.some(p=>p.key===key),attention:{blocked:events.filter(e=>e.kind==='blocked').length,done:events.filter(e=>e.kind==='done').length},
      status,conflict:s.conflicts.find(c=>c.operation.key===key)??null,live:true,identityMismatch:!valid});
  }
  for(const {key,record:r,available,targetSpaceId,unavailableReason} of history){
    out.push({key,spaceId:null,localSpaceId:r.spaceId,coreId:r.coreId,on:r.on??null,machine:label(r.on),name:r.name||r.spaceId,folder:r.folder||'',
      archived:true,note:String(field(r,'note').value??''),available,targetSpaceId,unavailableReason,
      pending:s.pending.some(p=>p.key===key),attention:{blocked:0,done:0},status:null,
      conflict:s.conflicts.find(c=>c.operation.key===key)??null,live:false,identityMismatch:!available});
  }
  return out;
}
export function isArchived(spaceOrId){
  const id=typeof spaceOrId==='string'?spaceOrId:spaceOrId?.id;
  return archiveEntries().some(e=>e.spaceId===id&&e.archived);
}
export function archiveStats(entries=archiveEntries()){
  const list=entries.filter(e=>e.archived);
  return {total:list.length,blocked:list.reduce((n,e)=>n+e.attention.blocked,0),done:list.reduce((n,e)=>n+e.attention.done,0),pending:state().pending.length};
}
export function syncStatus(){
  const s=state();
  return {ready:s.sync.ready,pending:s.pending.length,errors:s.sync.errors??[],conflicts:s.conflicts??[],lastSynced:s.sync.lastSynced??0};
}
function marker(agent){
  return {status:agent.status,resultId:agent.status==='done'?agent.resultId??null:null};
}
function capture(entry,all=currentWork().rows){
  const baseline=Object.fromEntries(all.filter(a=>a.space===entry.spaceId).map(a=>[a.address,marker(a)]));
  return {baseline,events:{}};
}
function enqueue(entry,name,value){
  if(!entry.coreId||entry.identityMismatch){notify({title:'보관함',body:'머신 또는 프로젝트 연결 정보를 확인한 뒤 다시 시도해 주세요.',level:'warning'});return false;}
  const s=state();
  const existing=s.pending.find(p=>p.key===entry.key&&p.field===name&&!s.sync.inflight.includes(p.id));
  const effective=effectiveRecords(s).get(entry.key);
  const baseRev=existing?existing.baseRev:field(effective,name).rev;
  const op={id:token(),key:entry.key,coreId:entry.coreId,on:entry.on,spaceId:entry.localSpaceId,name:entry.name,folder:entry.folder,
    field:name,value,baseRev,at:Date.now()};
  s.pending=[...s.pending.filter(p=>p!==existing),op];
  if(name==='archived') s.attention={...s.attention,[entry.key]:value?capture(entry):{baseline:{},events:{}}};
  save(s);
  return true;
}
export function archiveSpaces(ids){
  const wanted=new Set(ids),list=archiveEntries().filter(e=>wanted.has(e.spaceId)&&!e.archived);
  let ok=true;
  for(const entry of list) ok=enqueue(entry,'archived',true)&&ok;
  protectArchivedView();
  return ok&&list.length>0;
}
export function restoreSpace(key,options={}){
  const entries=archiveEntries(),entry=entries.find(e=>e.key===key);
  if(!entry) return false;
  if(!entry.available){notify({title:entry.unavailableReason??'연결 확인 필요',body:'기존 프로젝트와 머신의 연결 정보를 확인해 주세요. 기록과 메모는 보존됩니다.',level:'warning'});return false;}
  const target=entry.spaceId??entry.targetSpaceId;
  // Clear historical aliases together so another archived ID cannot hide the
  // same restored project on the next refresh. Keep every record and its note.
  const related=entries.filter(e=>e.archived&&e.available&&(e.spaceId??e.targetSpaceId)===target);
  for(const item of related)if(!enqueue(item,'archived',false))return false;
  if(options.focus!==false&&target) run('space.select',{id:target});
  return true;
}
export function saveNote(key,text){
  const entry=archiveEntries().find(e=>e.key===key);
  if(!entry) return false;
  if(text.length>STATE_LIMIT){notify({title:'메모',body:'메모는 2,000자까지 저장할 수 있습니다.',level:'warning'});return false;}
  return enqueue(entry,'note',text);
}
export function ackAttention(key){
  const entry=archiveEntries().find(e=>e.key===key);
  if(!entry) return;
  const s=state();s.attention={...s.attention,[key]:capture(entry)};save(s);
}
export function resolveConflict(id,choice){
  const s=state(),conflict=s.conflicts.find(c=>c.id===id);
  if(!conflict) return;
  s.conflicts=s.conflicts.filter(c=>c.id!==id);
  if(choice==='local') s.pending.push({...conflict.operation,id:token(),baseRev:conflict.remoteRev??null,at:Date.now()});
  save(s);
}
export function openArchive(options={}){
  const mode=options.mode??'browser';
  openOverlay({mod:'ultra-archive',kind:mode==='actions'?'popup':'dialog',
    width:mode==='actions'?340:mode==='note'?640:800,height:mode==='actions'?420:mode==='note'?390:650,props:options});
}
export function navigateVisibleSpace(command){
  const available=archiveEntries().filter(e=>e.spaceId&&!e.archived&&e.available);
  const order=shared('ultra.space.order')??available.map(e=>e.spaceId);
  available.sort((a,b)=>{const ai=order.indexOf(a.spaceId),bi=order.indexOf(b.spaceId);return (ai<0?Infinity:ai)-(bi<0?Infinity:bi);});
  if(!available.length){openArchive();return;}
  const cur=focused()?.space;
  const index=available.findIndex(e=>e.spaceId===cur);
  const number=/^space-([1-9])$/.exec(command);
  const target=number?available[Number(number[1])-1]:available[(index+(command==='prev-space'?-1:1)+available.length)%available.length];
  if(target)run('space.select',{id:target.spaceId});
}
export function runVisibleCommand(command){
  const commands={'close-tab':['tab.close',{}],'close-pane':['pane.close',{}],'new-tab':['tab.new',{}],
    'split-right':['pane.split',{direction:'right'}],'split-down':['pane.split',{direction:'down'}],'zoom-pane':['pane.zoom',{}]};
  if(!commands[command])return false;
  if(isArchived(focused()?.space)){openArchive();return true;}
  if(command==="close-tab"||command==="close-pane"){
    const target=command==="close-tab"?focused()?.tab:focused()?.pane;
    if(!target) return false;
    openOverlay({mod:"ultra-tools",kind:"dialog",width:490,height:310,props:{tool:"menu",confirm:{kind:command==="close-tab"?"tab":"pane",id:target}}});
    return true;
  }
  if(command==="new-tab"||command==="split-right"||command==="split-down"){
    const focus=focused(), space=spaces().find(s=>s.id===focus?.space);
    const {folder}=launchFolder(space,focus?.cwd);
    if(folder){
      if(command==="new-tab")run("tab.new",{space:space.id,folder});
      else run("terminal.open",{place:commands[command][1].direction,folder});
      return true;
    }
  }
  run(...commands[command]);return true;
}
function find(node,id){if(node?.id===id)return node;for(const c of node?.children??[]){const got=find(c,id);if(got)return got;}return null;}
export function protectArchivedView(entries=archiveEntries(),cur=focused()?.space){
  if(!entries.some(e=>e.spaceId===cur&&e.archived)) return;
  const next=entries.find(e=>e.spaceId&&!e.archived&&e.available);
  if(next){run('space.select',{id:next.spaceId});return;}
  const stack=find(layout(),'ultra-content');
  if(stack&&stack.active!=='ultra-empty'){
    run('layout.select',{stack:'ultra-content',child:'ultra-empty'});
    const tabs=find(layout(),'tabs');
    if(tabs&&!tabs.hidden){setShared('ultra.archive.tabs-hidden',true);run('layout.hide',{id:'tabs'});}
  }
}
function refreshAttention(s,entries,all){
  const list=entries.filter(e=>e.archived&&e.available);
  let changed=false;
  for(const entry of list){
    let item=s.attention[entry.key];
    if(!item){s.attention[entry.key]=capture(entry,all);changed=true;continue;}
    const current=all.filter(a=>a.space===entry.spaceId);
    item={baseline:{...item.baseline},events:{...item.events}};
    for(const agent of current){
      const old=item.baseline[agent.address];
      const next=marker(agent);
      // Older baselines stored Core seq. Upgrade in place without re-alerting.
      const sameStatus=old?.status===next.status;
      if(sameStatus&&old.resultId===next.resultId)continue;
      const newResult=next.resultId&&old?.resultId&&next.resultId!==old.resultId;
      if(!sameStatus||newResult){
        if(next.status==='blocked'||next.status==='done')item.events[agent.address]={kind:next.status};
        else if(next.status==='working'||next.status==='idle')delete item.events[agent.address];
      }
      item.baseline[agent.address]=next;changed=true;
    }
    s.attention[entry.key]=item;
  }
  if(changed) save(s);
}
export function startArchiveService(cx){
  let active=null,lastAttempt=0;
  // exec normally rejects after 25s. Recover too if a completion is lost across
  // a Core reconnect; a late reply must not replace the newer attempt's state.
  const timeout=25000,watchdog=35000;
  // A prior app exit can leave an in-flight marker. The operation IDs make retry safe.
  const initial=state();initial.sync.inflight=[];save(initial);
  const tick=(cx)=>{
    const s=state(),focus=focused(),work=currentWork(s,focus),entries=archiveEntries(s,work);
    refreshAttention(s,entries,work.rows);
    protectArchivedView(entries,focus?.space);
    const currentSpace=focused()?.space;
    const current=entries.find(e=>e.spaceId===currentSpace);
    const stack=find(layout(),'ultra-content');
    if(stack?.active==='ultra-empty'&&current&&!current.archived){
      run('layout.select',{stack:'ultra-content',child:'main'});
      if(shared('ultra.archive.tabs-hidden')){run('layout.show',{id:'tabs'});setShared('ultra.archive.tabs-hidden',false);}
    }
    const now=Date.now();
    if(active&&now-active.started<watchdog)return;
    const sidebarPending=normalizeSidebar(shared(SIDEBAR_KEY)).pending;
    if(now-lastAttempt<((s.pending.length||sidebarPending.length)?1500:10000))return;
    lastAttempt=now;
    const attempt={started:now};active=attempt;
    const operations=[];
    for(const op of s.pending){if(operations.length>=12||JSON.stringify({operations:[...operations,op]}).length>24000)break;operations.push(op);}
    const sidebarOperations=[];
    for(const op of sidebarPending){if(sidebarOperations.length>=24||JSON.stringify({operations,sidebarOperations:[...sidebarOperations,op]}).length>24000)break;sidebarOperations.push(op);}
    const nextInflight=operations.map(o=>o.id);
    if(JSON.stringify(s.sync.inflight??[])!==JSON.stringify(nextInflight)){s.sync.inflight=nextInflight;save(s);}
    cx.spawn(async(cx)=>{
      let changed=false;
      try{
        const payload=sidebarOperations.length?{operations,sidebarOperations}:{operations};
        const r=await exec('node',[appHome()+'/mods/ultra-archive/sync.mjs',JSON.stringify(payload)],{timeout});
        if(active!==attempt)return;
        if(r.code!==0)throw new Error((r.stderr||r.stdout||'동기화 실행 실패').slice(0,300));
        const result=JSON.parse(r.stdout),latest=state();
        if(!Array.isArray(result.machines)||!Array.isArray(result.acknowledged))throw new Error('동기화 응답 형식 오류');
        const beforeArchive=JSON.stringify({...latest,sync:{ready:latest.sync.ready,errors:latest.sync.errors??[],lastSynced:0,inflight:latest.sync.inflight??[]}});
        latest.machines={...latest.machines};
        latest.records={...latest.records};
        for(const machine of result.machines){
          latest.machines[machineKey(machine.on)]={on:machine.on??null,coreId:machine.coreId,name:machine.name,connected:machine.connected===true,error:machine.error??null};
          if(machine.connected&&machine.records){
            for(const [key,record] of Object.entries(latest.records))if(record.coreId===machine.coreId)delete latest.records[key];
            for(const [id,record] of Object.entries(machine.records))latest.records[machine.coreId+':'+id]={...record,coreId:machine.coreId,on:machine.on??null};
          }
        }
        const conflicts=(result.conflicts??[]).map(c=>({...c,id:c.operation.id}));
        const completed=new Set([...result.acknowledged,...conflicts.map(c=>c.id)]);
        latest.pending=latest.pending.filter(p=>!completed.has(p.id));
        latest.conflicts=[...latest.conflicts.filter(c=>!conflicts.some(n=>n.id===c.id)),...conflicts];
        const prevSynced=latest.sync.lastSynced??0;
        latest.sync={ready:Object.values(latest.machines).some(m=>m.coreId),errors:result.errors??[],lastSynced:0,inflight:[]};
        if(prevSynced===0||JSON.stringify(latest)!==beforeArchive){
          latest.sync.lastSynced=Date.now();
          save(latest);
          changed=true;
        }
        if(result.sidebar&&Array.isArray(result.sidebar.machines)){
          const prevSidebarRaw=shared(SIDEBAR_KEY);
          let latestSidebar=normalizeSidebar(prevSidebarRaw);
          for(const machine of result.sidebar.machines){
            if(machine.connected&&machine.projects){
              for(const [key,record] of Object.entries(latestSidebar.records))if(record.coreId===machine.coreId)delete latestSidebar.records[key];
              for(const [id,record] of Object.entries(machine.projects))latestSidebar.records[machine.coreId+':'+id]={...record,coreId:machine.coreId,on:machine.on??null};
            }
          }
          const sidebarAck=new Set(result.sidebar.acknowledged??[]);
          latestSidebar.pending=latestSidebar.pending.filter(p=>!sidebarAck.has(p.id));
          const liveSpaces=spaces();
          const legacyFav=shared(FAVORITES_KEY),legacyPins=shared(PROJECT_PINS);
          const migrated=migrateLegacySidebar(liveSpaces,latest,latestSidebar,legacyFav,legacyPins,Date.now(),token);
          latestSidebar=migrated.sidebar;
          if(JSON.stringify(prevSidebarRaw??null)!==JSON.stringify(latestSidebar)){setShared(SIDEBAR_KEY,latestSidebar);changed=true;}
          const resolved=resolveSidebar(liveSpaces,latest,latestSidebar,legacyFav,legacyPins);
          const nextFav={items:resolved.favorites,closed:legacyFav?.closed===true};
          if(JSON.stringify(legacyFav??null)!==JSON.stringify(nextFav)){setShared(FAVORITES_KEY,nextFav);changed=true;}
          const nextPins=[...resolved.pins];
          if(JSON.stringify(Array.isArray(legacyPins)?legacyPins:[])!==JSON.stringify(nextPins)){setShared(PROJECT_PINS,nextPins);changed=true;}
        }
        protectArchivedView();
      }catch(error){
        if(active!==attempt)return;
        const latest=state();
        const nextErrors=[{message:String(error.message??error)}];
        const sameError=JSON.stringify(latest.sync.inflight??[])==='[]'&&JSON.stringify(latest.sync.errors??[])===JSON.stringify(nextErrors);
        if(!sameError){latest.sync={...latest.sync,inflight:[],errors:nextErrors};save(latest);changed=true;}
      }finally{if(active===attempt){active=null;if(changed)cx.notify();}}
    });
  };
  tick(cx);
  cx.timer.every(1000,tick);
}
