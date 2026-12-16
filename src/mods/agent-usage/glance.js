// Ultra usage strip. The stock dashboard imports these two public helpers.
// Based on Herdr Power Tools 2905ddac (see docs/licenses/power-tools-NOTICE.txt).
import {rayEnabled,sidebarColors} from "./ultra-nova.js";
import {pmRing,pmMark} from "./quota-ui.js";
import {PM_KEY,PM_PROVIDERS,pmValue,refreshMeters} from "./quota-policy.js";
import {div,image,svg} from "gpui-kit";
import {v_flex,h_flex} from "gpui-base";
import {appHome,exec,layout,openOverlay,checking,shared,setShared,theme,window as app,agents,terminals,focused,run} from "herdr";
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
  constructor(){
    // AGY follows Provider Monitor until the first click in this sidebar.
    this.periods={claude:"week"};
  }
  init(cx){
    this.busy=false;
    this.lastRead=0;
    if(checking())return;
    this.refresh(cx);
    cx.timer.every(60000,ctx=>{if(app()?.visible!==false&&Date.now()-this.lastRead>=55000)this.refresh(ctx);});
  }
  refresh(cx,forceAgy=false){
    if(this.busy||checking())return;
    this.busy=true;
    this.lastRead=Date.now();
    cx.spawn(async ctx=>{
      try{
        await refreshMeters({shared,setShared,exec,appHome,forceAgy,enabled:id=>agentOn(shared,id)});
      }catch{}finally{this.busy=false;ctx.notify();}
    });
  }
  open(){
    openOverlay({mod:"agent-usage",kind:"dialog",width:1280,height:.93});
  }
  cell(t,entry,info,now,width){
    const [id,name]=entry;
    const claude=id==="claude",agy=id==="agy",toggle=claude||agy,enabled=agentOn(shared,id);
    const preferred=this.periods[id];
    const value=enabled?pmValue(id,info,now,preferred,!!preferred):null;
    const period=preferred??((value?.badge??info?.cadence)==="5h"?"short":"week");
    const inner=claude&&enabled?pmValue(id,info,now,period==="week"?"short":"week",true):null;
    const size=width>=235?28:24;
    const label=name+(id==="codex"&&info?.verified?
      " · 지정 계정 일치"+(info.slot?" · "+info.slot+"번":" · 기본 로그인"):"")+
      (value?.group?" · "+value.group:"");
    const describe=(v,expected)=>v?v.period+" "+v.text+(v.used?" 사용":" 남음")+
      (v.pm?" · Provider Monitor":info?.source==="cli"?" · AGY CLI":" · 로컬 기록")+(v.stale?" · 이전 기록":""):
      (expected?expected+" ":"")+"확인된 한도 없음";
    const tip=label+" · "+(enabled?describe(value,toggle?(period==="week"?"주간":"5시간"):undefined):"비활성화")+
      (claude?" · 안쪽: "+describe(inner,period==="week"?"5시간":"주간"):"")+
      (toggle?" · 링 클릭으로 주간/5시간 전환 · 숫자 클릭 또는 우클릭으로 상세 보기":"");
    const detail=cx=>{
      cx?.stop_propagation?.();
      const props={tool:"quota",provider:id};
      if(agy)props.period=period;
      openOverlay({mod:"ultra-tools",kind:"dialog",width:476,height:545,props});
    };
    const badge=value?.badge??(toggle?(period==="week"?"W":"5h"):null);
    const narrow=width<255;
    const numberSize=width>=283?12:width>=255?11:agy&&width<225?9:10;
    const showPeriod=enabled&&badge&&(agy||!narrow&&(width>=290||(value?.text?.length??0)<5));
    // Reserve separate rows so font metrics cannot push a ring outside its card.
    const footer=h_flex().id(toggle?"usage-detail-"+id:"usage-percent-"+id)
      .w_full().h(14).flex_none().items_center().justify_center().gap(narrow?1:3).line_height("14px")
      .when(toggle,e=>e.tooltip(name+" 상세 보기").on_click((_,cx)=>detail(cx)))
      .when(showPeriod,e=>e.child(div().text_size(narrow?8:10).font_semibold()
        .text_color(badge==="5h"?"#ffbd79":badge==="M"?"#d4b5ff":"#8bd8ff").child(badge)))
      .child(div().text_size(numberSize).font_bold().text_color(value?"#f5f8ff":"#9baac0").child(value?.text??"—"));
    return v_flex().id("usage-quota-"+id).flex_1().min_w(0).h(50).overflow_hidden().items_center().justify_center()
      .bg("#000000").border_1().border_color("#354256").rounded(7)
      .cursor_pointer().hover(e=>e.bg("#0b1726").border_color("#80dfff")).tooltip(tip).accessibility_label(tip)
      .on_click((_,cx)=>{
        cx.stop_propagation();
        if(toggle){this.periods[id]=period==="week"?"short":"week";cx.notify?.();}
        else detail(cx);
      })
      .when(toggle,e=>e.on_mouse_down("right",(_,cx)=>detail(cx)))
      .child(h_flex().w_full().h(30).flex_none().items_center().justify_center()
        .child(pmRing(id,info,value,size,inner,badge,t)))
      .child(footer);
  }
  jump(status){
    const data=shared("ultra.agentdeck.sidebar.v1");
    if(shared("names.hidden")||!Array.isArray(data?.rows)||Date.now()-data.at>=60000)return;
    // Use the archive-filtered sidebar order, but resolve live pane IDs at click time.
    const live=new Map(terminals().filter(t=>t.state==="live").map(t=>[t.address,t]));
    const panes=new Map(agents().map(a=>[a.address,a.pane]));
    const matches=data.rows.filter(r=>r.status===status && r.created!=null &&
      live.get(r.address)?.created_ms===r.created && panes.get(r.address));
    if(!matches.length)return;
    const current=focused()?.terminal;
    const index=matches.findIndex(r=>r.address===current);
    const next=matches[(index+1)%matches.length];
    run("pane.focus",{pane:panes.get(next.address)});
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
          return h_flex().id("jump-"+key).flex_1().min_w(0).h(24).items_center().justify_center().gap(3).text_size(11)
            .when(n>0&&key!=="idle",el=>el.rounded(5).cursor_pointer().hover(e=>e.bg(t.hover))
              .tooltip(name+" 세션으로 이동 · 다시 누르면 다음 세션").accessibility_label(name+" 세션으로 이동")
              .on_click(()=>this.jump(key)))
            .text_color(n?t.muted:t.dim).child(name)
            .child(div().font_semibold().text_color(n?(key==="idle"?t.foreground:t[key]):t.dim).child(n>99?"99+":String(n)));
        }))))
      .when(!recent,e=>e.child(div().flex_1().px(8).text_size(11).text_color(t.muted).truncate().child("에이전트 사용량")))
      .child(h_flex().id("usage-refresh").size(24).flex_none().items_center().justify_center().rounded(6)
        .cursor_pointer().tooltip("한도 새로고침").accessibility_label("한도 새로고침").hover(e=>e.bg(t.hover))
        .on_click((_,cx)=>this.refresh(cx,true))
        .child(svg("mods/agent-usage/refresh.svg").size(13).text_color(t.muted).when(this.busy,e=>e.spin(900))));
  }
  render(cx){
    const root=layout(),t=sidebarColors(theme(),root),width=widthOf(root)??305;
    const info=shared(PM_KEY)?.providers??{},now=Date.now();
    // The timer skips hidden windows. Refresh on the first visible render,
    // even when the previous reading came from a different login.
    if(cx?.spawn&&this.lastRead!=null&&now-this.lastRead>=60000&&app()?.visible!==false)this.refresh(cx);
    const all=()=>this.open();
    if(width<196)return h_flex().id("usage-open-all").size_full().items_center().justify_center()
      .cursor_pointer().tooltip("전체 에이전트 사용량").on_click(all)
      .child(svg("mods/ultra-chrome/ui-chart-pie.svg").size(20).text_color(t.solid));
    const data=shared("ultra.agentdeck.sidebar.v1");
    const counts={working:0,blocked:0,done:0,idle:0};
    const recent=Array.isArray(data?.rows)&&now-data.at<60000&&!shared("names.hidden");
    if(recent)for(const a of data.rows)if(Object.hasOwn(counts,a.status))counts[a.status]++;
    const meterTheme={canvas:"#000000",border:"#283344",done:"#00f796",accent:"#79ccff",blocked:"#ff5454",working:"#ffe34e"};
    const panel=v_flex().id("usage-side").size_full().px(6).gap(3)
      .child(h_flex().w_full().h(50).flex_none().gap(width>=250?4:2).items_center()
        .children(PM_PROVIDERS.map(p=>this.cell(meterTheme,p,info[p[0]],now,width))));
    if(rayEnabled(root))return panel.bg(t.chrome).child(this.rayStatus(t,width,counts,recent));
    return panel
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
          .on_click((_,cx)=>this.refresh(cx,true))
          .child(svg("mods/agent-usage/refresh.svg").size(12).text_color(t.muted).when(this.busy,e=>e.spin(900)))));
  }
}
