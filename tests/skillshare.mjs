import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const code = name => readFileSync(new URL("../src/mods/skillshare/" + name + ".js", import.meta.url), "utf8");
const evaluate = source => import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const {catalog,filterRows} = await evaluate(code("overview"));
const native = { items: [
  { kind:"agents", agent:"Claude", name:"review", sources:[".claude/agents/review.md"] },
  { kind:"mcp", agent:"Codex", name:"docs", sources:[".codex/config.toml"] },
], failures:[] };
const skills = ["shared/both", "codex/writer", "claude/analyst"].map(rel=>({rel,kind:"skills",scope:"global",label:rel.split("/")[1]}));
skills.push({...skills[0],disabled:true},{...skills[1],scope:"project"});
const raw = {list:skills,plugins:{hosts:[
  {target:"codex",status:"ready",installed:[{id:"abc"},{id:"abc"},{id:"missing",installed:false}]},
  {target:"claude",status:"ready",installed:[{id:"abc",enabledKnown:true,enabled:false,installed:false}]}
]}};
const c = catalog(native,raw,skills,"Codex");
assert.equal(c.byKind.mcp.length,1);
assert.equal(c.byKind.agents.length,0);
assert.equal(c.byKind.plugins.length,1);
assert.deepEqual(c.byKind.skills.map(s=>s.name),["both","writer"]);
assert.equal(filterRows(c.byKind.mcp,"CONFIG.TOML")[0].name,"docs");
const all = catalog(native,raw,skills,"");
assert.equal(all.byKind.plugins.length,2);
assert.equal(all.byKind.skills.length,3);
assert.equal(all.unavailable.size,0);
assert.equal(catalog(native,raw,skills,"Claude").byKind.plugins[0].status,"OFF");
assert.ok(catalog(null,null,[],"").pending.has("plugins"));
assert.ok(catalog({error:"offline"},{errors:{plugins:"offline"}},[],"").unavailable.has("mcp"));
assert.ok(catalog(native,{plugins:{hosts:[]}},[],"").unavailable.has("plugins"));
const broken={...native,failures:[".claude/settings.local.json"]};
const unaffected=catalog(broken,raw,skills,"Codex");
assert.equal(unaffected.unavailable.size,0);
assert.deepEqual(unaffected.warnings("mcp"),[]);
assert.equal(unaffected.byKind.mcp.length,1);
const partial=catalog(broken,raw,skills,"");
assert.deepEqual([...partial.unavailable].sort(),["hooks","mcp"]);
assert.deepEqual(partial.warnings("agents"),[]);
assert.match(partial.warnings("hooks")[0],/settings.local.json/);
assert.equal(partial.count("mcp"),"1 !");
assert.equal(partial.count("hooks"),"!");
assert.equal(partial.count("extras"),"0");
assert.equal(catalog(null,null,[],"").count("mcp"),"…");
const both=catalog({...native,failures:[".codex/config.toml",".claude.json"]},raw,skills,"Claude");
assert.ok(!both.unavailable.has("agents"));
assert.ok(!both.warnings("mcp").join("").includes("config.toml"));
const hooksOnly=catalog({...native,failures:[".codex/hooks.json"]},raw,skills,"Codex");
assert.deepEqual([...hooksOnly.unavailable],["hooks"]);
assert.equal(hooksOnly.count("mcp"),"1");
assert.equal(catalog({...native,failures:["unrecognized"]},raw,skills,"").unavailable.size,4);

// Isolate the upstream helpers from the read-only Machines adapter.
const stubs = "const NOT_RUN=-1,parseJSON=s=>{try{return JSON.parse(s)}catch{return null}},driftFrom=()=>new Map(),targetDrift=()=>[];";
const {loadMachine} = await evaluate(code("loader").replace(/^import .+from "\.\/model\.js";/m,stubs));
const machine = async doctor => loadMachine({
    job:()=>assert.fail("doctor cannot use the detached job on SV"),
    run: async ([name],{on})=>{assert.equal(on,"sv");return name==="doctor"?doctor:{code:0,stdout:"{}"};}
},"sv");
assert.equal((await machine({code:1,stdout:'{"summary":{"errors":7,"warnings":2}}'})).doctor.errors,7);
assert.equal((await machine({code:1,stdout:''})).doctor,null);
assert.equal((await machine({code:0,stdout:'{"summary":{"errors":0,"warnings":0}}'})).doctor.errors,0);
