import {div, PathBuilder} from "gpui-kit";
import {h_flex, v_flex} from "gpui-base";
import {exec, appHome, home, readTextFile, shared, theme, props, setShared, openOverlay} from "herdr";
import {pmMark} from "./quota-ui.js";
import {PM_PROVIDERS,PM_KEY,quotaReading,quotaGroups,refreshMeters,pmValue} from "./quota-policy.js";
export {quotaReading,quotaGroups} from "./quota-policy.js";
import {button, line, list, note} from "./ui.js";

const SOURCES=Object.fromEntries(PM_PROVIDERS.map(([id,name])=>[id,name]));

function ringPath(percent, size) {
  const count = Math.max(0,Math.min(48,Math.round(percent * 48 / 100)));
  const center = size/2, radius = center-6;
  let path = PathBuilder.stroke(6);
  for(let i=0;i<=count;i++) {
    const angle = -Math.PI/2 + 2*Math.PI*i/48;
    path = i ? path.line_to(center+radius*Math.cos(angle),center+radius*Math.sin(angle))
      : path.move_to(center+radius*Math.cos(angle),center+radius*Math.sin(angle));
  }
  return path.build();
}

function ring(reading, color) {
  const t=theme(), size=62, painter=globalThis.window?.paint_path;
  if (reading.state!=="현재" || typeof painter!=="function")
    return div().size(size).flex_none().rounded_full().border_2().border_color(t.border)
      .flex().items_center().justify_center().text_size(11).text_color(t.dim)
      .child(reading.state==="현재"?`${Math.round(reading.remaining)}%`:"—");
  return div().relative().size(size).flex_none()
    .child(globalThis.window.paint_path(ringPath(100,size),t.border).absolute().left(0).top(0).size_full())
    .when(reading.remaining>0,e=>e.child(globalThis.window.paint_path(ringPath(reading.remaining,size),color).absolute().left(0).top(0).size_full()))
    .child(div().absolute().top(21).w_full().text_center().text_size(15).font_semibold()
      .text_color(color).child(`${Math.round(reading.remaining)}%`));
}

function formatDate(ts){
  const d=new Date(ts),pad=x=>String(x).padStart(2,"0");
  return (d.getMonth()+1)+"/"+d.getDate()+" "+pad(d.getHours())+":"+pad(d.getMinutes());
}
function remainingTime(resets, now) {
  const m=Math.max(0,Math.ceil((resets-now)/60000));
  const d=Math.floor(m/1440), h=Math.floor((m%1440)/60), min=m%60;
  return [d&&`${d}일`,h&&`${h}시간`,min&&`${min}분`].filter(Boolean).join(" ") || "1분 미만";
}

function agyCards(rows,selected,now,t){
  const grouped=new Map();
  for(const row of rows){
    if(!grouped.has(row.name))grouped.set(row.name,[]);
    grouped.get(row.name).push(row);
  }
  const result=[];
  for(const [name,items] of grouped){
    const detail=items[0].detail;
    const title=name==="Gemini Models"?"Gemini 모델":name==="Claude and GPT models"?"Claude 및 GPT 모델":name;
    const card=v_flex().flex_none().w_full().p(11).gap(6).rounded(9)
      .bg(t.surface).border_1().border_color(t.border)
      .child(line().child(div().flex_1().min_w(0).truncate().font_semibold().text_size(14).child(title))
        .when(name===selected,el=>el.child(note("위젯 표시 중").text_color(t.accent))))
      .when(!!detail,el=>el.child(div().text_color(t.muted).text_size(11).child(detail)));
    for(const row of items){
      const period=({short:"5시간",week:"주간"})[row.slot]??row.label;
      const color=row.slot==="short"?t.ansi3:t.ansi2;
      const count=row.count!=null;
      const pct=n=>n>0&&n<1?"<1%":Math.round(n)+"%";
      const reset=row.resets?formatDate(row.resets)+" 초기화":"초기화 시각 미정";
      card.child(v_flex().flex_none().gap(4)
        .child(line().child(div().min_w(40).text_size(12).font_semibold().child(period))
          .child(div().text_color(color).font_bold().text_size(13).child(count?row.count+"개 남음":pct(row.remaining)+" 남음"))
          .when(!count,el=>el.child(note(pct(row.used)+" 사용").text_size(11)))
          .child(div().flex_1()).child(note(reset).text_size(11)
            .tooltip(row.resets?remainingTime(row.resets,now)+" 남음":reset)))
        .when(!count,el=>el.child(h_flex().h(4).rounded(2).bg(t.border)
          .when(row.remaining>0,bar=>bar.child(div().h(4).rounded(2).bg(color).w(row.remaining+"%"))))));
    }
    result.push(card);
  }
  return result;
}
export async function readMeters(forceAgy=false){
  return refreshMeters({shared,setShared,exec,appHome,enabled:id=>shared("agent-usage."+id)!==false,forceAgy});
}
export class Quota {
  constructor(host) { this.host=host; this.provider=SOURCES[props()?.provider]?props().provider:"codex"; this.snapshot=null; }
  start(cx) {
    this.load(cx);
    cx.timer.every(60000, cx => { if (!this.host.closed) this.load(cx); });
  }
  select(provider,cx) {
    this.provider=provider;
    cx.notify();
  }
  load(cx,forceAgy=false) {
    if(this.busy)return;
    this.busy=true;
    cx.spawn(async cx => {
      try { this.snapshot=JSON.parse(await readTextFile(`${home()}/.local/state/herdr-usage/view.json`)); }
      catch { this.snapshot=null; }
      try {await readMeters(forceAgy);}
      catch { /* The shared publisher invalidates Codex after a failed read. */ }
      this.busy=false;
      if (!this.host.closed) cx.notify();
    });
  }
  card(x,index,now,t) {
    const color=x.name.includes("5시간")?t.ansi3:x.name==="월간"?t.ansi5:t.ansi2;
    return h_flex().id(`quota-${index}`).w_full().h(76).flex_none().gap(12).items_center()
      .px(11).py(5).rounded(9).bg(t.surface).border_1().border_color(t.border)
      .child(ring(x,color))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(line().child(div().flex_1().truncate().font_semibold().text_size(13).child(x.name)).when(!!x.at,el=>el.child(note(formatDate(x.at)+" 기준").text_size(10))))
        .child(note(x.state==="현재"
          ? `${Math.round(x.remaining)}% 남음 · ${Math.round(x.used)}% 사용`
          : `한도 정보 ${x.state}`))
        .child(note(x.state==="현재"
          ? x.idle?"사용 전 · 초기화 시각 미정":`초기화 ${formatDate(x.resets)} · ${remainingTime(x.resets,now)} 남음`
          : "초기화 시각·남은 시간을 확인할 수 없습니다.")));
  }
  render() {
    const now=Date.now(), t=theme(), name=SOURCES[this.provider];
    const fresh=shared(PM_KEY)?.providers?.[this.provider];
    const enabled=shared("agent-usage."+this.provider)!==false;
    const groups=enabled?quotaGroups(this.provider,shared("agent-usage.limits"),this.snapshot,now,
      {providers:{[this.provider]:fresh}}):[];
    const models=groups.filter(x=>x.model&&x.state==="현재");
    const windows=groups.filter(x=>!x.model);
    const agy=this.provider==="agy",claude=this.provider==="claude";
    const section=text=>div().flex_none().py(4).text_color(t.muted).font_semibold().child(text);
    const cards=[];
    if(!enabled)cards.push(note("Power Tools에서 사용량 조회가 꺼져 있습니다."));
    else if(agy&&fresh?.groups?.length){
      const period=props()?.period;
      cards.push(...agyCards(models,pmValue("agy",fresh,now,period,!!period)?.group,now,t));
      if(!models.length)cards.push(note("유효한 한도가 없습니다. 새로고침해 주세요."));
    }
    else {
      if(this.provider==="codex"&&!windows.length)cards.push(note("지정한 계정의 유효한 한도를 확인할 수 없습니다."));
      if(!agy||!models.length){
        if(claude)cards.push(section("전체 모델 공용 한도"));
        for(const x of windows){
          if(x.state!=="현재"&&this.provider==="codex"&&windows.some(w=>w.state==="현재"))continue;
          cards.push(this.card(x,cards.length,now,t));
        }
      }
      if(agy||claude||models.length)cards.push(section(agy?"모델군별 한도":"모델별 한도"));
      for(const x of models.sort((a,b)=>a.name.localeCompare(b.name)))cards.push(this.card(x,cards.length,now,t));
      if(!models.length&&claude)cards.push(note("별도 한도가 보고된 모델이 없습니다."));
      if(!models.length&&agy)cards.push(note("아직 유효한 모델군별 기록이 없습니다."));
    }
    const account=this.provider==="codex"&&fresh?.verified&&fresh.slot?" · "+fresh.slot+"번":"";
    const source=agy&&fresh?.source==="cli"?"AGY CLI":groups.some(x=>x.pm)?"Provider Monitor":"기기 사용 기록";
    const at=fresh?.at??Math.max(0,...groups.map(x=>x.at||0));
    const age=at?Math.max(0,Math.floor((now-at)/60000)):0;
    const stamp=at?" · "+formatDate(at)+" 기준"+(age>0?" ("+age+"분 전)":""):"";
    return [line().child(pmMark(this.provider,23)).child(div().font_semibold().text_size(15).child(name+account))
      .child(div().flex_1())
      .when(agy&&enabled,el=>el.child(button("quota-refresh-agy",this.busy?"조회 중":"새로고침",
        (_,cx)=>{this.load(cx,true);cx.notify();},false,!this.busy)))
      .child(button("quota-all","전체 에이전트 사용량",()=>{
        const back=props()?.fromUsage;
        this.host.dismiss();
        if(back)return;
        openOverlay({mod:"agent-usage",kind:"dialog",width:1280,height:.93});
      })),
      line().children(PM_PROVIDERS.map(([id,title])=>
        button("quota-provider-"+id,title,(_,cx)=>this.select(id,cx),this.provider===id).px(8))),
      note(source+stamp+(fresh?.stale||groups.some(x=>x.stale)?" · 마지막 정상 기록":"")+
        (this.provider==="codex"&&fresh?.verified?" · 지정 계정 확인됨":"")),
      list("quota-details-"+this.provider).gap(5).children(cards)];
  }
}
