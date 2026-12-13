import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {join,dirname} from "node:path";
const calls=[],actions=new Map(),labels=[],snapshots=[];
const layout={id:"sidebar",size:{px:305},theme:{dark:"ultra-brown",light:"ultra-pink"}};
const colors=JSON.parse(await readFile(join(process.env.CHROME_HOME,"../../themes/ultra-nova.json"),"utf8")).colors;
let props={footer:true}, data={};
let raw=await readFile(join(process.env.CHROME_HOME,"../../layouts/ultra-herdr.json"),"utf8");
const original=raw, messages=[];
const noop=()=>{};
const overlays=[];
const attached=new WeakSet();
function element(){
  let id;
  const el=new Proxy({}, {get:(_,key)=>{
    if(key==="id")return val=>{id=val;return el;};
    if(key==="child" || key==="children")return val=>{
      assert(!attached.has(el),"a GPUI child cannot be edited after attachment");
      for(const x of key==="child"?[val]:val){
        if(typeof x==="string")labels.push(x);
        if(x && typeof x==="object")attached.add(x);
      }
      return el;
    };
    if(key==="when")return (ok,f)=>ok?f(el):el;
    if(key==="on_click")return fn=>{if(id)actions.set(id,fn);return el;};
    return ()=>el;
  }});
  return el;
}
const api={checking:()=>true,window:()=>({platform:"macos"}),props:()=>props,settings:()=>({dark:true}),
  layout:()=>layout,theme:()=>colors,updates:()=>({app:{}}),shared:k=>data[k],run:(name,args)=>calls.push([name,args]),
  appHome:()=>"/test",keys:noop,notify:x=>messages.push(x),panes:noop,
  readTextFile:async()=>raw,writeTextFile:async(path,updated,expected)=>{
    assert.equal(path,"/test/layouts/ultra-herdr.json"); assert.equal(expected,raw);raw=updated;
  },exec:noop,closeOverlay:noop,setShared:noop,themes:noop,home:noop,
  hc:noop,openOverlay:spec=>overlays.push(spec),agents:noop,spaces:noop,terminals:noop,focused:noop,knownAgents:noop,machines:noop,pickFolder:noop,terminalRows:noop};
const menuArt=new Set(),brandArt=new Set();
const mocks={"gpui-kit":{View:class{},PathBuilder:{},div:element,image:path=>{brandArt.add(path);return element();},svg:path=>{menuArt.add(path);return element();}},
  "gpui-base":{h_flex:element,v_flex:element,ScrollHandle:{},InputState:{},Input:{new:element},
    TextareaState:{},Textarea:{},TextView:{markdown:(id,text)=>{snapshots.push(text);return element();}}},herdr:api};

async function load(home){
  const cache=new Map();
  async function link(name){
    if(cache.has(name))return cache.get(name);
    const mock=mocks[name];
    const mod=mock?new vm.SyntheticModule(Object.keys(mock),function(){
      for(const [k,v] of Object.entries(mock))this.setExport(k,v);
    }):new vm.SourceTextModule(await readFile(join(home,name),"utf8"));
    cache.set(name,mod);return mod;
  }
  const mod=await link("./main.js");await mod.link(link);await mod.evaluate();
  const view=new mod.namespace.default();
  if(cache.has("./nova.js")){
    const {novaWorkspace,projectIcons,projectSymbol,splitIndex}=cache.get("./nova.js").namespace;
    assert.equal(new Set(projectIcons.map(x=>x[0])).size,40);
    for(const [icon] of projectIcons) assert.match(await readFile(join(process.env.CHROME_HOME,"ui-"+icon+".svg"),"utf8"),/<svg/);
    assert.equal(projectSymbol({name:"Demo_STT"}),"mic");
    assert.equal(projectSymbol({name:"Demo_STT"},{symbol:"bot"}),"bot");
    assert.equal(projectSymbol({name:"Demo_STT"},{photo:"data/p.png"}),null);
    assert.equal(projectSymbol({}, {logo:"🎙️"}),"mic");
    assert.equal(projectSymbol({}, {logo:"🍀"}),"clover");
    assert.equal(projectSymbol({}, {logo:"🍀",symbol:""}),null);
    assert.equal(projectSymbol({}, {logo:"CS"}),null);
    const ps=[{tab:"sv/a",terminal:"sv/t1",pane:"sv/p1"},{tab:"sv/a",terminal:"sv/t2",pane:"sv/p2"}];
    const views={"sv/a":[["sv/t1",0,0,.25,1],["sv/t2",.25,0,.75,1]]};
    assert.equal(splitIndex(ps,views).get("sv/a").cells[1][3],.75);
    assert.equal(splitIndex(ps.slice(1),views).size,0);
    assert.equal(splitIndex(ps,{"sv/a":[views["sv/a"][0],views["sv/a"][0]]}).get("sv/a").cells,null);
    assert.equal(splitIndex([ps[0],{pane:"sv/p2",tab:"sv/a",focused:true}],{}).get("sv/a").focused,"sv/p2");
    assert.equal(splitIndex([{...ps[0],terminal:"sv/t9"},ps[1]],views).get("sv/a").cells,null);
    const root={theme:{light:"ultra-nova",dark:"ultra-nova"},children:[{id:"sidebar",children:[{id:"brand",content:{mod:"ultra-chrome"}}]}]};
    assert.equal(novaWorkspace(root),true);
    for(const theme of ["ultra-brown","ultra-blue","ultra-pink","ultra-red","graphite","paper"])
      assert.equal(novaWorkspace({...root,theme}),false);
    assert.ok(!novaWorkspace({...root,children:[]}));
  }
  if(cache.has("./theme-choice.js"))view.pick=cache.get("./theme-choice.js").namespace.chooseTheme;
  if(cache.has("./timeline-view.js")){
    const {detailBlock}=cache.get("./timeline-view.js").namespace;
    detailBlock("a",colors,"답변","**text** ![image](https://example.org/image)",true);
    assert.ok(snapshots[0].includes("**text**") && !snapshots[0].includes("!["));
  }
  return view;
}
const rayTheme=JSON.parse(await readFile(join(process.env.CHROME_HOME,"../../themes/ultra-ray.json"),"utf8"));
assert.equal(rayTheme.background,"#000000");
assert.equal(rayTheme.colors.background,"#000000");
assert.notEqual(rayTheme.colors.chrome,rayTheme.background);
const chrome=await load(process.env.CHROME_HOME);
chrome.render({});
assert.deepEqual([...actions.keys()].filter(x=>x.startsWith("ultra-theme-")),
  ["blue","pink","brown","nova","ray","default"].map(x=>"ultra-theme-"+x));
actions.get("ultra-theme-nova")();
assert.deepEqual(calls,[["ultra-chrome.theme-nova",undefined]]);
await chrome.pick("nova");
assert.deepEqual(JSON.parse(raw).theme,{light:"ultra-nova",dark:"ultra-nova"});
await chrome.pick("ray");
assert.deepEqual(JSON.parse(raw).theme,{light:"ultra-ray",dark:"ultra-ray"});
assert.match(raw,/"veil": 0.28/);
await chrome.pick("pink");
assert.doesNotMatch(raw,/"veil": 0.28/);
assert.deepEqual(JSON.parse(raw).theme,{light:"ultra-pink",dark:"ultra-pink"});
await chrome.pick("default");
assert.deepEqual(JSON.parse(raw).theme,{light:"paper",dark:"graphite"});
await chrome.pick("brown");
assert.equal(raw,original);
assert.equal(messages.length,0);
await chrome.pick("../bad");
assert.equal(messages.length,1);
assert.equal(raw,original);
assert.equal(layout.theme.dark,"ultra-brown");
props={};chrome.render({});
assert.ok(!labels.includes("NOVA"));
layout.theme.dark="ultra-nova";
const now=Date.now();
data["ultra.pm.meters.v1"]={providers:{codex:{verified:true,week:{at:now,pct:14,resets:now+600000}}}};
chrome.render({});
assert.ok(labels.includes("NOVA") && labels.some(x=>x.includes("14%")));
brandArt.clear();labels.length=0;
layout.theme.dark="ultra-ray";chrome.render({});
assert.ok(brandArt.has("frame/welcome/herdr.png"));
assert.deepEqual(labels,["Ultra Herdr","RAY"]);
assert.ok(actions.has("search")&&actions.has("sidebar-toggle"));
data["ultra.pm.meters.v1"].providers={claude:{week:{at:now,pct:42,resets:now+600000}}};
labels.length=0;
chrome.render({});
assert.deepEqual(labels,["Ultra Herdr","RAY"]);
labels.length=0;
data["names.hidden"]=true;
layout.theme.dark="ultra-nova";
chrome.render({});
assert.ok(!labels.some(x=>x.includes("42%")));
data={};props={sidebarViews:true,tools:true};chrome.init({},{});
for (const theme of ["ultra-ray","ultra-nova","ultra-pink","ultra-brown","ultra-blue","graphite"]) {
  layout.theme.dark=theme;
  labels.length=0;actions.clear();chrome.render({});
  for(const id of ["work","manage","panels","settings"]){
    actions.get("ultra-action-"+id)();
    assert.equal(overlays.at(-1).props.category,id);
  }
  assert(!labels.includes("Ultra 목록")&&!labels.includes("Power Tools 목록"));
}
layout.size.px=44;actions.clear();chrome.render({});
assert.deepEqual([...actions.keys()],["ultra-action-work"]);
layout.size.px=305;
layout.theme.dark="ultra-ray";
props={communityTools:true};chrome.init({},{});
for(const [category,expected] of [["work","tool-timeline"],["manage","tool-sessions"],["panels","tool-low-files"],["settings","tool-appsettings"]]){
  chrome.render({});
  const event={notify:noop};
  actions.get("ultra-tool-section-"+category)({},event);
  menuArt.clear();
  actions.clear();labels.length=0;
  chrome.render({});
  assert(actions.has(expected));
  if(category==="work"&&process.env.TEST_DEVICE){
    const device=process.env.TEST_DEVICE;
    assert.ok(labels.includes(device));
    for(const id of ["extensions","search","skills","titles","map"])
      assert.equal(actions.has("tool-"+id),device!=="HOME",device+" "+id);
    assert.ok(labels.includes(device==="Mac"?"⇧⌘U":"Alt Shift U"));
  }
  assert(!menuArt.has("mods/ultra-chrome/undefined.svg"));
  if(category==="panels"){
    assert.ok(actions.has("tool-splits"));
    for(const icon of ["ui-folder-open","search","git-branch","ui-notebook-pen","ui-panel-top","ui-panel-bottom"])
      assert.ok(menuArt.has("mods/ultra-chrome/"+icon+".svg"));
  }
}
layout.theme.dark="ultra-nova";
props={tool:"todo"};
const tools=await load(join(dirname(process.env.CHROME_HOME),"ultra-tools"));
const cx={notify:noop};
tools.doc={items:[{text:"Open",id:"0"},{text:"Finished",done:true,id:"1"}]};
tools.field={value:()=>""};
tools.todos();assert.ok(labels.includes("Finished"));
actions.get("fold-done")({},cx);
labels.length=0;tools.todos();
assert.ok(labels.includes("Open") && !labels.includes("Finished"));
layout.theme.dark="ultra-brown";
labels.length=0;tools.todos();
assert.ok(labels.includes("Finished"));
assert.equal(tools.doc.items.length,2);
assert.equal(calls.length,1,"view changes must not dispatch session actions");
console.log("NOVA: opt-in selection, usage privacy, theme isolation and non-destructive task folding OK");
