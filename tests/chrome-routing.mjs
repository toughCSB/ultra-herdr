import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const path = process.env.CHROME_HOME ? process.env.CHROME_HOME + "/menu.js"
  : new URL("../src/mods/ultra-chrome/menu.js", import.meta.url);
const source = await readFile(path, "utf8");
const calls = [];
const mocks = {
  "./release.js": {DEVICE:"Mac"},
  "./nova.js": {currentTheme:()=>"",novaEnabled:()=>false,chip:()=>{},glyph:()=>{},sidebarColors:t=>t},
  "./brand.js": {find:()=>null,narrow:()=>false},
  "gpui-kit": {div:()=>{}},
  "gpui-base": {h_flex:()=>{},v_flex:()=>{}},
  herdr: {theme:()=>{},run:()=>{},props:()=>{},shared:()=>{},layout:()=>{},
    focused:()=>({pane:"p1",terminal:"t1",tab:"tab1",space:"space1"}),
    openOverlay:spec=>calls.push(spec),closeOverlay:()=>{}}
};
const entry = new vm.SourceTextModule(source);
await entry.link(name => {
  const values = mocks[name];
  assert(values, name);
  return new vm.SyntheticModule(Object.keys(values), function () {
    for (const [key,value] of Object.entries(values)) this.setExport(key,value);
  });
});
await entry.evaluate();
const {overlayForTool,showTool}=entry.namespace;
const focus=mocks.herdr.focused();
assert.deepEqual(overlayForTool("pane-menu",[],focus),{
  mod:"ultra-tools",kind:"popup",width:316,height:500,
  props:{tool:"menu",tab:"pane",target:{pane:"p1",terminal:"t1"}}
});
assert.equal(overlayForTool("tab-menu",[],focus).height,320);
assert.equal(overlayForTool("project-menu",[],focus).props.target.id,"space1");
assert.equal(overlayForTool("pane-menu",[],{}),null);
assert.deepEqual([overlayForTool("quota",[],focus).width,overlayForTool("splits",[],focus).width,
  overlayForTool("chat",[],focus).width],[476,700,600]);
assert.deepEqual([overlayForTool("notes",[],focus).height,overlayForTool("prompts",[],focus).height,
  overlayForTool("identity",[],focus).height],[580,714,706]);
assert.equal(overlayForTool("quota-codex",[],focus).props.provider,"codex");
assert.equal(overlayForTool("usage-claude",[],focus).props.provider,"claude");
assert.deepEqual(overlayForTool("timeline",[],focus).props,{tool:"timeline",scope:"all"});
assert.equal(overlayForTool("tools-work",[],focus).props.category,"work");
assert.equal(overlayForTool("unknown",[],focus),null);
showTool("pane-menu",[]);
assert.equal(calls.length,1);
assert.equal(calls[0].props.target.terminal,"t1");
console.log("Chrome menu routing and caller-specific geometry OK");
// The command host owns recovery and palette timers. Rendering the footer is
// not required to initialize or refresh either service.
const services=new vm.SourceTextModule(await readFile(process.env.CHROME_HOME+"/services.js","utf8"));
const timers=new Map(),delayed=[],runs=[],jobs=[];
let codexTerminals=[];
const api={theme:()=>({background:"#000",foreground:"#fff"}),panes:()=>[{terminal:"t1"},{terminal:"sv/t1"}],
  terminals:()=>codexTerminals,appHome:()=>"/test",shared:()=>null,setShared:()=>{},notify:()=>{},checking:()=>false,
  exec:async(cmd,[file,data])=>{
    runs.push([file,JSON.parse(data)]);
    return {code:0,stdout:JSON.stringify(file.endsWith("recovery.mjs")?{events:[],errors:[]}:
      {written:2,skipped:0,protected:0,failed:0})};
  }};
const ctx={notify(){},timer:{every:(ms,fn)=>timers.set(ms,fn),after:(ms,fn)=>delayed.push([ms,fn])},spawn:fn=>jobs.push(fn(ctx))};
await services.link(name=>{
  const values=name==="herdr"?api:{currentTheme:()=>"ultra-brown"};
  return new vm.SyntheticModule(Object.keys(values),function(){
    for(const [k,v] of Object.entries(values))this.setExport(k,v);
  });
});
await services.evaluate();
const service=services.namespace.startServices(ctx);
services.namespace.syncTerminalColors(service,ctx);
services.namespace.syncTerminalColors(service,ctx);
codexTerminals=[{address:"t1",state:"live",status:{app:"codex",state:"working"},status_ms:10}];
services.namespace.syncCodexTasks(service,ctx);
services.namespace.syncCodexTasks(service,ctx);
assert.equal(delayed.length,0,"Initial Codex snapshot must not queue a duplicate scan");
await Promise.all(jobs);
assert.equal(runs.length,2);
assert.deepEqual(runs[0][1].addresses,["t1"]);
assert.deepEqual(runs[1][1].addresses,["sv/t1","t1"]);
services.namespace.syncTerminalColors(service,ctx);
assert.equal(runs.length,2);
codexTerminals=[{address:"t1",state:"live",status:{app:"codex",state:"idle"},status_ms:20}];
services.namespace.syncCodexTasks(service,ctx);
assert.equal(delayed.length,1,"Codex working->idle transition must schedule an immediate task scan");
delayed.shift()[1](ctx);
await Promise.all(jobs);
assert.equal(runs.length,3);
timers.get(30000)(ctx);
timers.get(15000)(ctx);
await Promise.all(jobs);
assert.equal(runs.length,5);
