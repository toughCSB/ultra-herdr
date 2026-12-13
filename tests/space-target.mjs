import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const home=process.env.SPACES_HOME;
if(!home)throw new Error('SPACES_HOME must point to the built spaces mod');
async function setup(device){
 const handlers=new Map(),calls=[];let focusMachine='sv';
 function element(){
  const node={};let el;
  el=new Proxy(node,{get:(_obj,key)=>{
   if(key==='id')return id=>{node.id=id;return el;};
   if(key==='when')return (condition,fn)=>condition?fn(el):el;
   if(key==='on_click')return fn=>{if(node.id)handlers.set(node.id,fn);return el;};
   return ()=>el;
  }});return el;
 }
 const herdr={spaces:()=>[],agents:()=>[],terminals:()=>[],panes:()=>[],focused:()=>({space:focusMachine+'/selected'}),
  machines:()=>[],run:(name,args)=>calls.push({name,args,target:args&&Object.hasOwn(args,'machine')?args.machine||null:focusMachine}),
  openOverlay:()=>{},exec:()=>{},hc:()=>{},theme:()=>({}),shared:()=>null,setShared:()=>{},watchFolder:()=>{},window:()=>({}),layout:()=>({})};
 const modules={'gpui-kit':{View:class{},div:element,image:element,svg:element},'gpui-base':{v_flex:element,h_flex:element,ScrollHandle:{}},
  herdr,'./release.js':{DEVICE:device}};
 const context=vm.createContext({Date,Math,Set,Map,console,localStorage:{getItem:()=>null,setItem:()=>{}}});
 const cache=new Map(Object.entries(modules).map(([name,exports])=>[name,new vm.SyntheticModule(Object.keys(exports),function(){
  for(const [key,value] of Object.entries(exports))this.setExport(key,value);
 },{context})]));
 async function link(name){
  if(!cache.has(name)){
   const mod=new vm.SourceTextModule(await readFile(home+'/'+name.slice(2),'utf8'),{context});cache.set(name,mod);await mod.link(link);
  }
  return cache.get(name);
 }
 const mod=new vm.SourceTextModule(await readFile(home+'/main.js','utf8'),{context});await mod.link(link);await mod.evaluate();
 const view=new mod.namespace.default();
 Object.assign(view,{machines:[{name:'sv',state:'connected'},{name:'mac',state:'connected'}],machineLayouts:[],
  modelSpaces:[],shown:new Set(),folded:new Set(),agentsByMachine:new Map(),ordered:()=>[],connected:()=>true});
 view.grouped({},false);
 const machineHandlers=new Map(handlers);view.grouped=()=>[];view.render({timer:{after:()=>{}}});
 for(const [id,fn] of machineHandlers)handlers.set(id,fn);
 return {click(id,machine){focusMachine=machine;let stopped=false;
  assert.ok(handlers.has(id),'Missing actual click handler '+id);
  handlers.get(id)({}, {stop_propagation:()=>{stopped=true;}});
  return {call:calls.at(-1),stopped};
 }};
}
for(const device of ['HOME','Mac','SV']){
 const ui=await setup(device);
 for(const focused of ['sv','mac',null]){
  for(const id of ['machine-add-local','machine-new-local','space-new']){
   const {call,stopped}=ui.click(id,focused);
   assert.equal(call.name,'space.new');
   assert.equal(call.target,null,`${device} ${id} incorrectly follows focused ${focused}`);
   assert.equal(call.args.machine,'','Local machine must be explicit, including before any local space exists');
   if(id==='machine-add-local')assert.equal(stopped,true,'The plus must not fold its machine header');
  }
 }
 for(const machine of ['sv','mac'])for(const id of ['machine-add-'+machine,'machine-new-'+machine]){
  assert.equal(ui.click(id,machine==='sv'?'mac':'sv').call.target,machine,'A remote plus must keep its own machine');
 }
 console.log('PASS '+device+' local, empty, global and remote plus buttons target their machines');
}
console.log('SPACE_MACHINE_TARGET_REGRESSIONS_OK');
