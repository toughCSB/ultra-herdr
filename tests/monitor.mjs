import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {dirname,join} from "node:path";

const dir=join(dirname(process.env.MOD_HOME),"ultra-tools");
const rows=[{address:"t1",state:"live"},{address:"sv/t2",state:"live"}];
const panes=[{terminal:"t1",pane:"p1",tab:"tb1"},{terminal:"sv/t2",pane:"sv/p2",tab:"sv/tb2"}];
const machine=[{name:null,layout:"ready"},{name:"sv",layout:"ready"}];
const get=address=>({address,state:"live",created_ms:25,pid:address==="t1"?111:222,
  foreground:{pid:address==="t1"?112:223}});
const requests=[];
const api={
  exec:async(command,args,opts)=>{
    requests.push([command,JSON.parse(args.at(-1)),opts.on]);
    const root=opts.on?223:112;
    return {code:0,stdout:JSON.stringify({groups:[{root,root_born:"created",processes:[
      {pid:root,parent:1,name:"agent",born:"created",cpu:2,rss:1024},
      {pid:root+1,parent:root,name:"test",born:"child",cpu:1,rss:2048}]}],
      system:{cpu:30,total:1000,used:400},usage:{codex:{pct:40,at:Date.now(),resets:Date.now()+100000}},at:Date.now()})};
  },
  hc:async args=>({code:0,stdout:JSON.stringify(get(args.at(-1)))}),
  machines:()=>machine,panes:()=>panes,spaces:()=>[{id:"sp1",name:"Local",tabs:[{id:"tb1"}]},
    {id:"sv/sp2",name:"Remote",tabs:[{id:"sv/tb2"}]}],
  terminals:()=>rows,shared:()=>null,theme:()=>({}),terminalRows:()=>null,
  run(){},window:()=>({visible:true})
};
const builder={move_to(){return this;},line_to(){return this;},build(){return {};}};
const modules={"gpui-kit":{div:()=>{},PathBuilder:{stroke:()=>builder}},
  "gpui-base":{v_flex:()=>{}},"herdr":api,
  "./release.js":{DEVICE:"Mac"},"./ui.js":Object.fromEntries(["button","device","input","label","line","list","note","row"].map(x=>
    [x,x==="device"?(on,local)=>on?on.toUpperCase():local:()=>({})]))};
const policy=new vm.SourceTextModule(await readFile(join(dir,"quota-policy.js"),"utf8"));
await policy.link(async()=>{});await policy.evaluate();
modules["./quota-policy.js"]=policy.namespace;
const mod=new vm.SourceTextModule(await readFile(join(dir,"monitor.js"),"utf8"));
await mod.link(async name=>new vm.SyntheticModule(Object.keys(modules[name]),function(){
  for(const [key,value] of Object.entries(modules[name]))this.setExport(key,value);
}));
await mod.evaluate();
const {Monitor,readings,rootsForMachine,ringPath}=mod.namespace;
assert.equal(rootsForMachine([get("t1"),get("t1"),get("sv/t2")],null).length,1);
assert.equal(rootsForMachine([get("t1"),get("sv/t2")],"sv")[0].pid,223);
const now=Date.now();
assert.equal(readings({at:now,codex:{verified:true,week:{pct:62,at:now,resets:now+1000}}},
  {codex:{pct:40,at:now-100,resets:now+1000},grok:{pct:18,at:now,resets:now+1000}},now,true).Codex.pct,62);
assert.equal(readings(null,{agy:{pct:33,at:now,resets:now+1000}},now,false).AGY.pct,33);
assert.equal(readings(null,{grok:{pct:20,at:now-3600001,resets:now+1000}},now,false).Grok,undefined);
assert.equal(readings({at:now,codex:{week:{pct:45,at:now,resets:now+100}}},{codex:{pct:45,at:now,resets:now+100}},now,true).Codex,undefined);
assert.ok(ringPath(45));
const host={on:null,closed:false,busy:false,field:{value(){return ""}},job(cx,task){this.pending=task();},dismiss(){}};
const monitor=new Monitor(host);
monitor.load({});await host.pending;
assert.equal(monitor.rows.length,2);
assert.equal(monitor.rows[0].project,"Local");
assert.equal(requests[0][0],"python3");
assert.deepEqual(requests[0][1].roots,[112]);
monitor.select("sv",{});await host.pending;
assert.equal(monitor.rows[0].project,"Remote");
assert.equal(requests[1][0],"python");
assert.deepEqual(requests[1][1].roots,[223]);
const child=monitor.rows[1];
monitor.confirm={...child,born:"different"};
await monitor.stop(child,{});
assert.equal(requests.length,2);
monitor.close();
assert.equal(monitor.data,null);
console.log("MONITOR: machine process association, cached usage, stale values and stop guard passed");
