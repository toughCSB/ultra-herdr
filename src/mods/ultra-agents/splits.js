import * as app from "herdr";
import {MAP_KEY} from "./nova.js";

// One read for every split tab on a machine, never a separate process per row.
// No paths, titles or terminal output are published.
export class Maps {
  watch(cx){
    if(app.checking?.())return;
    // macOS also considers a fully covered window invisible. Restrict
    // polling, but still resolve a changed layout on its first render.
    cx.timer.every(6000,ctx=>{if(app.window()?.visible)this.read(ctx);});
  }
  update(panes,projects,cx){
    const byTab=new Map(), groups=new Map();
    for(const p of panes){
      if(!byTab.has(p.tab))byTab.set(p.tab,[]);
      byTab.get(p.tab).push(p.terminal||p.pane);
    }
    const members={};
    for(const space of projects)for(const tab of space.tabs??[]){
      const ids=byTab.get(tab.id);
      if(!ids||ids.length<2)continue;
      members[tab.id]=ids;
      const on=space.machine||null;
      if(!groups.has(on))groups.set(on,{on,tabs:[]});
      groups.get(on).tabs.push(tab.id.split("/").pop());
    }
    const key=JSON.stringify(members);
    if(key===this.key)return;
    this.key=key;
    this.targets=[...groups.values()];
    this.members=members;
    if(!this.targets.length){
      if(this.signature)this.publish({});
      return;
    }
    this.read(cx);
  }
  publish(views){
    const next=JSON.stringify(views);
    if(this.signature===next)return;
    this.signature=next;
    app.setShared(MAP_KEY,views);
  }
  read(cx){
    if(this.busy||app.checking?.()||!this.targets?.length||!app.appHome)return;
    this.busy=true;
    cx.spawn(async ctx=>{
      let key;
      try{
        do{
          key=this.key;
          const query=JSON.stringify({splitViews:this.targets});
          const r=await app.exec("node",[app.appHome()+"/mods/ultra-archive/sync.mjs",query],{timeout:9000});
          if(key!==this.key)continue;
          if(r.code!==0)return;
          const valid={};
          for(const [tab,cells] of Object.entries(JSON.parse(r.stdout))){
            const ids=this.members[tab];
            if(ids && cells.length===ids.length && ids.every(id=>cells.some(c=>c[0]===id)))valid[tab]=cells;
          }
          this.publish(valid);
        }while(key!==this.key&&this.targets.length);
      }catch{ /* A failed Core read will be retried on the next visible tick. */ }
      finally{
        this.busy=false;
        if(key!==this.key)ctx.notify();
      }
    });
  }
}
