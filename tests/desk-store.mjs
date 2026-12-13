import {strict as assert} from "node:assert";
import {dirname} from "node:path";
const {syncDesk}=await import(dirname(process.env.MOD_HOME)+"/ultra-tools/desk-store.mjs");
const docs=new Map();
const calls=[];
function rpc(local="mac"){
  return {async request(method,p){
    calls.push({method,p});
    if(method==="hello")return {core:{id:local}};
    if(method==="machine.list")return {machines:[{name:"sv",id:"remote",state:"connected"}]};
    const key=(p.on?"remote":local)+":"+p.name;
    const current=docs.get(key)??{version:0,value:null};
    if(method==="doc.get")return structuredClone(current);
    assert.equal(method,"doc.set");
    if(current.version!==p.version){const error=Error("conflict");error.kind="conflict";throw error;}
    docs.set(key,{version:current.version+1,value:structuredClone(p.value)});
    return {version:current.version+1};
  }};
}
const mac={on:null,coreId:"mac",space:"sp-test"};
const sv={on:"sv",coreId:"remote",space:"sp-test"};
const note=await syncDesk({kind:"notes",...sv},rpc());
assert.deepEqual(note,{version:0,text:""});
const written=await syncDesk({kind:"notes",...sv,version:0,change:{op:"save",text:"# 프로젝트\n내용"}},rpc());
assert.equal(written.version,1);
assert.equal((await syncDesk({kind:"notes",...sv},rpc("other"))).text,"# 프로젝트\n내용");
const stale=await syncDesk({kind:"notes",...sv,version:0,change:{op:"save",text:"다른 초안"}},rpc());
assert.equal(stale.conflict,true);
assert.equal((await syncDesk({kind:"notes",...sv},rpc())).text,"# 프로젝트\n내용");
await assert.rejects(syncDesk({kind:"notes",...{...sv,coreId:"wrong"}},rpc()));
await assert.rejects(syncDesk({kind:"notes",...sv,version:1,change:{op:"save",text:"x".repeat(50001)}},rpc()));
assert.ok(calls.some(x=>x.method==="doc.get"&&x.p.on==="sv"));
assert.ok(calls.some(x=>x.method==="doc.get"&&x.p.name.startsWith("uh-note-")));

let doc=await syncDesk({kind:"prompts",...mac},rpc());
assert.equal(doc.items.length,0);
async function apply(change){doc=await syncDesk({kind:"prompts",...mac,version:doc.version,change},rpc());return doc;}
await apply({op:"add",title:"검증",text:"전체 검증",scope:"common",agent:"All"});
await apply({op:"add",title:"Codex",text:"코드 점검",scope:"space",agent:"Codex"});
assert.equal(doc.items.length,2);
assert.equal(doc.items[0].space,null);
assert.equal(doc.items[1].space,"sp-test");
const [id1,id2]=doc.items.map(x=>x.id);
await apply({op:"favorite",id:id2});
assert.equal(doc.items[1].favorite,true);
await apply({op:"edit",id:id1,title:"수정",text:"새 내용",scope:"common",agent:"Claude"});
assert.equal(doc.items[0].agent,"Claude");
await apply({op:"move",id:id2,by:-1});
assert.equal(doc.items[1].order,1); // only one item in its scope
await apply({op:"remove",id:id1});
assert.equal(doc.items.length,1);
const remote=await syncDesk({kind:"prompts",...mac,version:0,change:{op:"add",title:"old",text:"old",scope:"common",agent:"All"}},rpc());
assert.equal(remote.conflict,true);
await assert.rejects(syncDesk({kind:"prompts",...mac,version:doc.version,change:{op:"add",title:"bad",text:"x",scope:"common",agent:"unknown"}},rpc()));
assert.equal((await syncDesk({kind:"prompts",...mac},rpc())).items.length,1);
assert.ok(calls.some(x=>x.method==="doc.get"&&x.p.name==="uh-prompts-v1"));
console.log("DESK STORE: two-screen notes, CAS conflicts, owner validation, prompt actions passed");
