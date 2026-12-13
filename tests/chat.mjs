import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";

const root=resolve("src/mods/ultra-tools");
const files={"./chat-model.mjs":await readFile(resolve(root,"chat-model.mjs"),"utf8"),
  "./chat.js":await readFile(resolve(root,"chat.js"),"utf8")};
const context=vm.createContext({Date,JSON,Map,Set,Object,String,Number,Math,Array,localStorage:{getItem:()=>JSON.stringify([
  {id:"req1",source:"t1",target:"t2",agent:"Helper",project:"Project",at:100,text:"Review task",reply:"Done",checked:140}])}});
const modules=new Map();
let reads=0, hcReads=0, sends=0;
const sharedData={"ultra.chat.since":1};
const element=()=>new Proxy({}, {get:(_target,key)=>key==="children"?()=>element():()=>element()});
const stub={
  herdr:{appHome:()=>"/app",readTextFile:async path=>{reads++;assert.equal(path,"/app/ray-chat/log.json");
    return JSON.stringify({agents:{"t1@1":{key:"t1@1",root:"t1@1",address:"t1",label:"Lead"},
      "t2@2":{key:"t2@2",root:"t1@1",address:"t2",label:"Helper"}},items:[
        {id:"a",kind:"message",ts:110,from:"t1@1",to:"t2@2",text:"[Ultra 협업 요청 req1] Review task"},
        {id:"b",kind:"message",ts:120,from:"t2@2",to:"t1@1",text:"Reply"}]});},
    openOverlay:()=>{sends++;},shared:key=>sharedData[key],setShared:(key,value)=>{sharedData[key]=value;},
    terminals:()=>[],theme:()=>({})},
  "./hc-threads.js":{readHcThreads:async()=>{hcReads++;return {agents:{
    "t1@1":{key:"t1@1",root:"t1@1",address:"t1",label:"Lead"},
    "t2@2":{key:"t2@2",root:"t1@1",address:"t2",label:"Helper"}},items:[
      {id:"b",kind:"message",ts:120,from:"t2@2",to:"t1@1",text:"Reply"},
      {id:"c",kind:"message",ts:130,from:"t2@2",to:"t1@1",text:"New reply"}]};}},
  "gpui-base":{ScrollHandle:{new:()=>({scroll_to_item(){},release(){}})},TextView:{markdown:element},v_flex:element},
  "gpui-kit":{div:element},"./ui.js":{button:element,label:element,line:element,list:element,note:element}
};
async function link(name) {
  if(modules.has(name))return modules.get(name);
  const exports=stub[name];
  const module=exports?new vm.SyntheticModule(Object.keys(exports),function(){
    for(const [key,value] of Object.entries(exports))this.setExport(key,value);
  },{context}):new vm.SourceTextModule(files[name],{context});
  modules.set(name,module);return module;
}
const model=await link("./chat-model.mjs");await model.link(link);await model.evaluate();
const {threadsFromRay,threadsFromCollab,mergeThreads}=model.namespace;
const raw={agents:{"a@1":{root:"a@1",address:"a",label:"Lead"},"b@2":{root:"a@1",address:"b",label:"Helper"}},
  items:[{id:"2",kind:"message",ts:20,from:"b@2",to:"a@1",text:"second"},
    {id:"1",kind:"message",ts:10,from:"a@1",to:"b@2",text:"first"}]};
const ray=threadsFromRay(raw);
assert.equal(ray.length,1);
assert.deepEqual(Array.from(ray[0].messages,m=>m.text),["first","second"]);
assert.equal(ray[0].members.length,2);
assert.equal(threadsFromCollab([]).length,0);
assert.equal(mergeThreads(ray,[]).length,1);
const chatModule=await link("./chat.js");await chatModule.link(link);await chatModule.evaluate();
const host={closed:false,terminal:"t1",space:{id:"space"}};
const chat=new chatModule.namespace.Chat(host);
const jobs=[],cx={notify(){},spawn:job=>jobs.push(job),timer:{every(){}}};
chat.start(cx);
assert.equal(reads,0,"reading starts in the async task");
await jobs.shift()(cx);
assert.equal(reads,1);
assert.equal(hcReads,1);
assert.equal(sends,0,"opening and refreshing chat must not send or open another overlay");
assert.equal(chat.threads.length,2,"hc and preexisting collaboration records are integrated");
const hcThread=chat.threads.find(thread=>thread.source==="hc");
assert.equal(hcThread.messages.length,3,"overlapping hc records are deduplicated by message ID");
assert.deepEqual(Array.from(hcThread.messages,m=>m.from),["Lead","Helper","Helper"]);
assert.equal(sharedData["ultra.chat.unread"],4);
chat.since=Date.now();
assert.equal(chat.unread(),0,"old history must not generate fresh alerts on first install");
chat.since=1;
assert.equal(chat.render(cx).length,3);
chat.viewThread(hcThread,cx);
assert.equal(sharedData["ultra.chat.unread"],1);
assert.equal(chat.render(cx).length,6);
chat.refresh(cx);
await jobs.shift()(cx);
assert.equal(reads,2);
assert.equal(hcReads,2);
chat.close();
console.log("CHAT: chronology, participants, old collaboration, read-only load OK");
