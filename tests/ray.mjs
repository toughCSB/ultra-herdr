import assert from "node:assert/strict";
import {splitViews,splitRects} from "../src/mods/ultra-archive/splits.mjs";
import {nextAlerts,deliver} from "../src/mods/ultra-agents/alerts.js";

const leaf=terminal=>({content:{terminal}});
const root={type:"row",children:[leaf("t1"),{type:"column",size:{weight:3},children:[leaf("t2"),leaf("t3")]}]};
assert.deepEqual(splitRects(root),[["t1",0,0,.25,1],["t2",.25,0,.75,.5],["t3",.25,.5,.75,.5]]);
assert.deepEqual(splitRects({type:"column",children:[leaf("t4"),{id:"p2",content:{mod:"file-editor"}}]}),
  [["t4",0,0,1,.5],["p2",0,.5,1,.5]]);
const answer=await splitViews([{on:"sv",tabs:["tab1"]},{on:"home",tabs:["tab1"]}],{request(method,p){
  if(method==="hello")return;
  if(p.on==="home")throw Error("disconnected");
  assert.deepEqual(p,{name:"herdr-app",on:"sv"});
  return {value:{spaces:[{tabs:[{id:"tab1",root},{id:"tab2",root}]}]}};
}});
assert.deepEqual(Object.keys(answer),["sv/tab1"]);
assert.equal(answer["sv/tab1"][2][0],"sv/t3");
const config={enabled:true,generation:1,topic:"a".repeat(26),done:true};
const terms=[{address:"t1",created_ms:4},{address:"sv/t1",created_ms:42}];
const scan=(prev,status,choice=config)=>nextAlerts(prev,choice,terms.map(t=>({...t,status})),terms);
const first=scan(null,"done");
assert.deepEqual(first.pending,[]);
const blocked=scan(first,"blocked");
assert.deepEqual(blocked.pending,["blocked"]);
assert.deepEqual(scan(blocked,"blocked").pending,[]);
assert.deepEqual(scan(blocked,"done",{enabled:false}).pending,[]);
assert.deepEqual(scan(blocked,"done",{...config,generation:2}).pending,[]);
let sent=[];
await deliver(config.topic,blocked.pending,"SV",async(_,o)=>{sent.push(JSON.parse(o.body));return {ok:true};});
assert.equal(sent.length,1);
assert.deepEqual(Object.keys(sent[0]).sort(),["message","priority","title","topic"]);
console.log("Ray split mapping and opt-in private notification checks passed");
