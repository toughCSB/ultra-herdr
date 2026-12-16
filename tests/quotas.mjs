import {statusLimits,monitorEntry,recordAgy,mergeProviderReadings} from "../src/mods/ultra-tools/quota-sources.mjs";
import {agyReading,cliWindows,readAgy} from "../src/mods/ultra-tools/agy-quota.mjs";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import vm from "node:vm";

const calls=[], labels=[], actions=new Map(), mouseActions=new Map(), overlays=[], backgrounds=new Map();
let quotaLatest=null,sidebarWidth=305,themeName="ultra-nova",sidebarData,hidden=false;
function element() {
  let id;
  const e=new Proxy({}, {get:(_,key)=>{
    if(key==="id") return x=>{id=x;return e;};
    if(key==="bg")return x=>{if(id)backgrounds.set(id,x);return e;};
    if(key==="child" || key==="children") return xs=>{
      for(const x of key==="child"?[xs]:xs) if(typeof x==="string") labels.push(x);
      return e;
    };
    if(key==="when") return (yes,fn)=>yes?fn(e):e;
    if(key==="on_click") return fn=>{if(id)actions.set(id,fn);return e;};
    if(key==="on_mouse_down") return (button,fn)=>{if(id)mouseActions.set(id+":"+button,fn);return e;};
    return ()=>e;
  }});
  return e;
}
const theme={surface:"#222222",border:"#444444",ansi2:"#00ff00",ansi3:"#ffaa00",dim:"#888888"};
const cache={at:1700000000000,claude:{at:1700000000000,pct:40,resets:1700009000000,
  fiveHour:{pct:60,resets:1700003600000}},codex:{at:1700000000000,
  short:{pct:20,resets:1700003600000},week:{pct:75,resets:1700009000000}}};
let jumpTerminals=[],jumpFocus=null,checking=true;
const mocks={
  "gpui-kit":{div:element,image:element,svg:element,PathBuilder:{stroke:()=>({move_to(){return this},line_to(){return this},build(){return {}}})}},
  "gpui-base":{h_flex:element,v_flex:element},
  "herdr":{exec:async()=>({code:1,stdout:""}),home:()=>"/missing",appHome:()=>"/missing",
    readTextFile:async()=>"{}",checking:()=>checking,
    setShared:(key,value)=>{if(key==="ultra.pm.meters.v1")quotaLatest=value;},
    shared:key=>key==="ultra.pm.meters.v1"?quotaLatest:key==="ultra.agentdeck.sidebar.v1"?sidebarData:key==="names.hidden"?hidden:cache,
    theme:()=>theme,props:()=>({provider:"claude"}),run:(...x)=>calls.push(x),
    layout:()=>({theme:themeName,children:[{id:"sidebar",size:{px:sidebarWidth}}]}),settings:()=>({}),
    openOverlay:spec=>overlays.push(spec),agents:()=>jumpTerminals.map(t=>({...t,pane:"p-"+t.address})),
    terminals:()=>jumpTerminals,focused:()=>({terminal:jumpFocus}),window:()=>({active:true})},
  "./ui.js":{button:(id,_text,fn)=>element().id(id).on_click(fn),line:element,
    list:element,note:text=>element().child(text)},
};
const kit=async name=>new vm.SyntheticModule(Object.keys(mocks[name]),function(){
  for(const [k,v] of Object.entries(mocks[name]))this.setExport(k,v);
});
const built=process.env.CHROME_HOME;
const sharedPath=name=>built?join(built,'../ultra-tools',name):join(import.meta.dirname,'../src/shared',name);
const policy=new vm.SourceTextModule(await readFile(sharedPath("quota-policy.js"),"utf8"));
await policy.link(kit);await policy.evaluate();
mocks["./quota-policy.js"]=policy.namespace;
const rings=new vm.SourceTextModule(await readFile(sharedPath("quota-ui.js"),"utf8"));
await rings.link(kit);await rings.evaluate();
mocks["./quota-ui.js"]=rings.namespace;
const nova=new vm.SourceTextModule(await readFile(sharedPath("nova.js"),"utf8"));
await nova.link(kit);await nova.evaluate();
mocks["./nova.js"]=nova.namespace;
const mod=new vm.SourceTextModule(await readFile(join(import.meta.dirname,"../src/mods/ultra-tools/quota.js"),"utf8"));
await mod.link(async name=>{
  assert.ok(mocks[name],name);
  return new vm.SyntheticModule(Object.keys(mocks[name]),function(){
    for(const [key,value] of Object.entries(mocks[name])) this.setExport(key,value);
  });
});
await mod.evaluate();
const {quotaReading,quotaGroups,Quota}=mod.namespace;
const now=1700000000000;
const agyReport={status:"SUCCESS",command:{name:"usage",data:{groups:[
  {name:"Gemini Models",description:"Models within this group: Gemini 4 Neon, Gemini 4 Carbon",buckets:[
    {id:"gemini-weekly",remaining_fraction:.85,reset_time:"1970-01-01T00:00:00Z"},
    {id:"gemini-5h",remaining_fraction:.6},
    {id:"disabled",disabled:true,remaining_fraction:0}]},
  {name:"Claude and GPT models",description:"Models within this group: Claude Opus 5.5",buckets:[
    {id:"3p-weekly",remaining_fraction:0},{id:"3p-5h",remaining_fraction:1}]},
  {name:"Carbon dedicated",buckets:[{id:"carbon-weekly",remaining_fraction:.75}]},
  {name:"Argon dedicated",buckets:[{id:"argon-weekly",remaining_amount:0},
    {id:"invalid-weekly",remaining_fraction:null},{id:"bad-5h",remaining_fraction:1.1}]}
]}}};
assert.equal(cliWindows(agyReport,"1.5.21").length,0);
assert.equal(cliWindows({...agyReport,status:"FAILURE"},"1.5.30").length,0);
assert.equal(cliWindows(agyReport,"1.5.27").length,5);
const agyWindows=cliWindows(agyReport,"agy 1.5.31");
assert.equal(agyWindows.length,6);
const makeAgy=(family,cadence="weekly",at=now)=>agyReading(agyWindows,at,{family,cadence},"cli",at);
const agyValue=(...args)=>policy.namespace.pmValue("agy",makeAgy(...args),now);
assert.equal(policy.namespace.pmValue("agy",makeAgy("gemini"),now,"short",true).text,"60%");
assert.equal(policy.namespace.pmValue("agy",makeAgy("3p","5h"),now,"week",true).text,"0%");
assert.equal(policy.namespace.pmValue("agy",{week:makeAgy("gemini").week},now,"short",true),null);
assert.equal(agyValue("gemini").text,"85%");
assert.equal(agyValue("3p").text,"0%");
assert.equal(agyValue("tightest").text,"0%");
assert.equal(agyValue("tightest","5h").text,"60%");
assert.equal(agyValue("gemini","automatic").badge,"5h");
assert.equal(agyValue("carbon").text,"75%");
assert.equal(agyValue("argon"),null);
assert.equal(agyValue("opus"),null);
const details=quotaGroups("agy",null,null,now,{providers:{agy:makeAgy("gemini")}});
assert.equal(details.length,6);
assert.equal(details[0].slot,"short");
assert.ok(details[0].detail.includes("Carbon"));
assert.equal(details[1].resets,undefined);
assert.equal(details.at(-1).count,0);
assert.equal(details.at(-1).remaining,undefined);
const pmAgy={windows:agyWindows,fetched_at:Date.now(),family:"tightest"};
let agyCalls=0;
const query=async()=>{agyCalls++;return agyWindows;};
assert.equal((await readAgy(pmAgy,false,query)).source,"pm");
assert.equal(agyCalls,0);
assert.equal((await readAgy(pmAgy,true,query)).source,"cli");
assert.equal(agyCalls,1);
const previous=await readAgy(pmAgy,true,async()=>{throw Error("offline");});
assert.ok(previous.stale&&previous.at===pmAgy.fetched_at);
assert.equal((await readAgy({...pmAgy,fetched_at:Date.now()-310000},false,query)).source,"cli");
assert.equal(agyCalls,2);
assert.deepEqual(quotaReading(null,now),{state:"없음"});
assert.equal(quotaReading({pct:0,resets:now+1,at:now},now).remaining,100);
assert.equal(quotaReading({pct:100,resets:now+1,at:now},now).remaining,0);
assert.equal(quotaReading({pct:10,resets:now,at:now},now).state,"초기화 시각 지남");
assert.equal(quotaReading({pct:10,resets:now+1,at:now-7*3600000},now).state,"오래된 기록");
assert.equal(quotaReading({pct:-1,resets:now+1,at:now},now).state,"없음");
assert.deepEqual(quotaGroups("claude",cache,{},now).map(x=>x.remaining),[40,60]);
assert.deepEqual(quotaGroups("codex",cache,{},now),[]);
const scoped={codex:{verified:true,slot:2,week:{at:now,pm:true,resets:now+60000,pct:1}}};
assert.deepEqual(quotaGroups("codex",cache,{},now,{providers:scoped}).map(x=>x.remaining),[99]);
assert.equal(policy.namespace.pmValue("codex",cache.codex,now),null);
assert.equal(policy.namespace.pmValue("codex",scoped.codex,now).text,"99%");
assert.equal(policy.namespace.pmValue("opencode",{...scoped.codex,cadence:"monthly",month:{...scoped.codex.week,pct:30}},now).text,"70%");
assert.equal(policy.namespace.pmValue("opencode",{...scoped.codex,cadence:"monthly"},now).badge,"W");
const claudeMeter={cadence:"5h",week:{at:now,pct:40,resets:now+60000},
  short:{at:now,pct:15,resets:now+60000}};
assert.equal(policy.namespace.pmValue("claude",claudeMeter,now).text,"60%");
assert.equal(policy.namespace.pmValue("claude",claudeMeter,now,"short",true).text,"85%");
assert.equal(policy.namespace.pmValue("claude",{short:claudeMeter.short},now,"week",true),null);
assert.equal(policy.namespace.pmValue("claude",{short:claudeMeter.short},now).badge,"5h");
assert.equal(policy.namespace.pmValue("claude",{week:{...claudeMeter.week,pct:100}},now).text,"0%");
assert.equal(policy.namespace.pmValue("claude",{week:{...claudeMeter.week,stale:true}},now).stale,true);
const painted=[];
globalThis.window={paint_path:(_path,color)=>{painted.push(color);return element();}};
rings.namespace.pmRing("claude",claudeMeter,
  policy.namespace.pmValue("claude",claudeMeter,now,"week",true),32,
  policy.namespace.pmValue("claude",claudeMeter,now,"short",true),"W");
assert.equal(painted.length,4);
assert.notEqual(painted[1],painted[3]);
painted.length=0;
rings.namespace.pmRing("claude",{},null,24,null,"W");
assert.equal(painted.length,2);
delete globalThis.window;
assert.equal(quotaGroups("agy",null,{weeks:{agy:{pct:30,at:now,end:now+1}}},now)[1].remaining,70);
const providerData={};
function save(id,slot,pct,resets,at,model,idle){
  const source=providerData[id]??={};
  const target=model?(source.models??={}):source;
  target[slot]={at,pct,resets,idle};
}
const when=now+3600000;
statusLimits(save,{limits:[
  {kind:"session",percent:15,resets_at:when},
  {kind:"weekly_all",percent:27,resets_at:when},
  {kind:"weekly_scoped",scope:{model:{display_name:"Fable"}},percent:31,resets_at:when}],
  seven_day_breakdown:{rows:[{percent_of_limit:67}]}},now);
const read=id=>quotaGroups(id,null,{},now,{providers:providerData});
assert.deepEqual(read("claude").map(x=>[x.name,x.remaining]),[["5시간",85],["주간",73],["Fable 주간",69]]);
const ids=["rolling","weekly","monthly"];
monitorEntry(save,"opencode",{fetched_at:now,windows:ids.map((id,i)=>({id,used:[0,.33,1][i],resets_at:when}))});
assert.deepEqual(read("opencode").map(x=>x.remaining),[100,67,0]);
// Both platforms supply the same normalized Provider Monitor timestamps.
monitorEntry(save,"opencode",{fetched_at:now,windows:[{id:"monthly",used:.25,resets_at:when}]});
assert.equal(read("opencode")[2].remaining,75);
assert.equal(read("opencode")[2].resets,when);
monitorEntry(save,"agy",{fetched_at:now,windows:[{id:"Gemini Models Weekly Limit",group:"Gemini Models",used:.33,resets_at:when},
 {id:"3p-weekly",used:0,resets_at:null}]});
assert.equal(read("agy").filter(x=>x.model).length,1);
assert.equal(read("agy").find(x=>x.name==="Gemini 주간").remaining,67);
recordAgy(save,"3p-5h",0,0,now,null,true);
assert.equal(read("agy").find(x=>x.name==="Claude · GPT 5시간").remaining,100);
assert.equal(quotaReading({idle:true,at:now-8*3600000,pct:0},now).state,"없음");
assert.equal(quotaGroups("claude",cache,{modelLimits:{claude:{Opus:{pct:12,at:now,resets:now+1}}}},now)[2].model,true);
const newer={providers:{claude:{week:{pct:25,at:now+1000,resets:now+9000000}}}};
assert.equal(quotaGroups("claude",cache,{},now+2000,newer)[1].remaining,75);
const merged=mergeProviderReadings({codex:{verified:false,week:{pct:90}},claude:{short:{pct:10},week:{pct:30},models:{Opus:{pct:15}}}},
  {claude:{week:{pct:40,pm:true},models:{Sonnet:{pct:20}}}});
assert.equal(merged.codex,undefined);
assert.equal(merged.claude.short.pct,10);
assert.equal(merged.claude.week.pct,40);
assert.deepEqual(Object.keys(merged.claude.models).sort(),["Opus","Sonnet"]);
assert.equal(mergeProviderReadings({codex:{week:{pct:90}}},{codex:{verified:true,week:{pct:1}}}).codex.week.pct,1);
assert.equal(policy.namespace.usageSummary(scoped,()=>true,now).includes("Codex 주간 1%"),true);
assert.equal(policy.namespace.usageSummary(scoped,()=>false,now),"");
assert.equal(policy.namespace.usageSummary({codex:{verified:false,week:scoped.codex.week}},()=>true,now),"");
assert.equal(policy.namespace.monitorReadings(null,{grok:{pct:10,at:now-3600000,resets:now+100}},now).Grok,undefined);
assert.equal(policy.namespace.usageSummary({claude:{week:{pct:0,idle:true,at:now}}},()=>true,now),"");
assert.equal(policy.namespace.pmValue("claude",{week:{pct:11,at:now-3600001,resets:now+1}},now).text,"89%");
assert.equal(policy.namespace.pmValue("claude",{week:{pct:11,at:now-21600000,resets:now+1}},now),null);
// The lease must prevent a second reader and a late first reader from overwriting it.
const state=new Map(),setShared=(key,value)=>state.set(key,value),shared=key=>state.get(key);
let resolveFirst,starts=0,current=now;
const args={shared,setShared,appHome:()=>"/app",enabled:()=>true,now:()=>current};
const first=policy.namespace.refreshMeters({...args,exec:async()=>{starts++;return new Promise(resolve=>resolveFirst=resolve);}});
await policy.namespace.refreshMeters({...args,exec:async()=>{starts++;return {code:0,stdout:"{}"};}});
assert.equal(starts,1);
current+=12001;
await policy.namespace.refreshMeters({...args,exec:async()=>{starts++;return {code:0,stdout:JSON.stringify({claude:{week:{pct:20,at:now,resets:now+1}}})};}});
resolveFirst({code:0,stdout:JSON.stringify({claude:{week:{pct:99,at:now,resets:now+1}}})});
await first;
assert.equal(state.get(policy.namespace.PM_KEY).providers.claude.week.pct,20);
assert.equal(starts,2);
state.set(policy.namespace.PM_KEY,{at:now,providers:{codex:{verified:true},claude:{week:{pct:22,at:now,resets:now+1}}}});
await assert.rejects(policy.namespace.refreshMeters({...args,exec:async()=>({code:1,stdout:""})}));
assert.equal(state.get(policy.namespace.PM_KEY).providers.codex,undefined);
assert.equal(state.get(policy.namespace.PM_KEY).providers.claude.week.pct,22);
await policy.namespace.refreshMeters({...args,exec:async()=>({code:0,stdout:JSON.stringify({codex:{verified:false},claude:{}})})});
assert.equal(state.get(policy.namespace.PM_KEY).providers.codex,undefined);
const live=Date.now();
cache.at=live;
cache.claude.at=live;
cache.claude.resets=live+9000000;
cache.claude.fiveHour.resets=live+3600000;
const view=new Quota({closed:false,dismiss(){}});
view.render();
assert.ok(labels.some(x=>String(x).includes("60% 남음")));
assert.ok(labels.some(x=>String(x).includes("모델별 한도")));
assert.ok(actions.has("quota-all"));
assert.ok(actions.has("quota-provider-opencode"));
actions.get("quota-provider-opencode")(null,{spawn:()=>{},notify:()=>{}});
assert.equal(view.provider,"opencode");
actions.get("quota-all")();
assert.equal(overlays.pop().mod,"agent-usage");
// The widget and detail share the same account-bound readings and commands.
mocks["./ultra-nova.js"]=nova.namespace;
mocks["./limits.js"]={fromCache:()=>null,codexLast:()=>null,codexPick:()=>null,
  sampledCodexWeek:()=>null,widgetRows:()=>[],widgetForecast:()=>({}),levelColor:()=>theme.ansi2};
let claudeEnabled=true;
mocks["./usage-agents.js"]={AGENTS:[{id:"claude",icon:"icons/claude.svg"}],agentOn:(_,id)=>id!=="claude"||claudeEnabled};
mocks["./pace.js"]={WEEK_MS:604800000};
mocks["./sh.js"]={sh:async()=>({code:1,stdout:""})};
const glanceMod=new vm.SourceTextModule(await readFile(join(import.meta.dirname,"../src/mods/agent-usage/glance.js"),"utf8"));
await glanceMod.link(async name=>{
  assert.ok(mocks[name],name);
  return new vm.SyntheticModule(Object.keys(mocks[name]),function(){
    for(const [key,value] of Object.entries(mocks[name])) this.setExport(key,value);
  });
});
await glanceMod.evaluate();
const glance=new glanceMod.namespace.default();
quotaLatest={providers:{...scoped,claude:{cadence:"5h",week:{at:live,pct:40,resets:live+9000000},
  short:{at:live,pct:15,resets:live+3600000}}}};
glance.render({});
assert.deepEqual([...actions.keys()].filter(k=>k.startsWith("usage-quota-")),
  ["agy","codex","claude","grok","opencode"].map(id=>"usage-quota-"+id));
for(const [id] of policy.namespace.PM_PROVIDERS)assert.equal(backgrounds.get("usage-quota-"+id),"#000000");
const returning=new glanceMod.namespace.default();
returning.lastRead=Date.now()-1800000;
let resumed=0;
const visible={spawn:()=>resumed++};
checking=false;
returning.render(visible);
returning.render(visible);
assert.equal(resumed,1,"refresh once when an old window becomes visible");
checking=true;
glance.render({});
const beforeLabels=labels.length;
quotaLatest.providers.agy=makeAgy("gemini","weekly",Date.now());
view.provider="agy";
view.render();
const detailLabels=labels.slice(beforeLabels);
assert.ok(detailLabels.includes("Gemini 모델")&&detailLabels.includes("Claude 및 GPT 모델"));
assert.ok(detailLabels.includes("Gemini 4 Neon, Gemini 4 Carbon"));
assert.ok(detailLabels.includes("0% 남음")&&detailLabels.includes("0개 남음"));
assert.ok(!detailLabels.some(l=>String(l).includes("NaN")));
assert.ok(actions.has("quota-refresh-agy"));
actions.get("usage-open-all")();
assert.deepEqual(overlays.pop(),{mod:"agent-usage",kind:"dialog",width:1280,height:.93});
for(const id of ["claude","codex","grok","agy","opencode"]) assert.ok(actions.has(`usage-quota-${id}`));
assert.ok(labels.includes("60%"));
assert.ok(labels.includes("W"));
let notified=0;
actions.get("usage-quota-claude")(null,{stop_propagation:()=>{},notify:()=>notified++});
assert.equal(notified,1);
assert.equal(overlays.length,0);
labels.length=0;
glance.render({});
assert.ok(labels.includes("85%"));
assert.ok(labels.includes("5h"));
actions.get("usage-detail-claude")(null,{stop_propagation:()=>{}});
assert.deepEqual(overlays[0].props,{tool:"quota",provider:"claude"});
assert.equal(overlays[0].mod,"ultra-tools");
overlays.length=0;
mouseActions.get("usage-quota-claude:right")(null,{stop_propagation:()=>{}});
assert.equal(overlays.pop().props.provider,"claude");
claudeEnabled=false;
labels.length=0;
glance.render({});
assert.ok(labels.includes("—"));
claudeEnabled=true;
// Ray keeps the period beside the value and the account slot in the tooltip only.
themeName="ultra-ray";
quotaLatest.providers.codex={verified:true,slot:2,week:{at:live,pct:1,resets:live+600000}};
sidebarData={at:Date.now(),rows:[{status:"working"},{status:"idle"},{status:"idle"}]};
const ray=new glanceMod.namespace.default();
function renderAt(width){
  actions.clear();labels.length=0;sidebarWidth=width;
  ray.render({});
}
renderAt(305);
assert.ok(labels.includes("99%") && labels.includes("W"));
assert.equal(labels.filter(x=>x==="2").length,1);
assert.ok(labels.includes("진행") && labels.includes("대기"));
assert.ok(actions.has("usage-refresh"));
actions.get("usage-open-all")();
assert.equal(overlays.pop().mod,"agent-usage");
actions.get("usage-quota-codex")(null,{stop_propagation(){}});
assert.equal(overlays.pop().props.provider,"codex");
const tap={stop_propagation(){},notify(){}};
const switchAgy=()=>actions.get("usage-quota-agy")(null,tap);
const agyData=quotaLatest.providers.agy;
assert.ok(labels.includes("85%"));
switchAgy();
renderAt(305);
assert.equal(overlays.length,0);
assert.ok(!labels.includes("85%")&&labels.includes("5h"));
assert.equal(labels.filter(x=>x==="60%").length,2,"AGY 5h and Claude weekly remain independent");
actions.get("usage-detail-agy")(null,tap);
assert.deepEqual(overlays.pop().props,{tool:"quota",provider:"agy",period:"short"});
mouseActions.get("usage-quota-agy:right")(null,tap);
assert.equal(overlays.pop().props.provider,"agy");
quotaLatest.providers.agy={...agyData,short:undefined};
renderAt(305);
assert.ok(labels.includes("—")&&!labels.includes("85%"),"never substitute weekly for a missing 5h value");
quotaLatest.providers.agy=agyData;
switchAgy();
renderAt(305);
assert.ok(labels.includes("85%")&&!labels.includes("5h"));
assert.equal(agyData.cadence,"weekly");
actions.get("usage-quota-claude")(null,{stop_propagation(){},notify(){}});
renderAt(305);
assert.ok(labels.includes("85%") && labels.includes("5h"));
renderAt(229);
assert.ok(labels.includes("W") && !labels.includes("5h") && labels.includes("99%"));
switchAgy();
renderAt(229);
assert.ok(labels.includes("5h")&&labels.includes("60%")&&labels.includes("85%"));
assert.ok(actions.has("usage-open-all") && actions.has("usage-refresh"));
hidden=true;
renderAt(305);
assert.ok(!labels.includes("대기") && !labels.includes("2"));
hidden=false;
sidebarData.at-=65000;
renderAt(305);
assert.ok(!labels.includes("진행") && labels.includes("에이전트 사용량"));
// Navigation never types into a terminal, and stale addresses cannot win a click.
jumpTerminals=["t1","sv/t1"].map((address,i)=>({address,created_ms:i+1,state:"live"}));
sidebarData={at:Date.now(),rows:jumpTerminals.map(t=>({address:t.address,status:"working",created:t.created_ms}))};
renderAt(305);
actions.get("jump-working")();
assert.equal(calls.at(-1)[1].pane,"p-t1");
jumpFocus="t1";
actions.get("jump-working")();
assert.equal(calls.at(-1)[1].pane,"p-sv/t1");
const navCount=calls.length;
jumpTerminals[0].state="finished";jumpTerminals[1].created_ms=99;
actions.get("jump-working")();
assert.equal(calls.length,navCount);
renderAt(76);
assert.deepEqual([...actions.keys()],["usage-open-all"]);
sidebarWidth=305;themeName="ultra-nova";sidebarData=undefined;
// Verify the initial report, period switches, and a delayed reply for the previous range.
const jobs=[],requested=[];
mocks["./ui.js"].label=text=>element().child(text);
mocks["./release.js"]={DEVICE:"Mac"};
mocks["./quota.js"]={readMeters:async()=>{}};
mocks.herdr.exec=async(_,args)=>{
  const days=Number(args[5]);
  requested.push(days);
  assert.ok(!args.includes("codex"));
  const models=[{name:"model-"+days,tokens:days,calls:1,sessions:1}];
  return {code:0,stdout:JSON.stringify({days,providers:{grok:{models},codex:{models}}})};
};
const report=new vm.SourceTextModule(await readFile(join(import.meta.dirname,"../src/mods/ultra-tools/usage.js"),"utf8"));
await report.link(kit);await report.evaluate();
const usage=new report.namespace.Usage({closed:false});
const cx={notify(){},spawn:job=>jobs.push(()=>job(cx))};
usage.start(cx);
await Promise.all(jobs.splice(0).map(job=>job()));
assert.deepEqual(requested,[30]);
assert.equal(usage.rows.length,1);
assert.equal(usage.rows[0].id,"grok");
usage.render(cx);
for(const n of [1,7,30,90])assert.ok(actions.has("period-"+n));
actions.get("period-7")(null,cx);
actions.get("period-90")(null,cx);
await jobs.pop()();
await jobs.pop()();
assert.equal(usage.rows[0].name,"model-90");
assert.equal(usage.days,90);
usage.rows=Array.from({length:7},(_,i)=>({id:"agy",name:"series-"+i,tokens:7-i}));
usage.total=28;usage.max=7;
labels.length=0;
usage.render(cx);
assert.ok(labels.includes("AGY  ·  series-4"));
assert.ok(!labels.includes("AGY  ·  series-5"));
actions.get("models-next")(null,cx);
labels.length=0;
usage.render(cx);
assert.ok(labels.includes("AGY  ·  series-6"));
assert.ok(!labels.includes("AGY  ·  series-4"));
assert.ok(labels.includes("확인된 토큰  28"));
actions.get("period-30")(null,cx);
assert.equal(usage.page,0);
console.log("quota data and view: ok");
