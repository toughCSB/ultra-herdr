import {strict as assert} from "node:assert";
import {dirname} from "node:path";
const dir=dirname(process.env.MOD_HOME);
const {switchRows,projectMatches,launchPlan,agentOptions,wrapAgentColorHost,webUrl,origins}=await import(dir+"/ultra-tools/model.js");
const {syncTodos}=await import(dir+"/ultra-archive/todos.mjs");

const folder=String.raw`D:\Demo Work\Project\음악회`;
const spaces=[{id:"sv/sp1",machine:"sv",name:"one",folder},{id:"sv/sp2",machine:"sv",name:"two",folder},
  {id:"sp3",machine:null,name:"local",folder:"/home/me"}];
const archive={schema:1,machines:{sv:{coreId:"remote"}},records:{},pending:[
  {key:"remote:sp2",spaceId:"sp2",folder,coreId:"remote",field:"archived",value:true,id:"x",at:1}]};
const agents=["sv/t1","sv/t2","t3","t4","sv/t5","t6"].map((address,i)=>({
  address,space:spaces[i%3].id,tab:"tb"+i,pane:"p"+i,app:i===2?"agy":"codex",device:i%3===2?"Mac":"SV",status:"idle"}));
const input={agents,spaces,archive,terminals:agents.map(a=>({address:a.address,state:"live"})),
  panes:agents.filter((a,i)=>i!==3).map(a=>({terminal:a.address,pane:a.pane,tab:a.tab})),
  focus:{terminal:"t3"},recent:["t3","t6","sv/t1"],query:""};
assert.deepEqual(switchRows(input).map(a=>a.address),["t6","sv/t1","t3"]);
assert.deepEqual(switchRows({...input,query:"mac agy"}).map(a=>a.address),["t3"]);
assert.deepEqual(projectMatches(spaces,archive,"sv","d:/DEMO work/Project/음악회").open,[spaces[0]]);
const agent=agentOptions([{installed:true,run:["codex"],name:"Codex"}],true);
const args={spaces,archive,folder,machine:"sv",agent:agent[0]};
assert.deepEqual(launchPlan({...args,target:"sv/sp1"}),["tab.new",{space:"sv/sp1",folder,argv:["codex","--no-daemon"]}]);
assert.throws(()=>launchPlan({...args,target:"sv/sp2"}));
assert.throws(()=>launchPlan({...args,folder:"../temp"}));
assert.deepEqual(launchPlan({...args,folder:folder+"/new",agent:agent[1]}),["space.new",
  {machine:"sv",folder:folder+"/new",argv:["agy"],name:"new"}]);
const wrappedAgy=launchPlan({...args,folder:folder+"/new",agent:agent[1],colorHost:true})[1].argv;
assert.equal(wrappedAgy[0],"node");
assert.equal(wrappedAgy[3],"agy");
assert.equal(wrappedAgy[4],"agy");
assert.deepEqual(wrapAgentColorHost(["codex","--no-daemon"]),["codex","--no-daemon"]);
assert.equal(launchPlan({...args,machine:null,folder:"/Users/me/test"})[1].machine,"");
assert.equal(webUrl("localhost:5173/hello"),"http://localhost:5173/hello");
for(const bad of ["file:///tmp","javascript:void(0)","https://a@b.co","http://localhost:65540","http://test/\\bad","http://test/\narg"])
  assert.throws(()=>webUrl(bad));
assert.deepEqual(origins(["https://example.org/t","http://localhost:8080/path?secret=123","http://0.0.0.0:3000"]
  .map(line=>({cells:[...line].map(text=>({text}))}))),["http://127.0.0.1:3000","http://localhost:8080"]);

const docs=new Map();
const rpc=local=>({async request(method,p){
  if(method==="hello")return {core:{id:local}};
  if(method==="machine.list")return {machines:[{name:"sv",id:"remote",state:"connected"}]};
  const key=(p.on?"remote":local)+":"+p.name;
  assert.ok(p.name.length<=32);
  const prev=docs.get(key)??{version:0,value:null};
  if(method==="doc.get")return structuredClone(prev);
  assert.equal(method,"doc.set");
  assert.equal(p.version,prev.version);
  docs.set(key,{version:p.version+1,value:structuredClone(p.value)});
}});
const remote={space:"sp1",on:"sv",coreId:"remote"};
const local={...remote,on:null};
const read=()=>syncTodos(local,rpc("remote"));
assert.equal((await read()).items.length,0);
const added=await syncTodos({...remote,version:0,change:{op:"add",text:"기기 테스트"}},rpc("mac"));
const id=added.items[0].id;
assert.deepEqual(await read(),added);
assert.equal((await syncTodos({...local,version:0,change:{op:"remove",id}},rpc("remote"))).conflict,true);
await syncTodos({...local,version:1,change:{op:"edit",text:"수정",id}},rpc("remote"));
assert.equal((await syncTodos({...remote,version:2,change:{op:"toggle",id}},rpc("mac"))).items[0].done,true);
assert.equal((await read()).items[0].text,"수정");
assert.equal((await syncTodos({...remote,version:3,change:{op:"remove",id}},rpc("mac"))).items.length,0);
await assert.rejects(syncTodos({...remote,coreId:"other"},rpc("mac")));
console.log("TOOLS: visible agents, exact launch, preview URLs, two-screen tasks and conflicts passed");
