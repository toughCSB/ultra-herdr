import vm from 'node:vm';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const file=process.cwd()+'/src/mods/ultra-tools/';
const source=await readFile(file+'sessions.js','utf8');
const model=await import(pathToFileURL(file+'sessions-model.mjs'));
const id='01900001-0000-7000-8000-000000000008';
const calls=[];
let remote=[];
const item={agent:'Codex',id,cwd:'/work/project',title:'기존 대화',at:100};
const element=()=>{let el;el=new Proxy({}, {get:(_,key)=>{
  if(key==='when')return (yes,fn)=>yes?fn(el):el;
  return ()=>el;
}});return el;};
const host={space:{id:'sp1',machine:null,folder:'/work/project'},on:null,closed:false,busy:false,
  field:{value:()=>'',blur:()=>{}},handle:{focus:()=>{}},dismiss:()=>calls.push(['dismiss']),
  job(_cx,fn){this.busy=true;this.pending=Promise.resolve().then(fn).finally(()=>{this.busy=false;});}};
const cx={notify:()=>{}};
const herdr={agents:()=>[],checking:()=>false,machines:()=>[{name:null,layout:'ready'}],
  spaces:()=>[host.space],terminals:()=>remote,panes:()=>[],shared:()=>null,theme:()=>({}),
  run:(name,args)=>calls.push([name,args]),
  exec:async(_command,args)=>{
    const request=JSON.parse(args.at(-1));
    return {code:0,stdout:JSON.stringify(request.action==='list'?{rows:[item],issues:[],live:{}}:{ok:true,live:{}})};
  }};
const ui={button:element,device:(_on,local)=>local,input:element,label:element,line:element,
  list:element,note:element,row:element};
const modules={'gpui-kit':{div:element},herdr,'./release.js':{DEVICE:'Mac'},
  './archive-state.js':{resolveArchive:()=>({bySpace:new Map()})},'./ui.js':ui,
  './sessions-model.mjs':model};
const context=vm.createContext({Date,Math,Map,Set,String,JSON,Promise,Error,Object,RegExp,console});
const bindings=Object.fromEntries(Object.entries(modules).map(([key,value])=>[key,new vm.SyntheticModule(Object.keys(value),function(){
  for(const [name,v] of Object.entries(value))this.setExport(name,v);
},{context})]));
const mod=new vm.SourceTextModule(source,{context});
await mod.link(name=>bindings[name]);
await mod.evaluate();
const picker=new mod.namespace.Sessions(host);
picker.start(cx);
await host.pending;
assert.equal(picker.entries.length,1);
assert.ok(picker.render(cx).length>3);
picker.choose(picker.entries[0],cx);
assert.ok(picker.render(cx).length>3);
picker.open(cx);
await host.pending;
assert.equal(calls.find(c=>c[0]==='tab.new')?.[1].argv.join(' '),'codex --no-daemon resume '+id);
assert.equal(calls.find(c=>c[0]==='tab.new')?.[1].space,'sp1');
calls.length=0;
remote=[{address:'t1',state:'live',pid:1,created_ms:2,cwd:'/work/project',status:{app:'codex'},
  foreground:{pid:3,cwd:'/work/project'},labels:{}}];
picker.open(cx);
await assert.rejects(host.pending,/대화 ID/);
assert.equal(calls.length,0);
console.log('sessions UI and guarded resume passed');
