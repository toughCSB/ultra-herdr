// Shared quota policy for app views and the app-wide meter publisher.
export const PM_KEY="ultra.pm.meters.v1";
export const PM_LOCK="ultra.pm.meters.refresh.v1";
export const PM_PROVIDERS=[
  ["agy","AGY","antigravity-color",null],
  ["codex","Codex","codex","#10a37f"],
  ["claude","Claude","claude-color",null],
  ["grok","Grok","grok","#8b5cf6"],
  ["opencode","OpenCode Go","opencode","#ffffff"]
];
const HOUR=3600000;
const finite=n=>typeof n==="number"&&Number.isFinite(n);
export function quotaReading(value,now=Date.now()){
  if(value?.unset===true&&finite(value.at)&&value.at<=now&&now-value.at<6*HOUR&&
      finite(value.pct)&&value.pct>=0&&value.pct<=100)
    return {state:"현재",used:value.pct,remaining:100-value.pct,at:value.at,unset:true};
  if(value?.idle===true&&value.pct===0&&finite(value.at)&&value.at<=now&&now-value.at<6*HOUR)
    return {state:"현재",used:0,remaining:100,idle:true,at:value.at};
  if(!value||!finite(value.pct)||value.pct<0||value.pct>100||!finite(value.resets)||!finite(value.at))return {state:"없음"};
  if(value.resets<=now)return {state:"초기화 시각 지남"};
  if(value.at>now||now-value.at>=6*HOUR)return {state:"오래된 기록"};
  return {state:"현재",used:value.pct,remaining:100-value.pct,resets:value.resets,at:value.at};
}
const withAt=(x,at)=>x&&{pct:x.pct,resets:x.resets,at:x.at??at};
function best(now,...candidates){
  const xs=candidates.filter(Boolean);
  return xs.filter(x=>quotaReading(x,now).state==="현재")
    .sort((a,b)=>Number(!!b.pm)-Number(!!a.pm)||b.at-a.at)[0]??xs.sort((a,b)=>(b.at??0)-(a.at??0))[0]??null;
}
export function quotaGroups(provider,cache,snapshot,now=Date.now(),latest=null){
  const weeks=snapshot?.weeks??{},fresh=latest?.providers?.[provider];
  let items=[];
  if(provider==="claude"){
    const old=cache?.claude,snap=weeks.claude?.none?null:weeks.claude;
    items=[["5시간",best(now,fresh?.short,withAt(old?.fiveHour,old?.at),withAt(snap?.fiveHour,snap?.at))],
      ["주간",best(now,fresh?.week,old&&{pct:old.pct,resets:old.resets,at:old.at},
        snap&&{pct:snap.pct,resets:snap.resets??snap.end,at:snap.at})]];
  }else if(provider==="codex"){
    if(!fresh?.verified)return [];
    items=[["5시간",fresh.short],["주간",fresh.week],["월간",fresh.month]].filter(([,r])=>r?.pm);
  }else if(provider==="grok")items=[["주간",fresh?.week]];
  else if(provider==="agy"){
    if(fresh?.groups?.length)return fresh.groups.flatMap(g=>g.items.map(w=>({
      name:g.name,slot:w.slot,label:w.label,detail:g.detail,model:true,pm:w.pm,stale:fresh.stale||w.stale,
      ...(Number.isSafeInteger(w.count)&&w.count>=0&&now>=w.at&&now-w.at<6*HOUR&&(!w.resets||w.resets>now)
        ?{state:"현재",count:w.count,at:w.at,resets:w.resets}:quotaReading(w,now))
    })));
    const x=weeks.agy?.none?null:weeks.agy??weeks.antigravity;
    items=[["5시간",fresh?.short],["주간",best(now,fresh?.week,x&&{pct:x.pct,resets:x.end,at:x.at})]];
  }else if(provider==="opencode")items=[["5시간",fresh?.short],["주간",fresh?.week],["월간",fresh?.month]];
  const models=provider==="codex"?{}:{...snapshot?.modelLimits?.[provider],...fresh?.models};
  for(const [name,x] of Object.entries(models))if(name.length<80&&x&&typeof x==="object")items.push([name,x,true]);
  return items.map(([name,raw,model])=>({name,model:!!model,pm:!!raw?.pm,stale:!!raw?.stale,...quotaReading(raw,now)}));
}
export function pmValue(id,reading,now=Date.now(),preferred,exact=false){
  if(!reading||id==="codex"&&reading.verified!==true)return null;
  const selected=({weekly:"week","5h":"short",monthly:"month"})[reading.cadence];
  let order=[selected,"week","short","month"];
  if(id==="claude")order=exact?[preferred??"week"]:[preferred??"week",preferred==="short"?"week":"short","month"];
  if(id==="agy"&&exact&&preferred)order=[preferred];
  for(const slot of order){
    if(!slot)continue;
    const period=slot==="week"?"주간":slot==="short"?"5시간":"월간";
    const lane=id==="agy"&&!reading.groups&&reading.family==="3p"?reading.models?.["Claude · GPT "+period]:reading[slot];
    if(quotaReading(lane,now).state!=="현재")continue;
    const used=reading.basis==="used",pct=used?lane.pct:100-lane.pct;
    const value=pct>0&&pct<1?(pct<.05?"<0.1":pct.toFixed(1)):String(Math.round(pct));
    return {pct,used,period,badge:{short:"5h",week:"W",month:"M"}[slot],text:value+"%",at:lane.at,
      color:lane.pct>=70?"#ff3f00":lane.pct>=50?"#f2ff00":"#00ff88",
      group:lane.group,stale:!!reading.stale||!!lane.stale||now-lane.at>300000,pm:!!lane.pm};
  }
  return null;
}
export function usageSummary(providers,enabled,now=Date.now()){
  const items=[["Codex",providers?.codex?.verified?providers.codex.week:null],
    ["Claude",providers?.claude?.week]];
  const item=items.find(([name,w])=>enabled(name.toLowerCase())&&quotaReading(w,now).state==="현재"&&finite(w.resets)&&w.resets>now&&now-w.at<HOUR);
  if(!item)return "";
  const [name,w]=item,d=new Date(w.resets),pad=n=>String(n).padStart(2,"0");
  return name+" 주간 "+Math.round(w.pct)+"% · "+(d.getMonth()+1)+"/"+d.getDate()+" "+pad(d.getHours())+":"+pad(d.getMinutes())+" 초기화";
}
export function monitorReadings(cache,snapshot,now=Date.now(),local=false){
  const values={},names={codex:"Codex",claude:"Claude",antigravity:"AGY",agy:"AGY",grok:"Grok"};
  for(const [key,name] of Object.entries(names)){
    const x=snapshot?.[key];
    if(key==="codex"&&!x?.verified)continue;
    if(quotaReading(x,now).state==="현재"&&finite(x.resets)&&x.resets>now&&now-x.at<HOUR)
      values[name]={...x,source:"기기 사용량 기록"};
  }
  if(local&&cache&&cache.at<=now&&now-cache.at<HOUR)for(const [key,x] of [
    ["Codex",cache.codex?.verified?cache.codex.week:null],["Claude",cache.claude?.week]]){
    const at=x?.at??cache.at,v=x&&{...x,at};
    if(quotaReading(v,now).state==="현재"&&finite(v.resets)&&v.resets>now&&now-at<HOUR&&(!values[key]||values[key].at<at))
      values[key]={...v,source:"Provider Monitor"};
  }
  return values;
}
// The shared key is a synchronous lease: one app writer may execute the reader.
// A delayed owner cannot publish after its lease expires and another owner takes it.
export async function refreshMeters({shared,setShared,exec,appHome,enabled,forceAgy=false,now=Date.now}){
  const started=now(),prior=shared(PM_LOCK);
  if(prior?.until>started&&prior.until<=started+12000)return shared(PM_KEY)?.providers??{};
  const token=started+":"+Math.random();
  setShared(PM_LOCK,{token,until:started+12000});
  if(shared(PM_LOCK)?.token!==token)return shared(PM_KEY)?.providers??{};
  const owns=()=>shared(PM_LOCK)?.token===token;
  try{
    const ids=PM_PROVIDERS.map(([id])=>id).filter(enabled);
    if(forceAgy&&ids.includes("agy"))ids.push("--refresh-agy");
    const r=await exec("node",[appHome()+"/mods/ultra-tools/quota-reader.mjs",...ids],{timeout:10700});
    if(r.code!==0)throw Error("한도 조회 실패");
    const providers=JSON.parse(r.stdout);
    if(!providers||typeof providers!=="object"||Array.isArray(providers))throw Error("한도 응답 형식 오류");
    if(!providers.codex?.verified)delete providers.codex;
    const previous=shared(PM_KEY)?.providers?.agy;
    if(ids.includes("agy")&&previous?.groups&&now()-previous.at<6*HOUR&&
        (!providers.agy?.groups||providers.agy.at<previous.at))
      providers.agy={...previous,stale:true};
    if(owns()&&JSON.stringify(shared(PM_KEY)?.providers)!==JSON.stringify(providers))
      setShared(PM_KEY,{at:now(),providers});
    return owns()?providers:shared(PM_KEY)?.providers??{};
  }catch(error){
    if(owns()){
      const current=shared(PM_KEY)?.providers??{};
      if(current.codex)setShared(PM_KEY,{at:now(),providers:Object.fromEntries(Object.entries(current).filter(([id])=>id!=="codex"))});
    }
    throw error;
  }finally{if(owns())setShared(PM_LOCK,null);}
}
