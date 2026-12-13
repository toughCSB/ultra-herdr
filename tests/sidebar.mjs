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
    if(key==='hover')return fn=>{data.hover=fn;return el;};
    if(key==='bg')return color=>{data.bg=color;if(nodeId && color==='#2b3d5b') selected.push(nodeId);return el;};
    if(key==='child')return child=>{data.parts.push(child);if(typeof child==='string')labels.push(child);return el;};
    return ()=>el;
  }});
  return el;
}
const snapshot=(key,value)=>{reads[key]=(reads[key]??0)+1; return structuredClone(value);};
const noop=()=>{},events=[];
let offset=0, height=280;
const scroll={offset:()=>({y:offset}),viewport_size:()=>({height})};
const herdr={spaces:()=>snapshot('spaces',spaces),terminals:()=>snapshot('terminals',terminals),
  agents:()=>snapshot('agents',agents),panes:()=>snapshot('panes',panes),focused:()=>snapshot('focused',focus),
  shared:key=>snapshot(key,state[key]),setShared:(key,v)=>state[key]=v,checking:()=>false,
  layout:()=>snapshot('layout',{id:'sidebar',size:{px:width},theme:themeChoice}),theme:()=>theme,window:()=>({}),props:()=>({}),machines:()=>[],
  setAgentOrder:noop,run:(cmd,args)=>events.push([cmd,args]),openOverlay:noop,closeOverlay:noop,exec:noop,hc:noop,watchFolder:noop,settings:()=>({})};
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
assert.equal(nodes.get("tab-add-s0").size,19);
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
nodes.get("tab-add-s0").click({},tap);
assert.equal(events.at(-1)[0],"tab.new");
assert.equal(events.at(-1)[1].space,"s0");
assert.equal(events.at(-1)[1].folder,spaces[0].folder);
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
console.log('SIDEBAR_SNAPSHOTS_OK');
