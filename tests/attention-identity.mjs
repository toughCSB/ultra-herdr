import assert from 'node:assert/strict';
import {join} from 'node:path';
const {observeAttention,attentionAgents,TASK_LABEL}=await import(join(process.env.MOD_HOME,'attention-state.js'));
const remote={machines:{home:{coreId:'machine-A',connected:true}}};
const address='home/t1';
for(const app of ['claude-code','codex']){
  const a={address,app,status:'idle'};
  const t={address,state:'live',created_ms:200,pid:11,foreground:{pid:12},turn:4,labels:{}};
  const step=(prev,status,archive,focus={})=>{
    t.status={app,state:status};
    if(app==='codex') t.labels[TASK_LABEL]=JSON.stringify({v:1,created:200,rootPid:11,agentPid:12,
      session:'s',turnId:'r',status:status==='working'?'inProgress':'completed'});
    return observeAttention(prev?.state,[a],[t],focus,archive);
  };
  const working=step(null,'working',{}),done=step(working,'done',{});
  assert.equal(done.agents[0].status,'done');
  assert.equal(attentionAgents([a],[t],done.state,remote,{})[0].status,'done','passive view during first sync');
  const synced=step(done,'done',remote);
  assert.equal(synced.agents[0].status,'done',app+' must keep an unread result');
  assert.equal(Object.keys(synced.state.records).length,1);
  const rebound=step(synced,'done',{machines:{home:{coreId:'machine-B'}}});
  assert.equal(rebound.agents[0].status,'idle','another Core cannot inherit a result');
  const seen=step(synced,'done',remote,{terminal:address});
  assert.equal(step(seen,'done',{}).agents[0].status,'idle','ack must survive missing mapping');
  assert.equal(step(seen,'done',remote).agents[0].status,'idle');
  t.created_ms++;
  assert.equal(step(synced,'done',remote).agents[0].status,'idle','terminal reused');
}
const {retireRecords}=await import(join(process.env.MOD_HOME,'attention-state.js'));
const quiet={schema:1,records:{'machine-A:t1:200':{unread:false},'machine-A:t2:100':{unread:true}}};
assert.equal(retireRecords(quiet,[],{},1),quiet);
const pending=retireRecords(quiet,[],remote,1000);
assert.equal(retireRecords(pending,[],remote,2000),pending);
assert.equal(retireRecords(pending,[],{},900000000).records['machine-A:t1:200'].goneAt,undefined);
assert.deepEqual(Object.keys(retireRecords(pending,[],remote,900000000).records),['machine-A:t2:100']);
assert.equal(retireRecords(pending,[{address,state:'live',created_ms:200}],remote,900000000).records['machine-A:t1:200'].goneAt,undefined);
const local=[{address,app:'claude-code',status:'idle'}];
const activity=(previous,status,seen)=>observeAttention(previous,local,[{address,created_ms:88,
  state:'live',status,turn:7,labels:{'herdr.seen':String(seen)}}],null,remote);
const finished=activity(activity(null,'working',6).state,'done',6);
assert.equal(finished.agents[0].status,'done');
assert.equal(activity(finished.state,'done',7).agents[0].status,'idle','matching Core acknowledgement');
assert.equal(activity(activity(null,'working',7).state,'done',7).agents[0].status,'done','stale seen value');
// 2.9.4 stored work transitions without the per-result acknowledgement fields.
// The primary client saw the Claude turn, but another viewer still had it unread.
const cached={schema:1,records:{'machine-A:t1:88':{word:'done',turn:7,working:false,unread:true}}};
assert.equal(activity(cached,'done',7).agents[0].status,'idle','exact legacy acknowledgement');
assert.equal(activity(cached,'done',6).agents[0].status,'done','previous acknowledgement is not enough');
assert.equal(activity(cached,'done',8).agents[0].status,'done','mismatched acknowledgement stays unread');
assert.equal(activity(cached,'idle',undefined).agents[0].status,'done','no evidence of reading');
const replayed={schema:1,records:{'machine-A:t1:88':{word:'done',turn:6,working:false,unread:true}}};
const replay=activity(replayed,'done',7);
assert.equal(replay.agents[0].status,'done','counter update alone cannot validate the old result');
assert.equal(activity(replay.state,'done',7).agents[0].status,'done','later redraw keeps the original turn');
