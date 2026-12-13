import {linker} from './helpers/linker.mjs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const home=process.env.MOD_HOME;
if (!home) throw new Error('MOD_HOME must point to the built test bundle');
const source=await readFile(home+'/main.js','utf8');
const archive=await readFile(home+'/archive-state.js','utf8');
const commands=[],handlers=[],warnings=[];
function element(){const el=new Proxy({}, {get:(_obj,key)=>{
 if(key==='when')return (condition,fn)=>condition?fn(el):el;
 if(key==='on_click')return fn=>{handlers.push(fn);return el;};
 return ()=>el;
}});return el;}
const parent={address:'sv/t-parent',parent:null,state:'live'};
const child={address:'sv/t-child',parent:parent.address,state:'live',status:'working',name:'omo'};
let paneList=[{pane:'sv/p-parent',terminal:parent.address,tab:'sv/tab-parent'},{pane:'sv/p-child',terminal:child.address,tab:'sv/tab-child'}];
const calls=[];
let terminalList=[parent,child];
const herdr={agents:()=>[],terminals:()=>terminalList,panes:()=>paneList,focused:()=>({terminal:'t-other',tab:'other'}),
 spaces:()=>[{id:'sv/space',tabs:[{id:'sv/tab-parent'},{id:'sv/tab-child'}]}],run:(name,args)=>calls.push({name,args}),
 theme:()=>({}),shared:()=>null,setShared:()=>{},setAgentOrder:()=>{},openOverlay:()=>{},closeOverlay:()=>{},props:()=>({}),window:()=>({}),layout:()=>({}),notify:value=>warnings.push(value),hc:async()=>({code:0}),checking:()=>true};
const modules={'gpui-kit':{View:class{},div:element,image:element,svg:element},'gpui-base':{ScrollHandle:{new:()=>({})},v_flex:element,h_flex:element},herdr};
const context=vm.createContext({Date,Math,Set,Map,console});

const mocks=Object.fromEntries(Object.entries(modules).map(([name,exports])=>[name,new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value] of Object.entries(exports))this.setExport(key,value);},{context})]));
const link=linker(home,context,mocks);
const mod=new vm.SourceTextModule(source,{context});await mod.link(link);await mod.evaluate();
const view=new mod.namespace.default();view.listed=new Map();
view.subRow({}, {t:child,lines:[]},null,false);
handlers[0]();
assert.ok(!calls.some(c=>c.name==='terminal.peek'),'Existing OMO worker opens a duplicate peek overlay');
assert.ok(calls.some(c=>c.name==='pane.focus'&&c.args.pane==='sv/p-child'),'Existing worker must reuse its real pane');
console.log('EXISTING_WORKER_REUSES_PANE_OK');
calls.length=0;handlers.length=0;paneList=paneList.filter(p=>p.terminal!==child.address);
view.subRow({}, {t:child,lines:[]},null,false);handlers[0]();
assert.ok(!calls.some(c=>['terminal.peek','tab.new','pane.split','terminal.open'].includes(c.name)),'Navigation must not create another process/tab');
assert.equal(calls.length,0,'A hidden worker must not acquire a pane through sidebar navigation');
console.log('HIDDEN_WORKER_STAYS_BACKGROUND_OK');
calls.length=0;handlers.length=0;
const grandparent={address:'sv/t-grand',state:'live'};
terminalList=[grandparent,{...parent,parent:grandparent.address},child];
paneList=[{pane:'sv/p-grand',terminal:grandparent.address,tab:'sv/tab-grand'}];
view.subRow({}, {t:child,lines:[]},null,false);handlers[0]();
assert.equal(calls.length,0,'An ancestor pane must not be used to create another split');
console.log('ANCESTOR_DOES_NOT_CREATE_SPLIT_OK');
for(const name of ['missing','cycle']){
 calls.length=0;handlers.length=0;warnings.length=0;paneList=[];
 terminalList=name==='cycle'?[{...parent,parent:child.address},child]:[parent,child];
 view.subRow({}, {t:child,lines:[]},null,false);handlers[0]();
 assert.equal(calls.length,0,'Unrelated focused pane was modified');
 assert.equal(warnings.length,0);
 console.log('UNAVAILABLE_PARENT_SAFE_OK',name);
}
