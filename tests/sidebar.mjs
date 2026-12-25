import {linker} from './helpers/linker.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

// Match the mixed session layout that interrupted the Agents renderer.
const spaces = Array.from({length:18}, (_,i) => ({
  id:'s'+i, name:'Project '+i, folder:'/project/'+i, machine:null, tabs:[],
}));
const panes = [], terminals = [], agents = [];
for (let i=0; i<29; i++) {
  const space=spaces[i%24%18], tab='tab'+(i%24), address='t'+i, pane='p'+i;
  if(i<24) space.tabs.push({id:tab, name:i===0?'Codex':'Task '+i});
  const program={name:'Codex',key:'codex',agent:true};
  panes.push({pane,terminal:address,tab,title:'Live title '+i,program});
  terminals.push({address,state:'live',status:'idle',created_ms:i});
  if(i<25) agents.push({address,pane,tab,space:space.id,space_name:space.name,program,status:'idle'});
}
const archive={schema:1,machines:{'@local':{coreId:'core'}},pending:[],records:{}};
const state={'agents.sort':'priority','ultra.archive.v1':archive};
const reads={}, errors=[], labels=[], ids=[], selected=[];
const nodes=new Map();
let themeChoice='graphite', width=305, focus={}, theme={};
let missingLabels=0;
function element(icon){
  let nodeId;
  const data={icon,parts:[]};
  const el=new Proxy(data, {get:(_,key)=>{
    if(key==="data")return data;
    if(key==='when')return (yes,fn)=>yes?fn(el):el;
    if(key==='id')return id=>{nodeId=id;nodes.set(id,data);ids.push(id);return el;};
    if(['h','mb','size','text_color','spin','border_color','text_size','w'].includes(key))return value=>{data[key]=value;return el;};
    if(key==='on_click')return fn=>{data.click=fn;return el;};
    if(key==='on_mouse_down')return (button,fn)=>{if(button==="right")data.menu=fn;return el;};
    if(key==='hover')return fn=>{data.hover=fn;return el;};
    if(key==='bg')return color=>{data.bg=color;if(nodeId && color==='#2b3d5b') selected.push(nodeId);return el;};
    if(key==='child')return child=>{data.parts.push(child);if(typeof child==='string')labels.push(child);return el;};
    return ()=>el;
  }});
  return el;
}
const snapshot=(key,value)=>{reads[key]=(reads[key]??0)+1; return structuredClone(value);};
const noop=()=>{},events=[];
let offset=0, height=280, overlay, props={};
const scroll={offset:()=>({y:offset}),viewport_size:()=>({height})};
const herdr={spaces:()=>snapshot('spaces',spaces),terminals:()=>snapshot('terminals',terminals),
  agents:()=>snapshot('agents',agents),panes:()=>snapshot('panes',panes),focused:()=>snapshot('focused',focus),
  shared:key=>snapshot(key,state[key]),setShared:(key,v)=>state[key]=v,checking:()=>false,
  layout:()=>snapshot('layout',{id:'sidebar',size:{px:width},theme:themeChoice}),theme:()=>theme,window:()=>({}),props:()=>props,machines:()=>[],
  setAgentOrder:noop,run:(cmd,args)=>events.push([cmd,args]),openOverlay:spec=>{overlay=spec;},closeOverlay:noop,exec:noop,hc:noop,watchFolder:noop,settings:()=>({})};
const modules={'gpui-kit':{View:class{},div:element,svg:element,image:element},
  'gpui-base':{v_flex:element,h_flex:element,InputState:{},Input:{new:element},ScrollHandle:{new:()=>scroll}},herdr};
async function load(name){
  const context=vm.createContext({localStorage:{getItem:()=>null,setItem:noop},
    JSON:{stringify:JSON.stringify,parse(raw){
      if(raw===undefined)missingLabels++;
      return JSON.parse(raw);
    }}});
  const cache=new Map(Object.entries(modules).map(([id,api])=>[id,new vm.SyntheticModule(Object.keys(api),function(){
    for(const [k,v] of Object.entries(api))this.setExport(k,v);
  },{context})]));
  const link=linker(join(dirname(process.env.MOD_HOME),'ultra-'+name),context,Object.fromEntries(cache));
  const mod=link('./main.js');await mod.link(link);await mod.evaluate();
  return new mod.namespace.default();
}
const scheduled=[];
const cx={timer:{every:noop,after:(_ms,fn)=>scheduled.push(fn)},notify:noop};
function draw(name,view){
  for(const key of Object.keys(reads))delete reads[key];
  labels.length=ids.length=selected.length=0;
  nodes.clear();
  view.render(cx);
  for(const [key,n] of Object.entries(reads)){
    if(n>1)errors.push(name+' read '+key+' '+n+' times');
  }
}
const view=await load('agents');
view.init({},cx);
draw('priority',view);
assert.equal(nodes.get('ag-t0').h,28);
assert.equal(ids.filter(id=>id.startsWith('ag-t')).length,25);
assert.equal(ids.filter(id=>id.startsWith('pin-')).length,0);
assert.ok(labels.some(l=>l.includes('Live title 0')));
assert.equal(state['ultra.agentdeck.sidebar.v1'].rows.length,25);
state['agents.sort']='grouped';
view.hovered='t0';
panes[0].title='Updated title';
panes.pop();
const [closed]=panes.splice(1,1);
archive.records['core:old']={coreId:'core',spaceId:'old',name:spaces[2].name,folder:spaces[2].folder,archived:{value:true,at:1},note:{value:'memo-test'}};
draw('grouped',view);
assert.deepEqual(ids.filter(id=>id.startsWith('pin-')),['pin-t0']);
assert.ok(labels.includes('Updated title'));
assert.ok(!ids.includes('ag-t1')&&!ids.includes('ag-t2'));
assert.ok(!ids.includes('ag-t20')); // Project 2 also owns tab 20.
assert.equal(state['ultra.agentdeck.sidebar.v1'].rows.length,22);
const sidebar=await load('spaces');
Object.assign(sidebar,{grouped:()=>[],connected:()=>true});
draw('spaces',sidebar);
assert.ok(sidebar.archivedIds.has('s2'));
assert.deepEqual(Array.from(sidebar.agentsBySpace.get('s1'),a=>a.address),['t19'],'retain the other tab only');
const picker=await load('picker');
Object.assign(picker,{filter:'',at:null,scroll:0,machines:[],showEarlier:true});
draw('picker',picker);
assert.ok(!labels.includes('Project 2'));
const tab1=()=>picker.rows().find(r=>r.kind==='ctx' && r.ctx.id==='tab1');
assert.equal(tab1().mine.length,0,'a tab may remain but its closed agent cannot count');
panes.push(closed);
draw('reconnected',sidebar);
assert.deepEqual(Array.from(sidebar.agentsBySpace.get('s1'),a=>a.address),['t1','t19']);
assert.equal(tab1().mine.length,1);
terminals[1].state='finished';
draw('finished',view);
assert.ok(!ids.includes('ag-t1'));
assert.equal(tab1().mine.length,0);
terminals[1].state='live';
panes.pop();
terminals.push({address:'helper',state:'live',parent:'t0'});
terminals[0].parent='helper';
const tab0=()=>picker.rows().find(r=>r.kind==='ctx'&&r.ctx.id==='tab0');
assert.equal(tab0().team,0,'cycles and hidden helpers are not child panes');
terminals[0].parent=null;
terminals.push({address:'child',state:'live',parent:'helper'});
panes.push({pane:'child-pane',terminal:'child',tab:'tab0'});
assert.equal(tab0().team,1,'a visible grandchild counts once');
draw('visible grandchild',view);
assert.equal(ids.filter(x=>x==='sub-child').length,1);
terminals.splice(-2);panes.pop();
picker.filter='memo-test';
draw('search',picker);
assert.ok(labels.includes('▣ 보관됨 · Project 2'));
state['agents.sort']='priority';
for(let i=29;i<65;i++){
  const address='t'+i, pane='p'+i;
  terminals.push({...terminals[0],address});
  panes.push({...panes[0],pane,terminal:address});
  agents.push({...agents[0],address,pane});
}
scheduled.length=0;
draw('long list',view);
const roster=state['ultra.agentdeck.sidebar.v1'].rows;
assert.equal(roster.length,58);
assert.ok(ids.includes('ag-t0')&&!ids.includes('ag-t64'),'build the visible part only');
const step=()=>scheduled.splice(0).forEach(fn=>fn(cx));
offset=26+roster.length*28-height;
step();
draw('scroll to bottom',view);
assert.ok(ids.includes('ag-t64')&&!ids.includes('ag-t0'));
height=1800;offset=0;step();
draw('enlarge list',view);
assert.equal(ids.filter(id=>id.startsWith('ag-t')).length,roster.length);
agents.length=25;offset=0;height=280;
draw('short list',view);step();
assert.equal(scheduled.length,0,'stop measuring once the list is short');
assert.equal(ids.filter(id=>id.startsWith('ag-t')).length,22);
assert.deepEqual(errors,[]);
assert.equal(missingLabels,0,'A terminal without labels must not trigger JSON parse exceptions');
// Herdr can mark both parents as focused across tabs. Only the keyboard target gets a fill.
theme=JSON.parse(await readFile(join(process.env.MOD_HOME,'../../themes/ultra-nova.json'),'utf8')).colors;
themeChoice={light:'ultra-pink',dark:'ultra-nova'};
focus={terminal:'t0',agent:'t0'};
agents[0].focused=agents[3].focused=true;
terminals[0].report={model:"Agent 1",effort:"high",context_percent:0};
draw('other appearance',view);
assert.ok(!labels.some(x=>x.includes('Agent 1 · high')));
themeChoice='ultra-nova';
for(const sort of ['priority','grouped']){
  state['agents.sort']=sort;
  draw('nova '+sort,view);
  assert.equal(nodes.get('ag-t0').h,49);
  assert.equal(nodes.get('ag-t0').mb,3);
  assert.deepEqual(selected,['ag-t0']);
  assert.ok(labels.includes("Agent 1 · high") && labels.includes("0%"),"model and context should be visible separately");
  assert.ok(!labels.includes('●'));
}
assert.ok(ids.filter(id=>id.startsWith('ag-t')).length<12,"render just the first viewport on a 22-agent Nova list");
state['agents.sort']='priority';
const last=state['ultra.agentdeck.sidebar.v1'].rows.at(-1).address;
const card=nodes.get("ag-t0");
offset=26+22*(card.h+card.mb)-height;
draw("Nova bottom",view);
assert.ok(ids.includes("ag-"+last)&&!ids.includes("ag-t0"));
offset=0;
focus={terminal:'t3',agent:'t0'};
width=44;
draw('nova rail',view);
assert.deepEqual(selected,['ag-t3']);
assert.ok(!labels.includes('●'));
const testRow={w:{...spaces[0],active:true},i:0};
draw('nova projects',sidebar);
sidebar.compact(testRow,theme);
assert.deepEqual(selected,['space-s0']);
width=305;
draw('nova expanded',sidebar);
sidebar.row(testRow,theme);
assert.deepEqual(selected,['space-s0']);
const project=nodes.get('space-s0');
assert.equal(project.h,49);
assert.equal(project.mb,3);
// Two sessions in one project. One waits for input while its sibling finishes.
const projectCard=active=>{
  draw('mixed project',sidebar);
  return sidebar.row({w:{...spaces[0],active},i:0},theme).data;
};
const marks=card=>card.parts.at(-1).data.parts.map(p=>p.data).filter(m=>m.size===20);
const rowMark=row=>row.parts.at(-1).data;
const hasStripe=row=>row.parts.some(p=>p.data?.w===3);
function checkAlert(row,on){
  assert.equal(row.bg,on?'#672642':'#471e34');
  assert.equal(row.border_color,on?'#ffd3de':theme.blocked);
  assert.equal(hasStripe(row),on);
  assert.notEqual(row.hover(element()).data.bg,theme.hover);
  assert.ok(labels.includes('확인 필요'));
}
function checkDone(mark){
  assert.equal(mark.bg,theme.done);
  assert.equal(mark.size,20);
  assert.ok(mark.parts[0].data.icon.endsWith('/check.svg'));
  assert.equal(mark.parts[0].data.text_color,theme.solid_foreground);
}
agents[0].focused=false;
agents[18].app='claude-code';
terminals[18].status='working';
draw('sibling busy',view);
terminals[0].status='blocked';
terminals[18].status='idle';
draw('sibling done',view);
const blocked=nodes.get('ag-t0');
checkAlert(blocked,false);
assert.equal(rowMark(blocked).size,20);
assert.equal(rowMark(blocked).bg,theme.blocked);
assert.deepEqual(rowMark(blocked).parts,['!']);
assert.equal(nodes.get('ag-t18').bg,theme.surface);
checkDone(rowMark(nodes.get('ag-t18')));
const mixed=projectCard(false);
checkAlert(mixed,false);
assert.deepEqual(marks(mixed).map(m=>m.bg),[theme.blocked,theme.done]);
focus={terminal:'t0'};
draw('selected while blocked',view);
checkAlert(nodes.get('ag-t0'),true);
checkAlert(projectCard(true),true);
terminals[0].status='working';
draw('working alongside unread',view);
const spinning=rowMark(nodes.get('ag-t0'));
assert.equal(spinning.size,20);
assert.ok(spinning.parts[0].data.icon.endsWith('/spinner.svg'));
assert.equal(spinning.parts[0].data.text_color,theme.working);
assert.equal(spinning.parts[0].data.spin,900);
const busy=projectCard(true);
assert.equal(busy.bg,theme.selected);
assert.equal(marks(busy).length,2);
checkDone(marks(busy)[1]);
focus={terminal:'t18'};
terminals[0].status='idle';
draw('read result',view);
assert.equal(marks(projectCard(true)).length,0);
console.log('NOVA_ALERT: mixed, selected, hovered, cleared, and acknowledged rows OK');
themeChoice='ultra-brown';
theme=JSON.parse(await readFile(join(process.env.MOD_HOME,'../../themes/ultra-brown.json'),'utf8')).colors;
draw('classic again',view);
assert.ok(labels.includes('●'));
assert.ok(!labels.some(x=>x.includes("Agent 1 · high")));
assert.deepEqual(errors,[]);
const many=await load("spaces");
const visibleProjects=Array.from({length:24},(_,i)=>({w:{id:"v"+i,name:"V"+i},i}));
Object.assign(many,{scroll,ordered:()=>visibleProjects,machines:[],agentsBySpace:new Map(),
  folded:new Set(),modelSpaces:[],machineLayouts:[],pressed:null,nova:true});
height=150;offset=0;ids.length=0;
many.grouped(theme,false);
assert.ok(ids.includes("space-v0") && !ids.includes("space-v23"));
const small=nodes.get('space-v0');
assert.equal(small.h,39);
offset=visibleProjects.length*(small.h+small.mb)-height;ids.length=0;
many.grouped(theme,false);
assert.ok(ids.includes("space-v23") && !ids.includes("space-v0"));
assert.equal(many.visibleOrder.length,24);
themeChoice="ultra-ray";
theme=JSON.parse(await readFile(join(process.env.MOD_HOME,"../../themes/ultra-ray.json"),"utf8")).colors;
height=380;offset=0;
draw("ray projects",sidebar);
assert(!sidebar.sessions.has("s2"));
assert(sidebar.sessions.get("s0").length>=2);
const branch=await load("spaces");
Object.assign(branch,{connected:()=>true,shown:new Set(spaces.map(s=>s.id)),closedSessions:new Set(),machines:[],
  git:{},born:{},folded:new Set(),scroll,pressed:null,over:null});
height=0;
draw("first frame of a long session tree",branch);
assert.ok(nodes.has("session-p0"));
assert(!nodes.has("space-s17"),"first frame must not paint the whole project tree");
height=380;
draw("expanded tree",branch);
assert.equal(nodes.get("space-s0").h,33);
const session=nodes.get("session-p0");
assert.equal(session.h,22);
assert.ok(!nodes.has("tab-add-s0")&&!nodes.has("star-s0"));
assert.equal(nodes.get("fold-s0").size,19);
assert.ok(session?.click,"live terminal appears under project");
const tap={stop_propagation(){},notify(){}};
session.click({},tap);
assert.deepEqual(events.at(-1).slice(0,1),["pane.focus"]);
assert.equal(events.at(-1)[1].pane,"p0");
const n=events.length;
const beforePane=panes[0].terminal;
panes[0].terminal="other";session.click({},tap);panes[0].terminal=beforePane;
assert.equal(events.length,n,"no command after terminal replacement");
nodes.get("fold-s0").click({},tap);
draw("folded tree",branch);
assert(!nodes.has("session-p0"));
assert.ok(!nodes.has("tab-add-s0")&&!nodes.has("star-s0"));
assert(!nodes.has("session-p2"));
draw("ray agents",view);
assert.ok(ids.includes("split-index"),"opening the map must not depend on a visible agent row");
const before=labels.find(x=>x.startsWith("분할 "));
assert.match(before,/^분할 [1-9]\d*$/);
panes.push({tab:"tab2",pane:"archived-extra"},{tab:"unbound",pane:"orphan-1"},{tab:"unbound",pane:"orphan-2"});
draw("ignore archived and orphaned splits",view);
assert.ok(labels.includes(before));
panes.splice(-3);
state["names.hidden"]=true;
draw("hidden names",sidebar);
assert(!labels.some(x=>x.startsWith("Project ")));
draw("hidden agent names",view);
assert(!labels.some(x=>/Project |Live title |Task /.test(x)));
assert.deepEqual(errors,[]);
// A covered Mac window still needs the first diagram. It must not poll while covered.
let visible=false, ticks=0, poll, pending;
Object.assign(herdr,{window:()=>({visible}),appHome:()=>"/test",exec:async(cmd,args)=>{
  ticks++;
  const request=JSON.parse(args[1]);
  assert.deepEqual(request.splitViews,[{on:"sv",tabs:["tab"]}]);
  return {code:0,stdout:JSON.stringify({"sv/tab":[["sv/t1",0,0,.5,1],["sv/t2",.5,0,.5,1]]})};
}});
const refresh={timer:{every:(_,fn)=>poll=fn},spawn:fn=>{pending=fn(refresh);},notify:noop};
const watcher=await load("agents");
watcher.init({},cx);
const diagrams=watcher.maps;
diagrams.watch(refresh);
const cells=[{tab:"sv/tab",terminal:"sv/t1"},{tab:"sv/tab",terminal:"sv/t2"}];
const owner=[{machine:"sv",tabs:[{id:"sv/tab"}]}];
diagrams.update(cells,owner,refresh);
await pending;
assert.equal(state["ultra.ray.splits.v2"]["sv/tab"].length,2);
poll(refresh);await pending;
assert.equal(ticks,1);
visible=true;poll(refresh);await pending;
assert.equal(ticks,2);
diagrams.update([],[],refresh);
assert.deepEqual(Object.keys(state["ultra.ray.splits.v2"]),[]);
// A remote alert must not move the entire machine. Focus and collapsed tabs
// never change recency, and row actions still target the original pane.
spaces.length=agents.length=panes.length=terminals.length=0;
state['names.hidden']=false;
height=1700;offset=0;width=305;
for(const [id,machine,ages] of [["A",null,[10,80]],["B",null,[40]],["C","sv",[110]],["D","sv",[140,120]]]){
  const s={id,name:id,active:id==="A",folder:"/"+id,machine,tabs:[]};
  spaces.push(s);
  for(const [i,since] of ages.entries()){
    const tab=id+i,pane="pane-"+tab,address=(machine?"sv/":"")+"t"+tab;
    const program={name:"Codex",key:"codex",agent:true};
    s.tabs.push({id:tab,name:"Session "+tab,panes:1,changed_at:999});
    panes.push({pane,tab,terminal:address,program});
    terminals.push({address,state:"live",created_ms:10,pid:20,status:"idle"});
    agents.push({address,pane,tab,space:id,space_name:id,program,status:"idle",since});
  }
}
focus={terminal:"tA0",pane:"pane-A0",space:"A"};
Object.assign(branch,{shown:new Set(spaces.map(s=>s.id)),closedSessions:new Set(),folded:new Set()});
draw('cross-device recent work',branch);
assert.deepEqual([...branch.visibleOrder],["D","C","A","B"]);
assert.deepEqual([...branch.sessions.get("A")].map(i=>i.terminal),["tA1","tA0"]);
const activeSession=nodes.get("session-pane-A0");
assert.equal(activeSession.bg,"#09589d");
assert.ok(hasStripe(activeSession));
assert.notEqual(nodes.get("session-pane-A1").bg,activeSession.bg);
assert.equal(nodes.get("space-A").border_color,activeSession.border_color);
nodes.get("session-pane-A1").click({},tap);
assert.equal(events.at(-1)[1].pane,"pane-A1");
for(const sort of ["priority","grouped"]){
  state["agents.sort"]=sort;
  draw("recent work order "+sort,view);
  assert.deepEqual(Array.from(state['ultra.agentdeck.sidebar.v1'].rows,r=>r.address),
    sort==="priority"
      ? ["sv/tD0","sv/tD1","sv/tC0","tA1","tB0","tA0"]
      : ["sv/tD0","sv/tD1","sv/tC0","tA1","tA0","tB0"]);
}
terminals[3].status="blocked";
agents[3].since=1; // Even an old request on a remote device must beat newer idle sessions everywhere.
branch.closedSessions.add("C");
draw("blocked project rises to the very top across devices",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
function findPart(node,predicate){
  if(predicate(node))return node;
  for(const child of node.parts){
    if(!child?.data)continue;
    const match=findPart(child.data,predicate);
    if(match)return match;
  }
}
const statusMark=(id,color)=>assert.ok(findPart(nodes.get(id),item=>item.size===14&&item.bg===color),id+" "+color);
statusMark("space-C","#ff4242");
branch.closedSessions.delete("C");
terminals[2].status="working";
draw("session colors",branch);
assert.deepEqual([...branch.visibleOrder],["C","B","D","A"]);
const workingFill=nodes.get("space-B").bg,blockedFill=nodes.get("space-C").bg;
assert.equal(new Set([workingFill,blockedFill,nodes.get("space-A").bg,nodes.get("space-D").bg]).size,4);
assert.equal(nodes.get("session-pane-B0").bg,workingFill);
assert.equal(nodes.get("session-pane-C0").bg,blockedFill);
statusMark("session-pane-C0","#ff4242");
statusMark("session-pane-B0","#ffe000");
statusMark("space-B","#ffe000");
draw("agent colors",view);
assert.deepEqual(Array.from(state['ultra.agentdeck.sidebar.v1'].rows,r=>r.address),
  ["sv/tC0","tB0","sv/tD0","sv/tD1","tA1","tA0"]);
assert.equal(nodes.get("ag-tB0").bg,workingFill);
assert.equal(nodes.get("ag-sv/tC0").bg,blockedFill);
assert.equal(nodes.get("sp-B").bg,workingFill);
assert.equal(nodes.get("sp-C").bg,blockedFill);
statusMark("ag-sv/tC0","#ff4242");
statusMark("ag-tB0","#ffe000");
view.pins=["tA1","tB0"];
state["agents.sort"]="priority";
draw("urgent groups above inactive pins",view);
assert.ok(ids.indexOf("sec-4")<ids.indexOf("sec-3")&&ids.indexOf("sec-3")<ids.indexOf("pinned"));
assert.equal(nodes.get("sec-4").bg,blockedFill);
assert.equal(nodes.get("sec-3").bg,workingFill);
assert.equal(ids.filter(id=>id==="ag-tB0").length,1);
assert.equal(nodes.get("sec-1").bg,undefined);
view.pins=[];
state["agents.sort"]="grouped";
terminals[0].status="blocked";
terminals[1].status="working";
draw("blocked before busy in the same project",branch);
assert.deepEqual([...branch.visibleOrder],["A","C","B","D"]);
assert.deepEqual([...branch.sessions.get("A")].map(i=>i.terminal),["tA0","tA1"]);
assert.equal(nodes.get("session-pane-A0").bg,activeSession.bg);
assert.equal(nodes.get("session-pane-A1").bg,workingFill);
statusMark("session-pane-A0","#ff4242");
terminals[0].status="working";
terminals[1].status="idle";
draw("busy before a more recent idle sibling",branch);
assert.deepEqual([...branch.visibleOrder],["C","A","B","D"]);
assert.deepEqual([...branch.sessions.get("A")].map(i=>i.terminal),["tA0","tA1"]);
assert.equal(nodes.get("session-pane-A0").bg,activeSession.bg);
terminals[0].status="idle";
const task=agents[2].app;
agents[2].app="claude-code";
draw("running before completion",view);
terminals[2].status="idle";
draw("new result",view);
statusMark("ag-tB0","#00f16a");
draw("completed project and session",branch);
assert.deepEqual([...branch.visibleOrder],["C","B","D","A"]);
statusMark("space-B","#00f16a");
statusMark("session-pane-B0","#00f16a");
agents[2].app=task;
focus={terminal:"tB0",pane:"pane-B0",space:"B"};
draw("acknowledge B",view);
focus={terminal:"tA0",pane:"pane-A0",space:"A"};
state["ultra.project.pins.v1"]=[JSON.stringify(["sv","D"]),JSON.stringify([null,"B"])];
draw("pinned projects keep badges while sorting idle projects by recent work",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
const hasPin=id=>findPart(nodes.get(id),item=>item.icon?.endsWith("marker-pin.svg"));
assert.ok(hasPin("space-B"));
assert.ok(!hasPin("space-A"));
branch.git[JSON.stringify([null,"/B"])]={name:"repo",branch:"main",ahead:0,behind:0,repo:JSON.stringify([null,"/repo/.git"]),linked:false};
branch.git[JSON.stringify(["sv","/D"])]={name:"repo",branch:"wt",ahead:0,behind:0,repo:JSON.stringify([null,"/repo/.git"]),linked:true};
draw("cross-machine worktrees never nest across devices",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
// Same-machine linked worktree nests right under its parent project, lifting the
// parent cluster to the worktree's recent work timestamp and showing its branch inline.
branch.git={
  [JSON.stringify([null,"/B"])]:{name:"Orbit-Console",branch:"main",ahead:0,behind:0,repo:JSON.stringify([null,"/B/.git"]),linked:false},
  [JSON.stringify([null,"/A"])]:{name:"Orbit-Console",branch:"v4/renewal",ahead:2,behind:0,repo:JSON.stringify([null,"/B/.git"]),linked:true},
};
draw("nested sub-worktree under parent project",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","B","A"]);
assert.equal(branch.lastRows.find(r=>r.w.id==="B").tree,null);
assert.equal(branch.lastRows.find(r=>r.w.id==="B").worktreeCount,1);
assert.equal(branch.lastRows.find(r=>r.w.id==="A").tree,"└─");
assert.equal(nodes.get("space-B").h,33);
assert.equal(nodes.get("space-A").h,28);
assert.ok(labels.includes("v4/renewal")&&labels.includes("↑2"));
assert.ok(findPart(nodes.get("space-A"),item=>item.icon?.endsWith("git-branch.svg")));
nodes.get("space-B").menu({},tap);
assert.deepEqual([...overlay.props.relatedSpaceIds],["B","A"]);
// Even before async remote git resolves, `.herdr/worktrees/<name>` spaces nest immediately under their parent checkout.
branch.git={};
const oldFolders=[spaces[0].folder,spaces[1].folder,spaces[0].branch];
spaces[1].folder="D:\\Demo Work\\Project\\Orbit-Console";
spaces[0].folder="D:/Demo Work/Project/Orbit-Console/.herdr/worktrees/Orbit_V4";
spaces[0].branch="v4/renewal";
draw("instant worktree nesting before remote git finishes",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","B","A"]);
assert.equal(branch.lastRows.find(r=>r.w.id==="A").tree,"└─");
assert.ok(labels.includes("v4/renewal"));
[spaces[0].folder,spaces[1].folder,spaces[0].branch]=oldFolders;
draw("restored plain folders",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
const stars="ultra.project.favorites.v1",remote=JSON.stringify(["sv","C"]),local=JSON.stringify([null,"A"]);
const initialEvents=events.length;
const click=id=>nodes.get(id).click({},tap);
assert.ok(!ids.some(id=>id.startsWith("star-")||id.startsWith("tab-add-")));
click("favorites-manage");
props=overlay.props;
const manager=await load("spaces");
manager.init(props,cx);
draw("add from favorites manager",manager);
click("favorite-edit-"+remote);
click("favorite-edit-"+local);
props={};
draw("cross-device favorites",branch);
const hasStar=id=>findPart(nodes.get(id),item=>item.icon?.endsWith("/favorite-on.svg"));
assert.ok(hasStar("space-A")&&hasStar("space-C")&&!hasStar("space-B"));
assert.ok(nodes.has("machine-add-local")&&nodes.has("machine-add-sv")&&nodes.has("space-new"));
assert.equal(events.length,initialEvents);
assert.deepEqual([...state[stars].items],[remote,local]);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
assert.ok(ids.indexOf("project-favorites")<ids.indexOf("machine-local"));
assert.ok(ids.indexOf("favorite-go-C")<ids.indexOf("favorite-go-A"));
statusMark("favorite-go-C","#ff4242");
nodes.get("favorite-go-C").menu({},tap);
assert.equal(overlay.props.target.id,"C");
assert.equal(overlay.props.tab,"space");
click("favorite-go-C");
assert.equal(events.at(-1)[0],"space.select");
assert.equal(events.at(-1)[1].id,"C");
click("favorites-toggle");
draw("favorites folded",branch);
assert.ok(!ids.includes("favorite-go-C"));
click("favorites-toggle");
click("favorites-manage");
assert.equal(overlay.mod,"ultra-spaces");
props=overlay.props;
draw("manage favorites",manager);
click("favorite-up-"+local);
assert.deepEqual([...state[stars].items],[local,remote]);
draw("reordered",manager);
click("favorite-edit-"+remote);
assert.deepEqual([...state[stars].items],[local]);
props={};
draw("removed favorite",branch);
assert.ok(!ids.includes("favorite-go-C")&&ids.includes("space-C"));
assert.ok(!hasStar("space-C"));
assert.deepEqual(state["ultra.project.pins.v1"],[JSON.stringify(["sv","D"]),JSON.stringify([null,"B"])]);
state["names.hidden"]=true;
draw("private favorites",branch);
assert.ok(!labels.includes("A"));
state["names.hidden"]=false;
const staleShortcut=nodes.get("favorite-go-A").click;
archive.records["core:A"]={coreId:"core",spaceId:"A",name:"A",folder:"/A",archived:{value:true,at:1}};
draw("archived favorite",branch);
assert.ok(!ids.includes("favorite-go-A"));
const beforeStale=events.length;
staleShortcut({},tap);
assert.equal(events.length,beforeStale);
delete archive.records["core:A"];
draw("restored favorite",branch);
assert.ok(ids.includes("favorite-go-A"));
view.hovered="tB0";
draw("favorites only in projects",view);
assert.ok(!ids.some(id=>id.includes("favorite")||id.startsWith("star-")));
click("pin-tB0");
draw("agent pin",view);
assert.ok(hasPin("ag-tB0"));
click("unpin-tB0");
assert.ok(!view.pins.includes("tB0"));
assert.deepEqual([...state[stars].items],[local]);
state["ultra.project.pins.v1"]=[];
terminals[2].labels={"ultra.codex-task":JSON.stringify({v:1,session:"verified",created:10,rootPid:20,agentPid:20,
  status:"completed",completedAt:200,startedAt:190})};
draw("verified completion above older idle",branch);
assert.deepEqual([...branch.visibleOrder],["C","B","D","A"]);
terminals[2].pid=21;
draw("obsolete task after replacement",branch);
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
// A settled inactive tab hides idle sessions, but keeps running/blocked sessions visible.
spaces[0].tabs[1].settled=true;
spaces[0].tabs[1].active=false;
draw("settled idle tab hidden",branch);
assert.deepEqual([...branch.sessions.get("A")].map(i=>i.terminal),["tA0"]);
terminals[1].status="working";
draw("settled working tab stays visible",branch);
assert.deepEqual([...branch.sessions.get("A")].map(i=>i.terminal),["tA1","tA0"]);
terminals[1].status="idle";
spaces[0].tabs[1].settled=false;
width=44;
state["ultra.project.pins.v1"]=[local];
draw("compact and connected",branch);
assert.ok(hasPin("space-A")&&hasStar("space-A"));
assert.deepEqual([...branch.visibleOrder],["C","D","A","B"]);
assert.deepEqual(errors,[]);
console.log('SIDEBAR_SNAPSHOTS_OK');
