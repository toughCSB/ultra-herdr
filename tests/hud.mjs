import assert from "node:assert/strict";
const {readFooter,codexHud}=await import(process.env.MOD_HOME+"/hud.js");
const lines=[
  "╭─ ▸ work │ ID 12345678-0000-0000-0000-000000000000 │ 228 skills",
  "├─ ▐ ✦ GPT-6.3-Astra (xhigh) ▌ │ PERM Full Access │ ◐ Thinking │ CTX ███░ 48% (50K/100K)",
  "╰─ WEEK⁷ᵈ ███░ 18% used │ ↓IN 659M ⊂CACHE 645M (98%)",
  "  ← for agents · ? for shortcuts"
];
const rows=ls=>ls.map(s=>({cells:[...s].map(text=>({text}))}));
const expected={model:"GPT-6.3-Astra",effort:"xhigh",context_percent:48};
assert.deepEqual(codexHud(rows(lines)),expected);
assert.deepEqual(codexHud(rows([lines[0],lines[1].slice(0,52),lines[1].slice(52),lines[2]])),expected);
assert.equal(codexHud(rows([lines[1],"WEEK","a draft"])),null);
assert.equal(codexHud(rows([...lines,"actual session message"])),null);
assert.equal(codexHud(rows(lines.map(s=>s.replace("48%","108%")))),null);
const calls=[];
assert.deepEqual(readFooter((id,start,count)=>{
  calls.push([id,start,count]);return {total:999,rows:rows(lines)};
},"mac/t1"),expected);
assert.deepEqual(calls,[["mac/t1",0,1],["mac/t1",989,10]]);
assert.equal(readFooter(()=>null,"t1"),null);
assert.equal(readFooter(()=>{throw new Error("gone")},"sv/t1"),null);
console.log("HUD: scoped tail, wrapping, absent and detached terminals OK");
