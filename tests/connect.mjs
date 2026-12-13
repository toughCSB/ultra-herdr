import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";

const root=resolve("src/mods/ultra-tools");
const saves=new Map(), calls=[];
const storage={getItem:k=>saves.get(k)??null,setItem:(k,v)=>saves.set(k,v)};
const current={address:"t1",pane:"p1",core:"mac",machine:"Mac",project:"Current",
  agent:"Codex",query:{created:1,id:"t1",app:"codex"}};
const target={address:"sv/t2",pane:"p2",core:"svcore",machine:"SV",project:"Other",
  agent:"Claude",query:{created:2,id:"t2",app:"claude-code"}};
let sessions=[current,target], replies={};
const api={
  hc:async args=>{calls.push(["hc",args]);return {code:0,stdout:"{}"};},
  exec:async (cmd,args,opts)=>{calls.push([cmd,args,opts]);return {code:0,stdout:"[]"};},
  spaces:()=>[{id:"sp1",folder:"/project",machine:null}],
  theme:()=>({}),shared:()=>null
};
const stubs={
  herdr:api,
  "gpui-kit":{div:()=>({})},
  "gpui-base":{},
  "./release.js":{DEVICE:"Mac"},
  "./timeline.js":{
    Timeline:class {constructor(){this.entries=[];this.waiting=[];this.issues=[];this.loaded=0;}start(){}},
    visibleSessions:(_host,scope)=>scope==="current"?sessions.slice(0,1):sessions,
    queryHost:async ([session],limit,detail)=>{
      calls.push(["query",session.address,limit,detail]);
      return {[session.query.id]:{sid:"chat-1",rows:detail?[replies.detail]:[replies.list]}};
    }
  },
  "./ui.js":{button:()=>({}),device:()=>{},input:()=>{},label:()=>{},line:()=>{},list:()=>{},note:()=>{},row:()=>{}}
};
const context=vm.createContext({localStorage:storage,URL,Date,console});
const cache=new Map();
async function link(name) {
  if(cache.has(name))return cache.get(name);
  const stub=stubs[name];
  const mod=stub?new vm.SyntheticModule(Object.keys(stub),function(){
    for(const key of Object.keys(stub))this.setExport(key,stub[key]);
  },{context}):new vm.SourceTextModule(await readFile(resolve(root,name),"utf8"),{context});
  cache.set(name,mod);return mod;
}
async function load(name) {
  const mod=await link(name);await mod.link(link);await mod.evaluate();return mod.namespace;
}
const {dashboardItems,Dashboard}=await load("./dashboard.js");
const record={at:20,prompt:"Fix it",paths:["a.js"],programs:["node"],tools:["Edit"],links:["https://a.test"],
  tokens:12,source:{machine:"SV",agent:"Claude",project:"Other",tab:"tab"}};
assert.deepEqual(Array.from(dashboardItems([record],"files"),x=>x.value),["a.js"]);
assert.deepEqual(Array.from(dashboardItems([record],"links"),x=>x.value),["https://a.test"]);
assert.deepEqual(Array.from(dashboardItems([record],"usage"),x=>x.value),["출력 12 토큰"]);
const host={space:{id:"sp1",folder:"/project",machine:null},on:null,terminal:"t1",closed:false,busy:false,
  field:{text:"",value(){return this.text;},set_value(x){this.text=x;}},
  job(_cx,fn){this.pending=fn();}};
const dash=new Dashboard(host);
dash.timeline.entries=[record];
assert.equal(dash.filtered().length,1);
host.field.set_value("no match");
assert.equal(dash.filtered().length,0);
host.field.set_value("");

const {Collab,collabMessage}=await load("./collab.js");
const cx={notify(){}};
const chat=new Collab(host);
chat.start(cx);
chat.choose(target,cx);
host.field.set_value("Review the build");
chat.prepare(cx);
assert.equal(calls.length,0,"preparing must not send");
assert.match(collabMessage(current,"hello","id"),/요청 세션 Current/);
await chat.send(cx);
await host.pending;
assert.equal(calls.filter(x=>x[0]==="hc").length,1);
assert.deepEqual(Array.from(calls.find(x=>x[0]==="hc")[1].slice(0,3)),["send","--json","sv/t2"]);
assert.equal(chat.rows.length,1);
const requestId=chat.rows[0].id;
replies.list={key:"turn",prompt:"[Ultra 협업 요청 "+requestId+"]",status:"done"};
replies.detail={...replies.list,reply:"Looks good"};
await chat.check(chat.rows[0],cx);
await host.pending;
assert.equal(chat.rows[0].reply,"Looks good");
host.field.set_value("Next question");
chat.prepare(cx);
sessions=[current];
chat.send(cx);
assert.equal(calls.filter(x=>x[0]==="hc").length,1,"stale target must not receive a send");

const {parsePrs,Prs}=await load("./prs.js");
assert.equal(parsePrs('[{"number":3,"title":"Fix","url":"https://github.com/x/y/pull/3"}]')[0].number,3);
assert.throws(()=>parsePrs("{}"));
const prs=new Prs(host);
assert.equal(calls.filter(x=>x[0]==="gh").length,0,"PRs may query only when opened");
prs.start(cx);
await host.pending;
const gh=calls.filter(x=>x[0]==="gh");
assert.equal(gh.length,3);
for(const [,args,opts] of gh){
  assert.deepEqual(Array.from(args.slice(0,2)),["pr","list"]);
  assert.equal(opts.cwd,"/project");
  assert.equal(opts.on,null);
  assert(!args.some(x=>["auth","login","merge","review","edit","create"].includes(x)));
}
console.log("CONNECT: categories, manual send and reply matching, stale-target guard, read-only PR queries OK");
