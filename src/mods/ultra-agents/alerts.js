// Only this machine owns its alerts. Never replay a restored list or a newly
// connected terminal. The thread's input, output, names and paths stay private.
export function nextAlerts(previous,choice,agents,terminals){
  const active=new Map(terminals.map(t=>[t.address,t.created_ms]));
  const states={}, pending=[];
  if(choice?.enabled && /^[a-zA-Z0-9_-]{24,64}$/.test(choice.topic)){
    for(const a of agents){
      if(a.address.includes("/")||!active.get(a.address))continue;
      const id=a.address+"@"+active.get(a.address), old=previous?.states[id];
      states[id]=a.status;
      if(old && previous?.generation===choice.generation && old!==a.status &&
        (a.status==="blocked" || (choice.done && a.status==="done")))pending.push(a.status);
    }
  }
  return {generation:choice?.generation,states,pending};
}
export async function deliver(topic,pending,device,post){
  if(!pending.length)return;
  const n=pending.filter(x=>x==="blocked").length, d=pending.length-n;
  const message=[n&&("확인 필요 "+n+"건"),d&&("작업 완료 "+d+"건")].filter(Boolean).join(" · ");
  const res=await post("https://ntfy.sh",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({topic,title:"Ultra Herdr · "+device,message,priority:n?4:3})});
  if(!res.ok)throw Error("알림을 전송하지 못했습니다.");
}
