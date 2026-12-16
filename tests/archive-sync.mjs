import {linker} from './helpers/linker.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const home=process.env.ARCHIVE_HOME;
if(!home)throw new Error('ARCHIVE_HOME must point to the built test bundle');
const operation={id:'op-1',key:'core-A:project',coreId:'core-A',on:null,spaceId:'project',
  name:'Project',folder:'/project',field:'archived',value:true,baseRev:null,at:1};
async function setup(){
  let now=100_000;
  const values=new Map([['ultra.archive.v1',{schema:1,machines:{},records:{},pending:[],conflicts:[],attention:{},
    sync:{ready:true,errors:[],lastSynced:1,inflight:[]}}]]);
  const jobs=[],requests=[],timers=[];
  const reads={agents:0,spaces:0,writes:0,notifies:0},projects=[],roster=[];
  const api={shared:key=>values.get(key),setShared:(key,value)=>{reads.writes++;values.set(key,value);},
    spaces:()=>{reads.spaces++;return projects;},agents:()=>{reads.agents++;return roster;},
    terminals:()=>roster.map(a=>({...a,state:'live'})),
    panes:()=>roster.filter(a=>!a.hidden).map(a=>({pane:'p-'+a.address,terminal:a.address})),
    focused:()=>({}),run:()=>{},openOverlay:()=>{},notify:()=>{},appHome:()=>'/app',layout:()=>({}),
    exec:(_command,args,options)=>new Promise((resolve,reject)=>requests.push({operations:JSON.parse(args[1]).operations,options,resolve,reject}))};
  const context=vm.createContext({Date:class extends Date{static now(){return now;}},Math,Set,Map,console});
  const mock=new vm.SyntheticModule(Object.keys(api),function(){for(const [key,value] of Object.entries(api))this.setExport(key,value);},{context});
  const link=linker(home,context,{herdr:mock});
  const mod=new vm.SourceTextModule(await readFile(home+'/store.js','utf8'),{context});
  await mod.link(link);await mod.evaluate();
  const cx={notify:()=>{reads.notifies++;},spawn:fn=>jobs.push(Promise.resolve().then(()=>fn(cx))),timer:{every:(_ms,fn)=>timers.push(fn)}};
  const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
  mod.namespace.startArchiveService(cx);await flush();
  return {requests,reads,projects,roster,values,state:()=>values.get('ultra.archive.v1'),
    advance:async ms=>{now+=ms;for(const tick of timers)tick(cx);await flush();},flush};
}
const result=(acknowledged=[],records={})=>({code:0,stdout:JSON.stringify({machines:[{on:null,coreId:'core-A',connected:true,records}],
  acknowledged,conflicts:[],errors:[]})});
let checks=0;
async function check(name,fn){try{await fn();checks++;console.log('PASS '+name);}catch(error){console.error('FAIL '+name);throw error;}}
await check('each archive poll reads one roster and still sees new events',async()=>{
  const t=await setup();
  t.state().machines['@local']={connected:true,coreId:'core-A'};
  for(let i=0;i<7;i++){
    const id='s'+i, name='Project '+i, folder='/project/'+i;
    t.projects.push({id,name,folder,machine:null});
    t.roster.push({address:'t'+i,space:id,seq:1,status:'idle'});
    t.state().records['core-A:'+id]={coreId:'core-A',spaceId:id,name,folder,archived:{value:true}};
  }
  t.roster[1].hidden=true;
  for(const status of ['idle','blocked','idle']){
    t.reads.agents=t.reads.spaces=0;
    t.roster[0].status=status;
    t.roster[1].status=status;
    await t.advance(1000);
    assert.equal(t.state().attention['core-A:s0'].events.t0?.kind,status==='blocked'?'blocked':undefined);
    assert.equal(t.state().attention['core-A:s1'].events.t1,undefined);
    assert.deepEqual({agents:t.reads.agents,spaces:t.reads.spaces},{agents:1,spaces:1});
  }
});
await check('acknowledged archive results ignore Core sequence replay',async()=>{
  const t=await setup();
  t.state().machines['@local']={connected:true,coreId:'core-A'};
  t.projects.push({id:'s0',name:'X',folder:'/x',machine:null});
  t.state().records['core-A:s0']={coreId:'core-A',spaceId:'s0',name:'X',folder:'/x',archived:{value:true}};
  const agent={address:'t0',created_ms:10,space:'s0',seq:1,status:'done'};
  t.roster.push(agent);
  t.values.set('ultra.attention.v1',{schema:1,records:{'core-A:t0:10':{unread:true}}});
  await t.advance(1000);
  agent.seq++;
  await t.advance(1000);
  assert.equal(t.state().attention['core-A:s0'].events.t0,undefined);
  agent.status='blocked';await t.advance(1000);
  assert.equal(t.state().attention['core-A:s0'].events.t0.kind,'blocked');
});
await check('stalled background poll retries queued archive changes without losing them',async()=>{
  const t=await setup();
  assert.equal(t.requests.length,1);
  t.state().pending.push({...operation});
  await t.advance(45_000);
  assert.equal(t.state().pending.length,1,'A timeout must preserve the archive change');
  assert.equal(t.requests.length,2,'A stalled poll leaves the footer stuck on pending forever');
  assert.equal(t.requests[1].operations[0].id,operation.id);
  t.requests[1].resolve(result([operation.id]));await t.flush();
  assert.equal(t.state().pending.length,0);
  assert.equal(t.state().sync.errors.length,0);
});
await check('late success cannot overwrite a newer sync or acknowledge newer changes',async()=>{
  const t=await setup();t.state().pending.push({...operation});await t.advance(45_000);
  t.requests[1].resolve(result([operation.id],{project:{name:'current'}}));await t.flush();
  t.state().pending.push({...operation,id:'op-2'});
  t.requests[0].resolve(result(['op-2'],{project:{name:'stale'}}));await t.flush();
  assert.equal(t.state().records['core-A:project'].name,'current');
  assert.equal(t.state().pending[0].id,'op-2');
});
await check('late failure does not unlock or mark a newer attempt as failed',async()=>{
  const t=await setup();t.state().pending.push({...operation});await t.advance(45_000);
  t.requests[0].reject(new Error('stale failure'));await t.flush();
  assert.ok(!t.state().sync.errors.some(e=>e.message.includes('stale failure')));
  await t.advance(2_000);assert.equal(t.requests.length,2,'The newer request must remain the active one');
  t.requests[1].resolve(result([operation.id]));await t.flush();
  assert.equal(t.state().pending.length,0);
});
await check('ordinary exec rejection keeps changes and retries successfully',async()=>{
  const t=await setup();t.state().pending.push({...operation});
  t.requests[0].reject(new Error('connection closed'));await t.flush();
  assert.equal(t.state().pending.length,1);assert.ok(t.state().sync.errors.length>0);
  await t.advance(2_000);t.requests[1].resolve(result([operation.id]));await t.flush();
  assert.equal(t.state().pending.length,0);assert.equal(t.state().sync.errors.length,0);
});
await check('unchanged background archive poll avoids redundant shared writes and redraws',async()=>{
  const t=await setup();
  t.requests[0].resolve(result([]));await t.flush();
  t.reads.writes=0;t.reads.notifies=0;
  await t.advance(10_000);
  assert.equal(t.requests.length,2);
  t.requests[1].resolve(result([]));await t.flush();
  assert.equal(t.reads.writes,0,'idle poll must not rewrite shared.json');
  assert.equal(t.reads.notifies,0,'idle poll must not trigger empty UI redraw');
});
console.log(`${checks} ARCHIVE_SYNC_REGRESSIONS_OK`);
