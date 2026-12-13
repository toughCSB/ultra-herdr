import {linker} from './helpers/linker.mjs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const home=process.env.MOD_HOME;
if(!home)throw new Error('MOD_HOME must point to a test bundle');
const source=await readFile(home+'/main.js','utf8');
let terminalList=[],paneList=[],agentList=[],ids=[],calls=[];
const shared={'agents.sort':'priority','ultra.archive.v1':{schema:1,machines:{'@local':{coreId:'local'},sv:{coreId:'sv'}},records:{},pending:[]}};
function element(){const el=new Proxy({}, {get:(_o,key)=>{
 if(key==='when')return (yes,fn)=>yes?fn(el):el;
 if(key==='id')return id=>{ids.push(id);return el;};
 return ()=>el;
}});return el;}
const root={address:'sv/root',parent:null,state:'live',created_ms:1,turn:0,status:'idle'};
const worker={address:'sv/worker',parent:root.address,state:'live',created_ms:2,status:null,name:'preview'};
const nested={address:'sv/nested',parent:root.address,state:'live',created_ms:3,status:'idle',name:'design-agent'};
const leaf={...worker,address:'sv/leaf',parent:nested.address};
const pane=t=>({pane:'p-'+t.address,terminal:t.address,tab:'tab',program:{name:'Terminal'}});
const agent=t=>({address:t.address,pane:pane(t).pane,space:'space',space_name:'Project',tab:'tab',tab_name:'Main',
 status:t.status??'idle',seq:1,program:{name:'Claude',key:'claude',agent:true}});
const herdr={agents:()=>agentList,terminals:()=>terminalList,panes:()=>paneList,focused:()=>({}),
 spaces:()=>[{id:'space',name:'Project',machine:'sv',tabs:[{id:'tab',name:'Main'}]}],
 run:(name,args)=>calls.push({name,args}),theme:()=>({}),shared:key=>shared[key],setShared:(key,v)=>shared[key]=v,
 setAgentOrder:()=>{},openOverlay:()=>{},closeOverlay:()=>{},props:()=>({}),window:()=>({}),
 layout:()=>({id:'sidebar',size:{px:300}}),notify:()=>{},hc:async()=>({code:0}),checking:()=>true};
const context=vm.createContext({Date,Math,Set,Map,console,localStorage:{getItem:()=>null,setItem:()=>{}}});
const modules={'gpui-kit':{View:class{},div:element,image:element,svg:element},'gpui-base':{ScrollHandle:{new:()=>({})},h_flex:element,v_flex:element},herdr};
const mocks=Object.fromEntries(Object.entries(modules).map(([name,exports])=>[name,new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,v] of Object.entries(exports))this.setExport(key,v);},{context})]));
const link=linker(home,context,mocks);
const mod=new vm.SourceTextModule(source,{context});await mod.link(link);await mod.evaluate();
const view=new mod.namespace.default();view.init({}, {timer:{every:()=>{}}});
const failures=[];
function check(name,fn){try{fn();console.log('PASS '+name);}catch(e){failures.push(name+': '+e.message);console.error('FAIL '+name+': '+e.message);}}
function render(){ids=[];view.render({notify:()=>{}});return ids;}
function children(){return render().filter(id=>id.startsWith('sub-')).map(id=>id.slice(4));}

terminalList=[root,worker];paneList=[pane(root)];agentList=[agent(root)];view.listed=new Map([[root.address,'idle']]);
check('background terminals without real panes stay out of the child list',()=>assert.deepEqual(children(),[]));
check('clicking a row after its pane closes never creates another pane',()=>{calls=[];view.showSubTerminal(worker.address);assert.equal(calls.length,0);});
paneList.push(pane(worker));
check('an existing child pane is listed and focused without creating a pane',()=>{
 assert.deepEqual(children(),[worker.address]);
 calls=[];view.showSubTerminal(worker.address);assert.equal(calls.length,1);assert.equal(calls[0].name,'pane.focus');assert.equal(calls[0].args.pane,pane(worker).pane);
});
paneList=[pane(root)];
check('a closed pane disappears while its background process stays live',()=>assert.deepEqual(children(),[]));

terminalList=[root,nested,leaf];paneList=terminalList.map(pane);agentList=[agent(root),agent(nested)];
check('a nested agent and its child are each rendered only once',()=>{
 const rows=render();
 for(const address of [root.address,nested.address,leaf.address])assert.equal(rows.filter(id=>id==='ag-'+address||id==='sub-'+address).length,1,address+' appears more than once');
});
check('the nested agent owns its own child branch',()=>{
 try{
  view.folded.add(root.address);assert.deepEqual(children(),[leaf.address]);
  view.folded.clear();view.folded.add(nested.address);assert.deepEqual(children(),[]);
 }finally{view.folded.clear();}
});
view.pins=[nested.address];
check('pinning a nested agent does not duplicate its child branch',()=>{
 const rows=render();assert.equal(rows.filter(id=>id==='sub-'+leaf.address).length,1);
});
view.pins=[];
terminalList=[root,{...worker,status:'blocked'}];paneList=[pane(root)];agentList=[agent(root)];
check('hidden background status does not turn an idle visible session into Needs you',()=>{
 const rows=render();assert.ok(!rows.includes('group-sec-4'));assert.ok(rows.includes('group-sec-1'));
});
terminalList=[root,{...worker,state:'finished'}];paneList=[pane(root),pane(worker)];agentList=[agent(root)];
check('finished children cannot be focused or listed',()=>{
 calls=[];view.showSubTerminal(worker.address);assert.equal(calls.length,0);assert.deepEqual(children(),[]);
});
terminalList=[root,{...worker,status:'blocked'}];paneList=[pane(root)];agentList=terminalList.map(agent);
check('a status report without a real pane does not create an agent row',()=>{
 const rows=render();assert.ok(!rows.includes('ag-'+worker.address));assert.ok(!rows.includes('group-sec-4'));
});
terminalList=[root,worker,{...leaf,parent:worker.address}];paneList=[pane(root),pane(leaf)];agentList=[agent(root)];
check('a visible grandchild behind a hidden helper is still listed once',()=>{
 assert.deepEqual(children(),[leaf.address]);
});
terminalList=[{...root,parent:worker.address},worker];paneList=[pane(root)];agentList=[agent(root)];
check('malformed parent cycles cannot recurse forever or duplicate rows',()=>{
 assert.deepEqual(children(),[]);
});
terminalList=[root,worker];paneList=[pane(root),{...pane(worker),tab:'another-tab'}];agentList=[agent(root)];
check('a child in another existing tab focuses that tab without another split',()=>{
 calls=[];view.showSubTerminal(worker.address);assert.equal(calls.length,1);assert.equal(calls[0].name,'pane.focus');assert.equal(calls[0].args.pane,pane(worker).pane);
});
if(failures.length)throw new Error(failures.join('\n'));
console.log('CHILD_PROJECTION_OK');
