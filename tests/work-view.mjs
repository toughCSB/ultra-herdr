import assert from 'node:assert/strict';
import {join} from 'node:path';
const {workView,machineLabel,providerKey,statusOf}=await import(join(process.env.MOD_HOME,'work-roster.js'));
const spaces=[{id:'home/one',machine:'home',folder:'/one'},{id:'home/two',machine:'home',folder:'/two'}];
const archive={schema:1,machines:{home:{coreId:'A',connected:true}},records:{
  'A:two':{coreId:'A',spaceId:'two',folder:'/two',archived:{value:true}}
}};
const agents=['one','two','one'].map((space,i)=>({address:'home/t'+i,space:'home/'+space,status:'idle'}));
const terminals=agents.map(({address},i)=>({address,state:'live',status:i===0?'error':'working'}));
const panes=agents.slice(0,2).map(({address},i)=>({terminal:address,pane:'p'+i}));
const snapshot={spaces,archive,agents:[...agents,agents[0]],terminals,panes};
const view=workView(snapshot);
assert.deepEqual(view.openSpaces,[spaces[0]]);
assert.deepEqual(view.rows.map(a=>a.address),['home/t0','home/t1']);
assert.deepEqual(view.visible.map(a=>a.status),['blocked']);
assert.equal(statusOf(view.rows),'blocked');
assert.equal(agents[0].status,'idle');
assert.equal(workView({...snapshot,panes:[]}).rows.length,0);
assert.deepEqual(['home','HOME','mac','sV','custom-X',null].map(m=>machineLabel(m,'Mac')),
  ['HOME','HOME','Mac','SV','custom-X','Mac']);
assert.equal(providerKey({app:'antigravity'}),providerKey({program:{key:'agy'}}));
assert.equal(providerKey({app:'claude-code'}),providerKey({app:'Claude'}));
