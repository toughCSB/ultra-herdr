// Adapter for the user's local Provider Monitor snapshots and status lines.
// Only send named usage windows to the UI, never credentials or account metadata.
const stamp = v=>typeof v==="number"?(v<1e11?v*1000:v):Date.parse(v);
const label = v=>typeof v==="string"?v.trim().replace(/[\x00-\x1f]/g,"").slice(0,48):"";
const percent = value=>Number.isFinite(value)&&value>=0&&value<=1 ? value*100 : null;
const period = key=>/weekly|week$/.test(key)?"week":/5h|hourly|five hour|5시간/.test(key)?"short":null;

export function mergeProviderReadings(local,primary){
  const result={...local};
  for(const [id,pm] of Object.entries(primary)){
    const fallback=id==="codex"?{}:local[id]??{};
    result[id]={...fallback,...pm,models:{...fallback.models,...pm.models}};
  }
  delete result.codex;
  if(primary.codex?.verified)result.codex={...primary.codex,models:{...primary.codex.models}};
  return result;
}

export function recordClaude(save,kind,pct,reset,at,name){
  if(["session","five_hour","short"].includes(kind))return save("claude","short",pct,reset,at);
  if(["weekly","weekly_all","seven_day"].includes(kind))return save("claude","week",pct,reset,at);
  const part=String(kind).match(/^(?:weekly|seven_day)_(opus|sonnet|haiku|fable)(?:_|$)/i);
  const model=part ? part[1][0].toUpperCase()+part[1].slice(1).toLowerCase()
    : /^weekly_scoped(?:$|[:_-])/.test(kind)?label(name)||"별도 모델":null;
  if(model)save("claude",model+" 주간",pct,reset,at,true);
}

export function recordAgy(save,kind,pct,reset,at,group,confirmedFull=false){
  const key=String(kind).toLowerCase(),slot=period(key);
  if(!slot)return;
  const family=label(group)||key;
  let model;
  if(/3p|third.party|claude|gpt/i.test(family))model="Claude · GPT";
  else if(/gemini/i.test(family)){
    const variant=key.match(/^gemini-([a-z0-9-]+)-(5h|weekly)$/);
    model=variant?"Gemini "+variant[1].replace(/-wtu$/,"").replaceAll("-"," "):"Gemini";
  }else return;
  const name=model+(slot==="week"?" 주간":" 5시간");
  // An explicit remaining_fraction of one and a zero timestamp means
  // the window has not started. Missing usage never implies a full budget.
  const idle=confirmedFull&&pct===0&&stamp(reset)===0;
  save("agy",name,pct,reset,at,true,idle);
  if(model==="Gemini")save("agy",slot,pct,reset,at);
}

export function statusLimits(save,src,at){
  for(const l of Array.isArray(src?.limits)?src.limits:[]){
    const m=l?.scope?.model;
    if(l?.kind)recordClaude(save,l.kind,l.percent,l.resets_at,at,m?.display_name??m?.displayName??m?.name);
  }
  for(const [kind,r] of Object.entries(src??{})){
    if(r&&typeof r==="object")recordClaude(save,kind,r.used_percentage??r.utilization,r.resets_at,at);
  }
}

// provider_snapshot.py has already converted Apple timestamps and fractions.
export function monitorEntry(save,provider,entry){
  const at=entry?.fetched_at;
  if(!at||!Array.isArray(entry?.windows))return;
  for(const w of entry.windows){
    if(!w?.id||w.derived||w.count!=null)continue;
    const pct=percent(w.used);
    const resets=w.resets_at;
    if(pct==null||!resets)continue;
    if(provider==="codex"&&entry.verified===true){
      const seconds=Number(w.duration);
      const tag=String(w.label||"").toLowerCase();
      const slot=seconds===604800||/week|주간|7.day/.test(tag)?"week":
        seconds===18000||/5.hour|5h|5시간|five hour/.test(tag)?"short":
        seconds>=2419200||/month|월간/.test(tag)?"month":null;
      if(slot)save(provider,slot,pct,resets,at);
    }else if(provider==="grok"&&w.id==="credits")save("grok","week",pct,resets,at);
    else if(provider==="opencode"){
      const slot=({rolling:"short",weekly:"week",monthly:"month"})[w.id];
      if(typeof slot==="string")save(provider,slot,pct,resets,at);
    }else if(provider==="claude")recordClaude(save,w.id,pct,resets,at,w.label);
    else if(provider==="agy")recordAgy(save,w.id,pct,resets,at,w.group);
  }
}
