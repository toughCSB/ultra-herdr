import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {linker} from "./helpers/linker.mjs";

const spaceRows=[
  {id:"s1",name:"Alpha",folder:"/projects/alpha",machine:null,tabs:[{id:"tab1"}]},
  {id:"s2",name:"Beta",folder:"/projects/beta",machine:"sv",tabs:[{id:"tab2"}]}
];
const paneRows=[
  {pane:"p1",terminal:"t1",tab:"tab1",cwd:"/projects/alpha",zoomed:false},
  {pane:"p2",terminal:"sv/t2",tab:"tab2",cwd:"D:\\Projects\\beta",zoomed:false}
];
const terminalRows=[
  {address:"t1",parent:null,labels:{}},
  {address:"sv/t2",parent:"sv/t0",labels:{}},
  {address:"sv/t0",parent:null,labels:{}}
];
const commands=[],overlays=[],sharedState=new Map();
let currentProps={tab:"pane",target:{pane:"p1",terminal:"t1"}};
const herdr={
  checking:()=>true,
  shared:key=>sharedState.get(key),setShared:(key,value)=>sharedState.set(key,value),
  spaces:()=>spaceRows,panes:()=>paneRows,terminals:()=>terminalRows,
  focused:()=>({space:"s2",tab:"tab2",pane:"p2",terminal:"sv/t2"}),
  props:()=>currentProps,run:(name,args)=>commands.push([name,args]),
  openOverlay:args=>overlays.push(args),theme:()=>({}),
  exec:async()=>({code:0,stdout:"opened"})
};
const noop=()=>{};
const ui={button:()=>({child:noop}),input:noop,line:noop,list:noop,note:noop,row:noop};
const context=vm.createContext({});
const fake=(api)=>new vm.SyntheticModule(Object.keys(api),function(){
  for(const [k,v] of Object.entries(api))this.setExport(k,v);
},{context});
const src=await readFile(new URL("../src/mods/ultra-tools/menu.js",import.meta.url),"utf8");
const mod=new vm.SourceTextModule(src,{context});
const link=linker(import.meta.dirname+"/../src/shared",context,{
  herdr:fake(herdr),"./ui.js":fake(ui),"gpui-kit":fake({div:noop,svg:noop})
});
const identity=link("./project-identity.js");
await mod.link(link);
await mod.evaluate();
const {menuTarget,menuItems,openCloseConfirmation,Menu}=mod.namespace;
const target=menuTarget(currentProps);
assert.equal(target.pane,"p1","right-clicked pane survives another pane's focus");
const items=menuItems(target);
assert.equal(items.find(x=>x.id==="split-right").action[1].pane,"p1");
assert.equal(items.find(x=>x.id==="close-pane").identity,"p1");
assert.equal(items.find(x=>x.id==="folder").folder,"/projects/alpha");
assert.ok(items.some(x=>x.id==="copy"));
const wrong=menuTarget({tab:"pane",target:{pane:"not-a-pane",terminal:"t1"}});
assert.ok(!menuItems(wrong).some(x=>x.id==="close-pane"),"a layout block must not close the focused pane");
assert.ok(!menuItems(wrong).some(x=>x.id==="copy"),"copy requires a real target pane");
assert.equal(openCloseConfirmation("pane","p1"),true);
assert.equal(overlays.at(-1).props.confirm.id,"p1");
assert.equal(openCloseConfirmation("pane",""),false);

const host={
  field:{value:()=>"",set_value:noop,focus:noop},
  dismiss:()=>commands.push(["dismiss"]),job:(_cx,task)=>task(),error:"",
};
const cx={notify:noop};
const menu=new Menu(host);
menu.start();
menu.perform(items.find(x=>x.id==="close-pane"),cx);
assert.equal(commands.length,0,"close must first show confirmation");
assert.equal(menu.confirm.id,"p1");
menu.confirmClose(cx);
assert.equal(commands.at(-1)[0],"pane.close");
assert.equal(commands.at(-1)[1].pane,"p1");
paneRows.splice(0,1);
const stale=new Menu(host);
currentProps={tool:"menu",confirm:{kind:"pane",id:"p1"}};
stale.start();
stale.confirmClose(cx);
assert.equal(host.error,"대상이 더 이상 열려 있지 않습니다.");
assert.equal(commands.filter(x=>x[0]==="pane.close").length,1,"stale target cannot close another pane");
currentProps={tab:"tab",target:{id:"tab2",space:"s2"}};
const tabMenu=new Menu(host);
tabMenu.start();
const tabItems=tabMenu.rows();
assert.ok(tabItems.some(x=>x.id==="move-tab-right"));
assert.equal(tabItems.find(x=>x.id==="close-tab").identity,"tab2");
currentProps={tab:"space",target:{id:"s2"}};
const spaceItems=menuItems(menuTarget(currentProps));
assert.ok(spaceItems.some(x=>x.id==="identity"));
assert.ok(spaceItems.some(x=>x.id==="archive-note"));
assert.ok(spaceItems.some(x=>x.id==="archive-save"));
assert.ok(spaceItems.some(x=>x.id==="note"));
assert.ok(spaceItems.some(x=>x.id==="sessions"));
assert.equal(spaceItems.find(x=>x.id==="folder").on,"sv");
const projectMenu=new Menu(host);
currentProps={tab:"space",target:{id:"s2"},relatedSpaceIds:["s2","s1","missing"]};
projectMenu.start();
const pin=spaceItems.find(x=>x.id==="pin-space");
projectMenu.perform(pin,cx);
assert.ok(projectMenu.rows().some(x=>x.id==="unpin-space"));
const favoritesKey="ultra.project.favorites.v1";
const localKey=JSON.stringify([null,"s1"]),remoteKey=JSON.stringify(["sv","s2"]);
sharedState.set(favoritesKey,{items:[localKey],closed:true});
const add=projectMenu.rows().find(x=>x.id==="favorite-space");
assert.equal(add?.name,"즐겨찾기 추가");
assert.ok(!tabItems.some(x=>x.id==="favorite-space"));
projectMenu.perform(add,cx);
projectMenu.perform(add,cx); // stale click must not duplicate or toggle off
assert.deepEqual([...sharedState.get(favoritesKey).items],[localKey,remoteKey]);
assert.equal(sharedState.get(favoritesKey).closed,false);
const remove=projectMenu.rows().find(x=>x.id==="unfavorite-space");
assert.equal(remove.name,"즐겨찾기 해제");
assert.ok(projectMenu.rows().some(x=>x.id==="unpin-space"));
projectMenu.perform(remove,cx);
assert.deepEqual([...sharedState.get(favoritesKey).items],[localKey]);
projectMenu.perform(projectMenu.rows().find(x=>x.id==="new-tab"),cx);
assert.equal(commands.at(-1)[0],"tab.new");
assert.equal(commands.at(-1)[1].space,"s2");
assert.ok(menuItems({scope:"space",space:"s1"}).some(x=>x.id==="pin-space"));
const unpin=projectMenu.rows().find(x=>x.id==="unpin-space");
projectMenu.perform(unpin,cx);
assert.ok(projectMenu.rows().some(x=>x.id==="pin-space"));
spaceRows[1].machine="other";
projectMenu.perform(add,cx);
assert.deepEqual([...sharedState.get(favoritesKey).items],[localKey]);
projectMenu.perform(pin,cx);
assert.ok(projectMenu.rows().some(x=>x.id==="pin-space"));
spaceRows[1].machine="sv";
projectMenu.perform(spaceItems.find(x=>x.id==="archive-save"),cx);
assert.equal(overlays.at(-1).props.mode,"actions");
assert.equal(overlays.at(-1).props.spaceId,"s2");
assert.deepEqual(Array.from(overlays.at(-1).props.relatedSpaceIds),["s2","s1"]);
assert.equal(overlays.at(-1).kind,"dialog");

const archiveSource=await readFile(new URL("../src/mods/ultra-archive/store.js",import.meta.url),"utf8");
const commandSource=archiveSource.slice(archiveSource.indexOf("export function runVisibleCommand("),archiveSource.indexOf("function find(")).replace("export function","function");
const shortcut=new Function("focused","isArchived","openArchive","openOverlay","run","spaces","launchFolder",commandSource+"; return runVisibleCommand;")(
  ()=>herdr.focused(),()=>false,noop,herdr.openOverlay,herdr.run,herdr.spaces,identity.namespace.launchFolder);
const before=commands.length;
assert.equal(shortcut("close-tab"),true);
assert.equal(overlays.at(-1).props.confirm.id,"tab2");
assert.equal(shortcut("close-pane"),true);
assert.equal(overlays.at(-1).props.confirm.id,"p2");
assert.equal(commands.length,before,"keyboard close must wait for confirmation");
const original=herdr.focused;
spaceRows.push({id:"ultra",machine:"mac",folder:"/Users/example/Ultra-herdr"});
herdr.focused=()=>({space:"ultra",cwd:"/Users/example"});
shortcut("new-tab");
assert.equal(commands.at(-1)[1].folder,"/Users/example/Ultra-herdr");
shortcut("split-right");
assert.equal(commands.at(-1)[0],"terminal.open");
assert.equal(commands.at(-1)[1].folder,"/Users/example/Ultra-herdr");
herdr.focused=()=>({space:"ultra",cwd:"/Users/example/other"});
shortcut("split-down");
assert.equal(commands.at(-1)[0],"pane.split");
herdr.focused=original;
spaceRows.pop();
const iconSet=mod.namespace.menuIcons;
for(const action of [...items,...tabItems,...spaceItems,remove,...menuItems(menuTarget({tab:"space",target:{id:"s2"}}),"linked"),...menuItems({scope:"global"})]){
  assert.ok(iconSet[action.id],"missing menu icon: "+action.id);
  const path=new URL("../src/mods/ultra-chrome/"+iconSet[action.id]+".svg",import.meta.url);
  assert.match(await readFile(path,"utf8"),/<svg/);
}
assert.notEqual(iconSet["split-right"],iconSet["split-down"]);
assert.notEqual(iconSet.copy,iconSet.paste);
console.log("menu behavior and icon coverage passed");
