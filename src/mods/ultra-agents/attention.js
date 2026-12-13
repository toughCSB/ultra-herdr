import {ATTENTION_KEY,SEEN_LABEL,retireRecords} from "./attention-state.js";
import {workView} from "./work-roster.js";
import * as app from "herdr";

// Per-agent-list owner. Rendering gets an immediate observation and the timer
// continues to observe when GPUI stops drawing a covered or minimized window.
export class AttentionService {
  constructor(write=(address,value)=>app.hc(["label",address,SEEN_LABEL+"="+JSON.stringify(value)])){
    this.write=write;
    this.active=new Set();
    this.pending=new Map();
    this.lastRead=0;
    this.nextCleanup=0;
  }
  start(cx){
    if(app.checking?.())return;
    cx.timer.every(3000,ctx=>{
      if(Date.now()-this.lastRead<2500)return;
      this.read(ctx,{spaces:app.spaces(),agents:app.agents(),terminals:app.terminals(),panes:app.panes(),
        focus:app.focused(),archive:app.shared("ultra.archive.v1")});
    });
  }
  read(cx,snapshot){
    this.lastRead=Date.now();
    // A hidden window's last selected pane is not evidence of a read.
    if(app.window()?.visible===false)snapshot={...snapshot,focus:null,
      agents:snapshot.agents.map(a=>a.focused?{...a,focused:false}:a)};
    const previous=app.shared(ATTENTION_KEY);
    const view=workView({...snapshot,attention:previous},true);
    if(app.checking?.())return view;
    const {state,acknowledgements}=view.observation;
    let next=state;
    if(this.lastRead>=this.nextCleanup){
      next=retireRecords(state,snapshot.terminals,snapshot.archive,this.lastRead);
      this.nextCleanup=this.lastRead+300000;
    }
    if(previous!==next)app.setShared(ATTENTION_KEY,next);
    this.flush(cx,acknowledgements,snapshot.terminals);
    return view;
  }
  flush(cx,acknowledgements,terminals){
    for(const {address,value} of acknowledgements)this.pending.set(address,value);
    for(const [address,ack] of this.pending){
      const live=terminals.find(t=>t.address===address);
      if(!live)continue;
      if(live.created_ms!==ack.created||live.state!=="live"){this.pending.delete(address);continue;}
      if(this.active.has(address))continue;
      this.active.add(address);
      cx.spawn(async()=>{
        try{
          // Coalesce faster focus changes. A late reply cannot consume a newer result.
          while(this.pending.has(address)){
            const value=this.pending.get(address);
            if((await this.write(address,value)).code!==0)break;
            if(this.pending.get(address)===value)this.pending.delete(address);
          }
        }catch{} // A disconnected host retries on the next observation.
        finally{this.active.delete(address);}
      });
    }
  }
}
