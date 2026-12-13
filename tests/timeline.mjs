import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";

const dir=join(dirname(process.env.MOD_HOME),"ultra-tools");
const projects=[{id:"sp1",machine:null,name:"App",folder:"/projects/app"},
  {id:"sv/sp2",machine:"sv",name:"App",folder:"C:/app"},
  {id:"sv/sp3",machine:"sv",name:"Hidden",folder:"C:/archived"}];
const archive={schema:1,machines:{"@local":{coreId:"mac"},sv:{coreId:"win"}},
  records:{"win:sp3":{coreId:"win",spaceId:"sp3",folder:"C:/archived",archived:{value:true}}}};
const agents=["t1","sv/t1","sv/t2","t3","t4"].map((address,i)=>({
  address,space:projects[i%3].id,pane:"p"+i,tab:"tb"+i,app:i===1?"antigravity":"codex"}));
const calls=[];
const api={
  agents:()=>agents,terminals:()=>agents.map(a=>({...a,state:"live",created_ms:22})),
  spaces:()=>projects,panes:()=>agents.slice(0,3).map(a=>({...a,terminal:a.address})),
  theme:()=>({}),shared:name=>name==="ultra.archive.v1"?archive:undefined,
  run:(name,args)=>calls.push([name,args.pane]),window:()=>({visible:true}),
  exec:async (cmd,args,opts)=>{
    const {queries,core}=JSON.parse(args.at(-1));
    assert.equal(core,opts.on?"win":"mac");
    assert.equal(queries.length,1);
    assert.equal(queries[0].id,"t1");
    const sid=opts.on?"agy-id":"codex-id";
    if(queries[0].key) assert.equal(queries[0].sid,sid);
    return {code:0,stdout:JSON.stringify({t1:{sid,rows:[{key:"1",at:opts.on?100:50,prompt:"message"}]}})};
  }
};
const modules={"gpui-base":{Input:null,h_flex:null,v_flex:null,TextView:null},"gpui-kit":{div:null},herdr:api};
const cache=new Map();
async function link(name) {
  if(cache.has(name))return cache.get(name);
  const m=modules[name];
  const mod=m?new vm.SyntheticModule(Object.keys(m),function(){for(const k of Object.keys(m))this.setExport(k,m[k]);}):
    new vm.SourceTextModule(await readFile(join(dir,name),"utf8"));
  cache.set(name,mod);return mod;
}
const module=await link("./timeline.js");await module.link(link);await module.evaluate();
const {Timeline,visibleSessions}=module.namespace;
const {compactTokens,promptText}=cache.get("./timeline-view.js").namespace;
assert.equal(compactTokens(6800),"6.8K");
assert.equal(compactTokens(0),"0");
assert.equal(compactTokens(1020300),"1M");
assert.equal(promptText('<send_user_message_question_reply>[{"answer":"결정"}]</send_user_message_question_reply>'),"결정");
assert.equal(promptText("질문 본문"),"질문 본문");
const v={terminal:"t1",space:projects[0],busy:false,page:0,handle:{focus(){}},
  field:{text:"",value(){return this.text;},set_value(x){this.text=x;},blur(){}},job(cx,work){this.pending=work();},dismiss(){}};
const jobs=[];
const cx={notify(){},spawn(fn){jobs.push(fn);},timer:{every(){}}};
const finish=()=>jobs.shift()(cx);
const time=new Timeline(v);
assert.equal(visibleSessions(v,"current").length,1);
assert.equal(visibleSessions(v,"all").length,2);
time.start(cx);
assert.equal(time.scope,"all");
await finish();
assert.deepEqual(time.filtered().map(r=>r.sid),["codex-id"]);
assert.deepEqual(time.waiting,["sv"]);
await finish();
assert.equal(time.loaded,2);
assert.deepEqual(time.filtered().map(r=>r.sid),["agy-id","codex-id"]);
assert.equal(time.count("AGY"),1);
assert.equal(time.count("Claude"),0);
time.load(cx,"all");
await finish();
time.load(cx,"current");
await finish(); // Late peer result from the previous scope.
await finish();
assert.deepEqual(time.filtered().map(r=>r.sid),["codex-id"]);
v.field.set_value("no such project");v.page=3;
assert.equal(time.filtered().length,0);
time.reset(cx);
await finish();await finish();
assert.equal(time.scope,"all");
assert.equal(v.page,0);
assert.equal(time.filtered().length,2);
time.filter="AGY";
assert.equal(time.filtered().length,1);
time.openFirst({});await v.pending;
time.showPane();assert.deepEqual(calls,[["pane.focus","p1"]]);
agents[1].pane="replaced";
time.showPane();assert.equal(calls.length,1);
console.log("TIMELINE: machine isolation, archived/hidden exclusion, detail and stable pane navigation OK");
