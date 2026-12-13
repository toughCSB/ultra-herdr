import {shared,terminals} from "herdr";
import {visibleSessions,queryHost} from "./timeline.js";

// Terminal addresses are scoped to their machine and lifetime. No permanent
// copy of message text is kept by Ultra.
export async function readHcThreads(){
  const agents={},items=[],failed=[];
  const candidates=visibleSessions({},"all").filter(s=>["codex","claude-code"].includes(s.query.app));
  const groups=new Map();
  for(const s of candidates){
    if(!groups.has(s.on))groups.set(s.on,[]);
    groups.get(s.on).push({...s,query:{...s.query,chat:true}});
  }
  const replies=new Map();
  await Promise.all([...groups.values()].map(async group=>{
    try{replies.set(group[0].on,await queryHost(group,1));}
    catch{failed.push(group[0].machine);}
  }));
  if(shared("names.hidden"))return {agents,items};
  const live=new Map(visibleSessions({},"all").map(s=>[s.address,s]));
  const byId=new Map(terminals().map(t=>[t.address,t]));
  const key=s=>s.core+"-"+s.query.id+"-"+s.query.created;
  const byKey=new Map();
  for(const s of candidates){
    const now=live.get(s.address);
    if(!now||key(now)!==key(s)||s.pane!==now.pane||s.query.app!==now.query.app)continue;
    byKey.set(s.address,s);
  }
  for(const s of byKey.values()){
    const id=key(s);
    let src=s,seen=new Set([id]);
    while(true){
      const parent=byKey.get(byId.get(src.address)?.parent);
      if(!parent||seen.has(key(parent)))break;
      src=parent;seen.add(key(src));
    }
    agents[id]={key:id,address:s.address,root:key(src),label:s.machine+" · "+s.project+" · "+(s.tab||s.agent)};
  }
  let missing=0;
  for(const s of byKey.values()){
    const data=replies.get(s.on)?.[s.query.id],id=key(s);
    if(!Array.isArray(data?.messages)){missing++;continue;}
    const children=new Map();
    for(const msg of data.messages){
      let peer;
      if(msg.child){
        peer=id+"-child-"+msg.child;
        if(!children.has(peer))children.set(peer,children.size+1);
        agents[peer]={root:agents[id].root,label:"Codex 하위 "+children.get(peer)};
      }else{
        const address=s.on&&!msg.sender.includes("/")?s.on+"/"+msg.sender:msg.sender;
        const sender=byKey.get(address);
        if(sender&&sender.query.created<=msg.at&&agents[key(sender)].root===agents[id].root)peer=key(sender);
        else {
          peer=id+"-from-"+address;
          agents[peer]={root:agents[id].root,label:address};
        }
      }
      items.push({kind:msg.out?"event":"message",what:msg.out?"작업 위임":"",id:id+"-"+msg.id,ts:msg.at,
        from:msg.out?id:peer,to:msg.out?peer:id,text:msg.text});
    }
  }
  return {agents,items,missing,failed};
}
