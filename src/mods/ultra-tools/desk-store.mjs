import {createHash, randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";

const isObject = x => x !== null && typeof x === "object" && !Array.isArray(x);
const validSpace = x => typeof x === "string" && /^sp[a-z0-9_-]{1,80}$/i.test(x);
const validAgent = x => ["All","Codex","Claude","Antigravity","Grok","OmO","Hermes"].includes(x);
const nameFor = space => "uh-note-" + createHash("sha256").update(space).digest("hex").slice(0,24);

function checkItems(value) {
  if (value == null) return [];
  if (!isObject(value) || value.schema !== 1 || !Array.isArray(value.items) || value.items.length > 200 ||
    !value.items.every(x=>isObject(x) && typeof x.id === "string" && /^[a-f0-9-]{36}$/.test(x.id) &&
      typeof x.title === "string" && x.title.length <= 100 && typeof x.text === "string" && x.text.length <= 4000 &&
      ["common","space"].includes(x.scope) && (x.scope === "common" ? x.space === null : validSpace(x.space)) &&
      validAgent(x.agent) && typeof x.favorite === "boolean" && Number.isSafeInteger(x.order)))
    throw Error("프롬프트 문서 형식을 확인하세요. 기존 자료는 보존됩니다.");
  const ids=value.items.map(x=>x.id);
  if (new Set(ids).size !== ids.length) throw Error("중복된 프롬프트 ID가 있습니다.");
  return value.items;
}
function checkNote(value, space) {
  if (value == null) return "";
  if (!isObject(value) || value.schema !== 1 || value.space !== space || typeof value.text !== "string" || value.text.length > 50000)
    throw Error("메모 문서 형식을 확인하세요. 기존 자료는 보존됩니다.");
  return value.text;
}
async function verifyOwner({on, coreId}, rpc) {
  if (!coreId || !(on === null || typeof on === "string" && on)) throw Error("기기 연결 정보가 없습니다.");
  const hello=await rpc.request("hello",{generation:1});
  const owner=on===null ? hello.core : (await rpc.request("machine.list",{})).machines
    .find(m=>m.name===on && !m.temporary && m.state==="connected");
  if (owner?.id!==coreId) throw Error("기기 연결이 달라졌습니다. 다시 열어 주세요.");
}
export async function syncDesk(request, rpc) {
  const {kind,space,on,coreId,version,change}=request??{};
  if (!["notes","prompts"].includes(kind) || !validSpace(space)) throw Error("프로젝트를 확인하세요.");
  await verifyOwner({on,coreId},rpc);
  const target={name:kind==="notes"?nameFor(space):"uh-prompts-v1",...(on?{on}:{})};
  const read=async()=>{
    const doc=await rpc.request("doc.get",target);
    if (!Number.isSafeInteger(doc.version) || doc.version<0) throw Error("문서 버전을 확인하세요.");
    return kind==="notes" ? {version:doc.version,text:checkNote(doc.value,space)} :
      {version:doc.version,items:checkItems(doc.value)};
  };
  const current=await read();
  if (!change) return current;
  if (version!==current.version) return {...current,conflict:true};
  let value;
  if (kind==="notes") {
    if (change.op!=="save" || typeof change.text!=="string" || change.text.length>50000)
      throw Error("메모는 50,000자까지 저장할 수 있습니다.");
    value={schema:1,space,text:change.text};
  } else {
    const items=current.items.map(x=>({...x}));
    const {op,id}=change;
    const item=items.find(x=>x.id===id);
    if (op==="add" || op==="edit") {
      const {title,text,scope,agent}=change;
      if (typeof title!=="string" || !title.trim() || title.length>100 ||
        typeof text!=="string" || !text.trim() || text.length>4000 ||
        !["common","space"].includes(scope) || !validAgent(agent))
        throw Error("제목 1~100자, 본문 1~4,000자와 범위를 확인하세요.");
      if (op==="add") {
        if (items.length>=200) throw Error("프롬프트는 200개까지 저장할 수 있습니다.");
        items.push({id:randomUUID(),title:title.trim(),text,scope,space:scope==="space"?space:null,
          agent,favorite:false,order:items.length?Math.max(...items.map(x=>x.order))+1:0});
      } else if (item) Object.assign(item,{title:title.trim(),text,scope,space:scope==="space"?space:null,agent});
      else throw Error("프롬프트가 변경되었습니다. 새로고침하세요.");
    } else if (!item) throw Error("프롬프트가 변경되었습니다. 새로고침하세요.");
    else if (op==="remove") items.splice(items.indexOf(item),1);
    else if (op==="favorite") item.favorite=!item.favorite;
    else if (op==="move") {
      if (![1,-1].includes(change.by)) throw Error("이동 방향을 확인하세요.");
      const peers=items.filter(x=>x.scope===item.scope && x.space===item.space).sort((a,b)=>a.order-b.order);
      const from=peers.indexOf(item), other=peers[from+change.by];
      if (other) [item.order,other.order]=[other.order,item.order];
    } else throw Error("지원하지 않는 작업입니다.");
    value={schema:1,items};
  }
  try {await rpc.request("doc.set",{...target,version,value});}
  catch(e) {if(e.kind==="conflict")return {...await read(),conflict:true};throw e;}
  return read();
}

class Rpc {
  constructor() {
    this.child=spawn(process.platform==="win32"?"hc.exe":"hc",["connect"],
      {stdio:["pipe","pipe","pipe"],windowsHide:true});
    this.pending=new Map();this.sequence=0;this.buffer="";
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data",chunk=>this.read(chunk));
    this.child.stdout.on("error",e=>this.fail(e));
    this.child.stdin.on("error",e=>this.fail(e));
    this.child.on("error",e=>this.fail(e));
    this.child.on("exit",code=>this.fail(Error(`Core connection exited (${code})`)));
  }
  fail(error){for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}this.pending.clear();}
  read(chunk){
    this.buffer+=chunk;
    if(this.buffer.length>2_000_000)return this.fail(Error("Core reply too large"));
    for(;;){
      const end=this.buffer.indexOf("\n");if(end<0)break;
      const line=this.buffer.slice(0,end).trim();this.buffer=this.buffer.slice(end+1);if(!line)continue;
      let reply;try{reply=JSON.parse(line);}catch{return this.fail(Error("Invalid Core reply"));}
      const p=this.pending.get(reply.id);if(!p)continue;
      this.pending.delete(reply.id);clearTimeout(p.timer);
      if(reply.error){const e=Error(reply.error.message??"Core request failed");e.kind=reply.error.data?.kind;p.reject(e);}
      else p.resolve(reply.result);
    }
  }
  request(method,params){
    const id=++this.sequence;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error("Core request timed out"));},5500);
      this.pending.set(id,{resolve,reject,timer});
      try{this.child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");}
      catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
    });
  }
  close(){this.child.stdin.end();this.child.kill();}
}

if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]){
  const rpc=new Rpc();
  const lifetime=setTimeout(()=>rpc.close(),19000);
  try{process.stdout.write(JSON.stringify(await syncDesk(JSON.parse(process.argv[2]??"{}"),rpc)));}
  catch(e){process.stderr.write(String(e?.message??e));process.exitCode=1;}
  finally{clearTimeout(lifetime);rpc.close();}
}
