// Read only the structured HUD at the foot of an attached screen. Do not
// persist the cells, terminal text, session id or prompts. No processes or RPCs.
export function codexHud(rows) {
  const lines=rows.map(r=>r.cells.map(c=>c.text).join("").trimEnd());
  for(let i=lines.length-1;i>=2;i--){
    if(!/^\s*╰─.*\bWEEK.*%.*(?:CACHE|used)/u.test(lines[i]))continue;
    const start=lines.slice(0,i).findLastIndex(s=>/^\s*╭─.*\bID\s+[\da-f]{8}-/i.test(s));
    if(start<0 || i-start>5 || lines.slice(i+1).some(x=>x.trim()&&!/for agents|for shortcuts|warnings?|^ *\? /.test(x)))return null;
    const row=lines.slice(start+1,i).join("").trim();
    if(!row.startsWith("├─") || !row.includes("PERM"))return null;
    const model=row.match(/\b((?:GPT-|o[1-9])[\w.-]+)(?:\s*\((minimal|low|medium|high|xhigh|max)\))?/i);
    const pct=row.match(/\bCTX\s+[^\d%│]{0,25}(\d{1,3})%/);
    if(!model || !pct || Number(pct[1])>100)return null;
    return {model:model[1],effort:model[2],context_percent:Number(pct[1])};
  }
  return null;
}

export function readFooter(read,terminal) {
  try {
    const count=read(terminal,0,1)?.total;
    if(!Number.isInteger(count) || count<3)return null;
    const tail=read(terminal,Math.max(0,count-10),10);
    return tail?.total===count ? codexHud(tail.rows) : null;
  } catch {return null;} // A tab may detach between the two reads.
}
