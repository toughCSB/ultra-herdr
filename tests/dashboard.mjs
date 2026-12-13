// Power Tools keeps pace.js and model-rules.js at install time. Exercise the
// reducers that feed the actual project, bar, session, machine, and year views.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const src = await readFile(new URL("../src/mods/agent-usage/reduce.js",import.meta.url),"utf8");
const mod=new vm.SourceTextModule(src);
await mod.link(async name=>{
  const api=name==="./pace.js"?{pace:()=>null,verdict:()=>null,burn:()=>null,evenAt:()=>0,
    bends:()=>[],usableMsBetween:()=>0,WEEK_MS:604800000,HOUR_MS:3600000,MONTH_MAX_DAYS:31}:
    {isOther:()=>false,priceFor:()=>null,priceOf:()=>0};
  return new vm.SyntheticModule(Object.keys(api),function(){for(const [k,v]of Object.entries(api))this.setExport(k,v);});
});
await mod.evaluate();
const {prepare,scopedDocs,dayString,rangeView,yearView,weekView,burning}=mod.namespace;
const now=Date.now(),d=dayString(now);
const ids=["claude","codex","agy","grok","opencode"];
const rows=ids.map((agent,i)=>({agent,d,h:0,project:"/Users/demo/work/"+agent,model:"model-"+agent,in:100*i,out:10,n:1}));
const doc={rows,top:rows.map(r=>({...r,last:now,tok:r.in+r.out})),sessions:rows,
  recent:rows.map(r=>({...r,n60:1,last:now,tok60:r.in+r.out}))};
const docs=[{machine:null,doc},{machine:"sv",doc}];
let sum=0;
for(const id of ids) {
  const data=prepare(scopedDocs(docs,id),now);
  const range=rangeView(data,"month",null,now,[]);
  assert.equal(range.T,2*(ids.indexOf(id)*100+10));
  assert.equal(range.sessions,2);
  assert.equal(range.machines.length,2);
  assert.equal(range.projects.length,2);
  assert.equal(range.bars.at(-1).v,range.T);
  assert.equal(burning(data.recent,3,ids)[id].rows.length,2);
  assert.ok(range.biggest.length && range.biggest.every(x=>x.agent===id));
  assert.equal(Object.values(yearView(data,now).vals).reduce((n,x)=>n+x[0],0),range.T);
  if(id!=="claude")assert.equal(range.cgroup.T,0);
  const slot=id==="opencode"?"month":"week";
  data[id]={at:now-1,[slot]:{pct:31,resets:now+86400000}};
  assert.equal(weekView(data,now,id).tok,range.T);
  sum+=range.T;
}
const all=rangeView(prepare(scopedDocs(docs,""),now),"quarter",null,now,[]);
assert.equal(all.T,sum);
assert.equal(all.extra.length,3);
assert.equal(all.cgroup.T,20);
console.log("Power Tools: 5 providers, two machines and independent filters OK");
