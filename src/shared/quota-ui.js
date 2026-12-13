import * as kit from "gpui-kit";
import {h_flex} from "gpui-base";
import {PM_PROVIDERS} from "./quota-policy.js";

export function pmMark(id,size=18){
  const [,,file,tint]=PM_PROVIDERS.find(p=>p[0]===id)??PM_PROVIDERS[0];
  const path="mods/ultra-chrome/pm-"+file+".svg";
  return (tint?kit.svg(path).text_color(tint):kit.image(path)).size(size).flex_none();
}
const arcCache=new Map();
function pmArc(size,fraction,inset=2.5,stroke=3.5){
  const key=[size,Math.round(fraction*1000),inset,stroke].join(":");
  if(arcCache.has(key))return arcCache.get(key);
  const mid=size/2, radius=mid-inset;
  const path=kit.PathBuilder.stroke(stroke);
  const steps=Math.max(2,Math.ceil(48*fraction));
  for(let i=0;i<=steps;i++){
    const angle=2*Math.PI*fraction*i/steps-Math.PI/2;
    const x=mid+radius*Math.cos(angle),y=mid+radius*Math.sin(angle);
    if(i===0)path.move_to(x,y);else path.line_to(x,y);
  }
  const built=path.build();
  if(arcCache.size>=256)arcCache.clear();
  arcCache.set(key,built);
  return built;
}
export function pmRing(id,reading,value,size=38,innerValue=null,selectedBadge,rayTheme){
  const track=rayTheme?.border??"#414348";
  const ink=(v,inner=false)=>{
    if(!v)return track;
    if(!rayTheme)return inner&&v.color==="#00ff88"?"#72c3ff":v.color;
    const used=v.used?v.pct:100-v.pct;
    return used>=70?rayTheme.blocked:used>=50?rayTheme.working:inner?rayTheme.accent:rayTheme.done;
  };
  const ring=h_flex().size(size).flex_none().relative().items_center().justify_center()
    .rounded_full().bg(rayTheme?.canvas??"#25262a");
  const hasPath=typeof globalThis.window?.paint_path==="function";
  if(hasPath){
    const arc=(fraction,color,inset=2.5,stroke=3.5)=>
      globalThis.window.paint_path(pmArc(size,fraction,inset,stroke),color).absolute().left(0).top(0).size_full();
    const outerStroke=id==="claude"&&size<=24?2:rayTheme?2.5:3.5;
    ring.child(arc(1,track,2.5,outerStroke));
    if(value?.pct>0)ring.child(arc(value.pct/100,ink(value),2.5,outerStroke).when(value.stale,e=>e.opacity(.62)));
    if(id==="claude"){
      const inset=size<=24?4.75:size<=28?5.5:6,stroke=rayTheme?1.75:2.5;
      ring.child(arc(1,track,inset,stroke));
      if(innerValue?.pct>0)ring.child(arc(innerValue.pct/100,ink(innerValue,true),inset,stroke)
        .when(innerValue.stale,e=>e.opacity(.62)));
    }
  }else{
    ring.border_2().border_color(ink(value));
    if(id==="claude"){
      const innerSize=Math.round(size*.6),offset=Math.round((size-innerSize)/2);
      ring.child(h_flex().absolute().left(offset).top(offset).size(innerSize).rounded_full()
        .border_2().border_color(rayTheme?ink(innerValue,true):innerValue?.color??track));
    }
  }
  ring.child(pmMark(id,Math.round(size*.5)));
  // Ray puts the period next to the percentage, clear of both arcs.
  if(rayTheme)return ring;
  const badge=(label,color)=>h_flex().absolute().h(13).min_w(14).px(3).items_center().justify_center()
    .rounded(7).bg("#141414").border_1().border_color(color+"a8").text_color(color)
    .text_size(9).font_bold().child(label);
  const shownBadge=value?.badge??selectedBadge;
  if(shownBadge)ring.child(badge(shownBadge,({"5h":"#ffc389",W:"#8ec4ff",M:"#d3b3ff"})[shownBadge]).top(-1).left(-2));
  if(id==="codex"&&reading?.verified&&reading.slot)
    ring.child(badge(String(reading.slot),"#8ec4ff").bottom(-1).right(-2));
  return ring;
}
