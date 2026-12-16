// Normalize the same quota groups as Provider Monitor. A model listed inside
// a group shares its limits. Only a separate bucket can be a dedicated quota.
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {access,mkdtemp,rm} from "node:fs/promises";
import {constants} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {join,delimiter,isAbsolute} from "node:path";

const clean=(x,max=80)=>typeof x==="string"?x.replace(/[\x00-\x1f]/g," ").trim().slice(0,max):"";
const num=n=>Number.isFinite(n)&&n>=0&&n<=1;
export function versionOK(text,min=22){
  const m=String(text).trim().match(/(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(?:[+-]\S+)?$/);
  return !!m && (+m[1]>1 || +m[1]===1 && (+m[2]>5 || +m[2]===5 && +m[3]>=min));
}
function family(id,title){
  const words=(id+" "+(/\bmodels\b/i.test(title)?"":title)).toLowerCase().split(/[^a-z0-9]+/);
  for(const key of ["carbon","opus","argon"])if(words.includes(key))return key;
  if(/^(3p|claude|gpt)|third.party|claude|gpt/i.test(id+" "+title))return "3p";
  if(/gemini/i.test(id+" "+title))return "gemini";
  return "other";
}
function cadence(w){
  const key=[w.window,w.id,w.label].join(" ");
  if(+w.duration===604800 || /week|주간/i.test(key))return "week";
  if(+w.duration===18000 || /5[- ]?h|five.hour|5시간/i.test(key))return "short";
  return "other";
}
export function cliWindows(report,version){
  const groups=report?.command?.data?.groups;
  if(!versionOK(version)||report?.status!=="SUCCESS"||report.command.name!=="usage"||!Array.isArray(groups))return [];
  const rows=[];
  for(const g of groups){
    if(g?.disabled||!Array.isArray(g?.buckets))continue;
    const group=clean(g.display_name||g.name);
    const detail=clean(g.description,520).match(/^Models within this group:\s*(.+)$/i)?.[1];
    for(const b of g.buckets){
      if(!b||b.disabled)continue;
      const id=clean(b.id||b.bucket_id||b.model_id||b.name);
      const label=clean(b.display_name||b.name);
      const w={id,group,detail,label,window:clean(b.window),resets_at:Date.parse(b.reset_time)};
      const fraction=b.remaining_fraction??b.remaining?.remaining_fraction??
        (b.remaining?.case==="remainingFraction"?b.remaining.value:null);
      if(num(fraction))w.used=1-fraction;
      else if(versionOK(version,28)&&Number.isSafeInteger(b.remaining_amount)&&b.remaining_amount>=0)
        w.count=b.remaining_amount;
      else if(Number.isFinite(b.limit)&&b.limit>0&&Number.isFinite(b.used)&&num(b.used/b.limit))w.used=b.used/b.limit;
      else continue;
      rows.push(w);
    }
  }
  return rows;
}

export function agyReading(rows,at,settings={},source="pm",now=Date.now()){
  if(!Array.isArray(rows)||!Number.isFinite(at)||at>now||now-at>=21600000)return null;
  const groups=[],preferred=settings.family||"gemini";
  for(const w of rows){
    if(!w||w.disabled||w.derived||(!num(w.used)&&!(Number.isSafeInteger(w.count)&&w.count>=0)))continue;
    const id=clean(w.id),name=clean(w.group)||id||"AGY",slot=cadence(w);
    const key=family(id,name),detail=clean(w.detail,480);
    const reset=w.resets_at;
    if(Number.isFinite(reset)&&reset>0&&reset<=now)continue;
    let g=groups.find(x=>x.name===name&&x.key===key);
    if(!g){g={name,key,detail,items:[]};groups.push(g);}
    const item={slot,label:clean(w.label)||id,at,pm:source==="pm",stale:source==="pm"&&!!settings.stale};
    if(num(w.used))item.pct=w.used*100;
    else item.count=w.count;
    if(Number.isFinite(reset)&&reset>0)item.resets=reset;
    else item.unset=true;
    g.items.push(item);
  }
  if(!groups.length)return null;
  const rank=["gemini","3p","carbon","opus","argon","other"];
  groups.sort((a,b)=>rank.indexOf(a.key)-rank.indexOf(b.key));
  const slots=["short","week","other"];
  for(const g of groups)g.items.sort((a,b)=>slots.indexOf(a.slot)-slots.indexOf(b.slot));
  const reading={groups,source,family:preferred,at,basis:settings.basis,cadence:settings.cadence};
  for(const slot of ["short","week"]){
    const choices=groups.flatMap(g=>g.items.filter(w=>w.slot===slot&&Number.isFinite(w.pct))
      .map(w=>({...w,group:g.name,key:g.key}))).sort((a,b)=>b.pct-a.pct);
    const pick=preferred==="tightest"?choices[0]:choices.find(w=>w.key===preferred);
    if(pick)reading[slot]=pick;
  }
  if(reading.cadence==="automatic"){
    const options=[reading.week,reading.short].filter(Boolean).sort((a,b)=>b.pct-a.pct);
    const best=preferred==="tightest"?options[0]:options.find(w=>w.pct<100)??options[0];
    if(best)reading.cadence=best.slot==="week"?"weekly":"5h";
  }
  return reading;
}

async function officialUsage(){
  const win=process.platform==="win32";
  const dirs=win?[process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,"agy","bin")]:
    [join(homedir(),".local/bin"),"/opt/homebrew/bin","/usr/local/bin"];
  let exe;
  for(const dir of [...dirs,...(process.env.PATH??"").split(delimiter)]){
    if(!dir||!isAbsolute(dir))continue;
    const file=join(dir,win?"agy.exe":"agy");
    try{await access(file,constants.X_OK);exe=file;break;}catch{}
  }
  if(!exe)return [];
  const cwd=await mkdtemp(join(tmpdir(),"ultra-agy-"));
  try{
    const call=async(args,timeout)=>{
      const child=promisify(execFile)(exe,args,{cwd,timeout,windowsHide:true,maxBuffer:1048576,
        env:{...process.env,AGY_CLI_DISABLE_AUTO_UPDATE:"true"}});
      child.child?.stdin?.end();
      return (await child).stdout;
    };
    const version=await call(["--version"],1200);
    if(!versionOK(version))return [];
    return cliWindows(JSON.parse(await call(["usage","--json"],5100)),version);
  }finally{await rm(cwd,{recursive:true,force:true});}
}

export async function readAgy(pm={},force=false,query=officialUsage){
  const saved=agyReading(pm.windows,pm.fetched_at,pm);
  // Reuse a recent CLI report already polled by the desktop monitor.
  if(!force&&saved&&!pm.stale&&Date.now()-saved.at<300000&&saved.groups.some(g=>g.detail))return saved;
  try{
    const fresh=agyReading(await query(),Date.now(),pm,"cli");
    if(fresh)return fresh;
  }catch{} // Auth and CLI errors must not be sent to app state.
  return saved?{...saved,stale:true}:null;
}
