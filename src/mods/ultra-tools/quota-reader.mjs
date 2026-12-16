// Only metering fields leave the reader. AGY can also use its official CLI.
import {readAgy} from "./agy-quota.mjs";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {monitorEntry,recordAgy,statusLimits,mergeProviderReadings} from "./quota-sources.mjs";
import {homedir} from "node:os";
import {join,dirname,isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";
import {readFile,stat} from "node:fs/promises";
const home=homedir(), now=Date.now(), AGE=6*3600000;
const providers={};
const primary={};
let agyEntry;
const enabled=process.argv.slice(2);
const stamp=x=>typeof x==="number"?(x<1e11?x*1000:x):Date.parse(x);
async function json(file){
  try{
    const s=await stat(file);
    if(!s.isFile()||s.size>1048576)return {};
    return {data:JSON.parse((await readFile(file,"utf8")).replace(/^\uFEFF/,"")),at:Math.floor(s.mtimeMs)};
  }catch{return {};}
}
function save(id,slot,pct,reset,at,model=false,idle=false){
  const resets=stamp(reset);
  if(!Number.isFinite(at)||at>now||now-at>=AGE||!Number.isFinite(pct)||pct<0||pct>100)return;
  if(!idle&&(!Number.isFinite(resets)||resets<=now))return;
  const provider=providers[id]??={};
  const target=model?(provider.models??={}):provider;
  if(!target[slot]||target[slot].at<at)target[slot]=idle?{at,pct,idle:true}:{at,pct,resets};
}
async function claude(){
  const {data:cache}=await json(join(home,".agentdeck/usage-cache.json"));
  for(const [slot,pre] of [["short","fiveHour"],["week","sevenDay"]])
    save("claude",slot,cache?.data?.[pre+"Percent"],cache?.data?.[pre+"ResetsAt"],cache?.fetchedAt);
  const {data:report,at}=await json(join(home,".agentdeck/usage-raw-debug.json"));
  const last=await json(join(home,".claude/.last-statusline.json"));
  statusLimits(save,report,at);
  statusLimits(save,last.data?.rate_limits,last.at);
}
async function agy(){
  const dir=join(home,".gemini/antigravity-cli");
  const cfg=await json(join(dir,"settings.json"));
  // Only use the path of an installed statusline, never execute its command.
  const cmd=String(cfg.data?.statusLine?.command??"");
  const entry=cmd.match(/(?:^|\s|["'])((?:[A-Za-z]:[\\/]|\/)(?:(?![A-Za-z]:)[^'"\r\n])*?[\\/]agy-statusline[\\/]statusline\.py)(?=["'\s]|$)/i)?.[1];
  const paths=new Set([join(dir,".last-statusline.json"),join(home,"agy-statusline/last_payload.json")]);
  if(entry&&isAbsolute(entry)&&!entry.includes("..")&&!entry.includes(".exe "))paths.add(join(dirname(entry),"last_payload.json"));
  for(const file of paths){
    const {data,at}=await json(file);
    for(const [name,r] of Object.entries(data?.quota??{})){
      const m=name.match(/^(3p|gemini(?:-[a-z0-9-]+)?)-(5h|weekly)$/);
      if(!m||!Number.isFinite(r?.remaining_fraction))continue;
      const reset=stamp(r.reset_time)>0?stamp(r.reset_time):r.reset_in_seconds>0?at+1000*r.reset_in_seconds:stamp(r.reset_time);
      recordAgy(save,name,(1-r.remaining_fraction)*100,reset,at,null,r.remaining_fraction===1);
    }
  }
}
async function monitor(){
  const script=fileURLToPath(new URL("./provider_snapshot.py",import.meta.url));
  const {stdout}=await promisify(execFile)(process.platform==="win32"?"python":"python3",
    ["-I","-B","-X","utf8",script],{timeout:3500,windowsHide:true,maxBuffer:262144});
  for(const [id,entry] of Object.entries(JSON.parse(stdout))){
    if(!enabled.includes(id)||!["claude","codex","grok","agy","opencode"].includes(id))continue;
    if(id==="agy"){agyEntry=entry;continue;}
    if(id==="codex"&&!entry.verified)continue;
    const collect=(key,slot,pct,reset,at,model=false)=>{
      if(!Number.isFinite(pct)||pct<0||pct>100||!Number.isFinite(at)||at>now||now-at>=AGE||
        !Number.isFinite(reset)||reset<=now)return;
      const output=primary[key]??={};
      const slots=model?(output.models??={}):output;
      if(!slots[slot]||slots[slot].at<=at)slots[slot]={pct,at,resets:reset,pm:true,stale:entry.stale===true};
    };
    monitorEntry(collect,id,entry);
    const value=primary[id]??={};
    value.cadence=entry.cadence;
    value.basis=entry.basis;
    if(id==="codex"){value.slot=entry.slot;value.verified=true;}
  }
}
await Promise.allSettled([enabled.includes("agy")&&agy(),monitor(),enabled.includes("claude")&&claude()]);
// Local side-channel snapshots may fill a missing window, never replace
// Provider Monitor's selected account or its chosen reporting window.
const result=mergeProviderReadings(providers,primary);
if(enabled.includes("agy")){
  const current=await readAgy(agyEntry,enabled.includes("--refresh-agy"));
  if(current)result.agy=current;
}
console.log(JSON.stringify(result));
