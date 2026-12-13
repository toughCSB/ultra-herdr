// Ultra usage strip. The stock dashboard imports these two public helpers.
// Based on Herdr Power Tools 2905ddac (see docs/licenses/power-tools-NOTICE.txt).
import {rayEnabled} from "./ultra-nova.js";
import {pmRing,pmMark} from "./quota-ui.js";
import {PM_KEY,PM_PROVIDERS,pmValue,refreshMeters} from "./quota-policy.js";
import {div,image,svg} from "gpui-kit";
import {v_flex,h_flex} from "gpui-base";
import {appHome,exec,layout,openOverlay,checking,shared,setShared,theme,window as app} from "herdr";
import {AGENTS,agentOn} from "./usage-agents.js";
export const ICON={...Object.fromEntries(AGENTS.map(x=>[x.id,x.icon])),other:"mods/agent-usage/other.svg"};
const TINT=new Set(AGENTS.filter(a=>a.tint).map(a=>a.id));
export const agentIcon=(id,size)=>["codex","claude","agy","grok","opencode"].includes(id)?pmMark(id,size):
  (TINT.has(id)?svg(ICON[id]).text_color(theme().foreground):image(ICON[id]??ICON.other)).size(size).flex_none();
export function publishLimits(s){
  if((shared("agent-usage.limits")?.at??0)>=s.at)return;
  const w=s.weeks?.claude;
  const claude=w?.at?{at:w.at,pct:w.pct,resets:w.end,fiveHour:w.fiveHour,samples:w.samples}:null;
  setShared("agent-usage.limits",{at:s.at,claude,copilot:s.weeks?.copilot??null});
}
const states=[["working","진행"],["blocked","확인"],["done","완료"],["idle","대기"]];
function widthOf(node){
  if(node?.id==="sidebar")return node.size?.px;
  for(const child of node?.children??[]){
    const px=widthOf(child);if(px!=null)return px;
  }
}
export default class Glance {
  init(cx){
    this.busy=false;
    if(checking())return;
    this.refresh(cx);
    cx.timer.every(60000,ctx=>{if(app()?.visible!==false)this.refresh(ctx);});
  }
  refresh(cx){
    if(this.busy||checking())return;
    this.busy=true;
    cx.spawn(async ctx=>{
      try{
        await refreshMeters({shared,setShared,exec,appHome,enabled:id=>agentOn(shared,id)});
      }catch{}finally{this.busy=false;ctx.notify();}
    });
  }
  open(){
    openOverlay({mod:"agent-usage",kind:"dialog",width:1280,height:.93});
  }
  cell(t,entry,info,now,width,ray){
    const [id,name]=entry;
    const claude=id==="claude",enabled=agentOn(shared,id);
    const period=this.claudePeriod??"week";
    const value=enabled?pmValue(id,info,now,claude?period:undefined,claude):null;
    const inner=claude&&enabled?pmValue(id,info,now,period==="week"?"short":"week",true):null;
    const size=width>=283?32:width>=235?28:24;
    const label=name+(id==="codex"&&info?.verified?" · "+info.slot+"번":"");
    const describe=(v,expected)=>v?v.period+" "+v.text+(v.used?" 사용":" 남음")+
      (v.pm?" · Provider Monitor":" · 로컬 기록")+(v.stale?" · 최근 기록":""):
      (expected?expected+" ":"")+"확인된 한도 없음";
    const tip=label+" · "+(enabled?describe(value,claude?(period==="week"?"주간":"5시간"):undefined):"비활성화")+
      (claude?" · 안쪽: "+describe(inner,period==="week"?"5시간":"주간")+
        " · 클릭: 주간/5시간 전환 · 우클릭 또는 % 클릭: 상세":"");
    const detail=cx=>{
      cx?.stop_propagation?.();
      openOverlay({mod:"ultra-tools",kind:"dialog",width:476,height:545,props:{tool:"quota",provider:id}});
    };
    const badge=value?.badge??(claude?(period==="week"?"W":"5h"):null);
    const numberSize=ray&&width>=283?12:(width>=255?11:9);
    const percent=div().id(claude?"usage-detail-claude":"usage-percent-"+id)
      .text_size(numberSize).font_bold()
      .text_color(ray?(value?t.foreground:t.dim):(value?"#f7f8fc":"#939ba6"))
      .when(claude,e=>e.tooltip("Claude 상세 보기").on_click((_,cx)=>detail(cx)))
      .child(value?.text??"—");
    const showPeriod=ray&&enabled&&badge&&width>=255&&(width>=290||(value?.text?.length??0)<5);
    return v_flex().id("usage-quota-"+id).flex_1().min_w(0).h(49).gap(ray?1:2).items_center().justify_center()
      .rounded(8).cursor_pointer().hover(e=>e.bg(ray?t.hover:"#33363d")).tooltip(tip).accessibility_label(tip)
      .on_click((_,cx)=>{
        cx.stop_propagation();
        if(claude){this.claudePeriod=period==="week"?"short":"week";cx.notify?.();}
        else detail(cx);
      })
      .when(claude,e=>e.on_mouse_down("right",(_,cx)=>detail(cx)))
      .child(pmRing(id,info,value,size,inner,badge,ray?t:null))
      .child(showPeriod?h_flex().items_center().gap(3)
        .child(div().text_size(10).font_semibold().text_color(badge==="5h"?t.solid:badge==="M"?t.ansi5:t.accent).child(badge))
        .child(percent):percent);
  }
  rayStatus(t,width,counts,recent){
    const visible=states.slice(0,width>=256?4:width>=224?3:2);
    const summary=states.map(([key,name])=>name+" "+counts[key]).join(" · ");
    return h_flex().w_full().h(24).items_center().rounded(6).bg(t.surface)
      .child(h_flex().id("usage-open-all").flex_none().h(24).px(7).gap(4).items_center().rounded(6)
        .text_size(11).font_semibold().text_color(t.foreground).hover(e=>e.bg(t.hover)).cursor_pointer()
        .tooltip("전체 에이전트 사용량").accessibility_label("전체 에이전트 사용량").on_click(()=>this.open())
        .child(svg("mods/ultra-chrome/ui-chart-pie.svg").size(13).text_color(t.accent))
        .when(width>=280,e=>e.child("전체")))
      .child(div().w(1).h(12).bg(t.border))
      .when(recent,e=>e.child(h_flex().flex_1().min_w(0).items_center().tooltip(summary).accessibility_label(summary)
        .children(visible.map(([key,name])=>{
          const n=counts[key];
          return h_flex().flex_1().min_w(0).items_center().justify_center().gap(3).text_size(11)
            .text_color(n?t.muted:t.dim).child(name)
            .child(div().font_semibold().text_color(n?(key==="idle"?t.foreground:t[key]):t.dim).child(n>99?"99+":String(n)));
        }))))
      .when(!recent,e=>e.child(div().flex_1().px(8).text_size(11).text_color(t.muted).truncate().child("에이전트 사용량")))
      .child(h_flex().id("usage-refresh").size(24).flex_none().items_center().justify_center().rounded(6)
        .cursor_pointer().tooltip("한도 새로고침").accessibility_label("한도 새로고침").hover(e=>e.bg(t.hover))
        .on_click((_,cx)=>this.refresh(cx))
        .child(svg("mods/agent-usage/refresh.svg").size(13).text_color(t.muted).when(this.busy,e=>e.spin(900))));
  }
  render(){
    const t=theme(),root=layout(),width=widthOf(root)??305;
    const info=shared(PM_KEY)?.providers??{},now=Date.now();
    const all=()=>this.open();
    if(width<196)return h_flex().id("usage-open-all").size_full().items_center().justify_center()
      .cursor_pointer().tooltip("전체 에이전트 사용량").on_click(all)
      .child(svg("mods/ultra-chrome/ui-chart-pie.svg").size(20).text_color(t.solid));
    const data=shared("ultra.agentdeck.sidebar.v1");
    const counts={working:0,blocked:0,done:0,idle:0};
    const recent=Array.isArray(data?.rows)&&now-data.at<60000&&!shared("names.hidden");
    if(recent)for(const a of data.rows)if(Object.hasOwn(counts,a.status))counts[a.status]++;
    if(rayEnabled(root))return v_flex().id("usage-side").size_full().bg(t.chrome).px(8).gap(4)
      .child(h_flex().w_full().h(50).items_center()
        .children(PM_PROVIDERS.map(p=>this.cell(t,p,info[p[0]],now,width,true))))
      .child(this.rayStatus(t,width,counts,recent));
    return v_flex().id("usage-side").size_full().px(7).gap(2).items_center()
      .child(h_flex().w_full().h(53).px(4).rounded(10).border_1().border_color(t.border).bg("#1c1d21")
        .items_center().children(PM_PROVIDERS.map(p=>this.cell(t,p,info[p[0]],now,width))))
      .child(h_flex().w_full().h(22).gap(width<288?4:8).items_center()
        .child(h_flex().id("usage-open-all").rounded(5).px(6).h(21).gap(4).items_center().bg(t.raised).text_color(t.foreground)
          .hover(e=>e.bg(t.hover)).cursor_pointer().text_size(11).font_semibold().tooltip("전체 에이전트 사용량")
          .on_click(all).child(svg("mods/ultra-chrome/ui-chart-pie.svg").size(12)).child("전체"))
        .when(recent,e=>e.children(states
          .filter(([id])=>width>=283||id!=="idle"&&(id!=="done"||width>=244)).map(([id,text])=>
            h_flex().gap(2).items_center().text_size(10.5).text_color(t.muted)
              .child(text).child(div().font_semibold().text_color(counts[id]?t[id]:t.dim).child(String(counts[id]))))))
        .when(!recent,e=>e.child(div().text_size(11).text_color(t.muted).child("에이전트 사용량")))
        .child(div().flex_1())
        .child(h_flex().id("usage-refresh").size(20).items_center().justify_center().rounded(6)
          .cursor_pointer().tooltip("한도 새로고침").hover(e=>e.bg(t.hover))
          .on_click((_,cx)=>this.refresh(cx))
          .child(svg("mods/agent-usage/refresh.svg").size(12).text_color(t.muted).when(this.busy,e=>e.spin(900)))));
  }
}
