import {div} from "gpui-kit";
import {h_flex,v_flex} from "gpui-base";
import {appHome,exec,openOverlay,shared,theme} from "herdr";
import {button,line,list,label} from "./ui.js";
import {meter} from "./nova.js";
import {PM_PROVIDERS,PM_KEY,pmValue} from "./quota-policy.js";
import {pmMark} from "./quota-ui.js";
import {readMeters} from "./quota.js";
import {DEVICE} from "./release.js";

const PAGE_SIZE=5;
const dim=(t,text)=>div().text_size(12).text_color(t.muted).truncate().child(text);
const names=Object.fromEntries(PM_PROVIDERS.map(([key,title])=>[key,title]));
names.copilot="Copilot";

function count(n){
  return Number.isSafeInteger(n)&&n>=0?String(n).replace(/\B(?=(\d{3})+(?!\d))/g,","):"—";
}
export function rankModels(data){
  const result=[];
  for(const [id,value] of Object.entries(data??{})){
    if(!Object.hasOwn(names,id)||id==="codex")continue;
    for(const row of value.models??[]){
      if(typeof row.name!=="string"||!row.name)continue;
      result.push({...row,id,source:value.source,partial:value.partial});
    }
  }
  return result.sort((a,b)=>(b.tokens??-1)-(a.tokens??-1)||(b.calls??0)-(a.calls??0));
}

export class Usage {
  constructor(host){this.host=host;this.days=30;this.serial=0;this.rows=[];this.data={};}
  start(cx){this.load(this.days,cx,true);}
  load(days,cx,refresh=false){
    const token=++this.serial;
    this.days=days;this.page=0;this.pending=true;this.error="";
    this.rows=[];this.data={};cx.notify();
    if(refresh)cx.spawn(async ctx=>{
      try{await readMeters();}catch{if(!this.host.closed)this.meterError=true;}
      if(!this.host.closed)ctx.notify();
    });
    cx.spawn(async ctx=>{
      try{
        const enabled=Object.keys(names).filter(id=>id!=="codex"&&shared("agent-usage."+id)!==false);
        const r=await exec(DEVICE==="Mac"?"python3":"python",["-I","-B","-X","utf8",
          appHome()+"/mods/ultra-tools/usage_summary.py",String(days),...enabled],{timeout:11000});
        if(token!==this.serial||this.host.closed)return;
        const payload=JSON.parse(r.stdout);
        if(r.code!==0||payload.days!==days||!payload.providers)throw Error();
        this.data=payload.providers;
        this.rows=rankModels(this.data);
        this.total=this.rows.reduce((sum,r)=>sum+(r.tokens??0),0);
        this.max=Math.max(1,this.rows[0]?.tokens??0);
      }catch{
        if(token===this.serial)this.error="이 기기의 모델별 기록을 읽지 못했습니다. 새로고침으로 재시도하세요.";
      }finally{
        if(token===this.serial&&!this.host.closed){this.pending=false;ctx.notify();}
      }
    });
  }
  card(id,name,raw,t,now){
    const active=shared("agent-usage."+id)!==false;
    const data=active?raw:null;
    const value=pmValue(id,data,now);
    const slot=id==="codex"&&data?.verified&&data.slot?"  "+data.slot+"번":"";
    const hint=!active?"조회 꺼짐":!value?"한도 확인 불가":value.period+(value.used?" 사용":" 남음");
    const source=!value?"—":value.pm?"Provider Monitor":data?.source==="cli"?"AGY CLI":"로컬 기록";
    return v_flex().id("usage-card-"+id).flex_1().min_w(0).h(111).rounded(10).p(10).gap(6)
      .bg(t.surface).border_1().border_color(t.border).cursor_pointer()
      .hover(e=>e.bg(t.raised).border_color(t.accent)).tooltip(name+slot+" · 상세 한도")
      .on_click(()=>openOverlay({mod:"ultra-tools",kind:"dialog",width:476,height:545,props:{tool:"quota",provider:id,fromUsage:true}}))
      .child(line().child(pmMark(id,21)).child(div().truncate().text_size(13).font_semibold().child(name+slot)))
      .child(line().child(div().font_bold().text_size(20).child(value?.text??"—"))
        .child(dim(t,hint).text_size(11)))
      .child(meter(t,value?.pct??0,value?.color??t.muted,5))
      .child(dim(t,source+(value?.stale?" · 이전":"")).text_size(11));
  }
  render(cx){
    const t=theme(),now=Date.now(),meters=shared(PM_KEY)?.providers??{};
    const rows=this.rows;
    const note=text=>dim(t,text);
    const pages=Math.ceil(rows.length/PAGE_SIZE);
    const offset=this.page*PAGE_SIZE;
    const turn=step=>(_,c)=>{this.page=Math.min(pages-1,Math.max(0,this.page+step));c.notify();};
    const title=line().child(label(DEVICE+"  ·  현재 한도").font_semibold().text_size(15))
      .child(note(this.meterError?"최근 읽은 한도를 표시합니다.":"아이콘을 누르면 한도와 초기화 시각을 확인합니다."))
      .child(button("usage-refresh","새로고침",(_,c)=>{this.meterError=false;this.load(this.days,c,true);},false,!this.pending));
    const heading=line().child(label("모델별 사용 기록").text_size(15).font_semibold())
      .children([[1,"오늘"],[7,"7일"],[30,"30일"],[90,"90일"]].map(([n,s])=>
        button("period-"+n,s,(_,c)=>this.load(n,c),this.days===n)));
    const sources=Object.keys(this.data);
    const missing=sources.filter(id=>id!=="copilot"&&!this.data[id].models?.length).map(id=>names[id]).filter(Boolean);
    const table=list("usage-data-"+this.days+"-"+this.page).gap(5);
    if(this.pending||this.error||!rows.length)
      table.child(div().p(14).text_color(t.muted).child(this.pending?"기록을 집계하고 있습니다…":
        this.error||"선택한 기간에 집계할 수 있는 모델 기록이 없습니다."));
    else {
      table.child(line().px(10).h(22).child(label("에이전트  /  모델").text_color(t.muted))
        .child(note("토큰").w(125).text_right()).child(note("응답").w(80).text_right())
        .child(note("세션").w(80).text_right()));
      for(const [i,r] of rows.slice(offset,offset+PAGE_SIZE).entries()){
        const icon=r.id==="copilot"?div().size(18).child("C"):pmMark(r.id,18);
        table.child(line().id("model-"+i).rounded(8).h(52).gap(7).px(10).bg(t.surface)
          .tooltip(r.source+(r.partial?" · 일부 기록만 집계":""))
          .child(icon).child(v_flex().flex_1().min_w(0).gap(6)
            .child(div().truncate().font_medium().child(names[r.id]+"  ·  "+r.name))
            .child(meter(t,100*(r.tokens??0)/this.max,t.accent,4)))
          .child(note(count(r.tokens)+(r.incomplete?"*":"")).w(125).text_right().text_color(t.foreground).font_semibold())
          .child(note(count(r.calls)).w(80).text_right()).child(note(count(r.sessions)).w(80).text_right()));
      }
    }
    return [title,line().gap(8).children(PM_PROVIDERS.map(([id,name])=>this.card(id,name,meters[id],t,now))),
      heading,line().child(label("확인된 토큰  "+(this.pending||!rows.some(r=>r.tokens!=null)?"—":count(this.total))).font_semibold().text_color(t.solid))
        .child(note(rows.length+"개 모델  ·  "+new Set(rows.map(r=>r.id)).size+"개 에이전트"))
        .when(pages>1,e=>e.child(button("models-prev","이전",turn(-1),false,this.page>0).h(24))
          .child(note((this.page+1)+" / "+pages))
          .child(button("models-next","다음",turn(1),false,this.page+1<pages).h(24))),
      table,
      ...(missing.length?[note("기간 내 집계 자료 없음  ·  "+missing.join(", "))]:[]),
      note("Codex는 지정 계정의 한도만 표시합니다. 계정이 구분되지 않는 토큰은 합계에서 제외합니다."),
      note("이 기기의 기록 기준입니다. *는 토큰 수가 확인된 응답만 더한 값이며 — 는 자료가 없는 항목입니다.")];
  }
}
