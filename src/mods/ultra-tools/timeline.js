import {div} from "gpui-kit";
import {v_flex} from "gpui-base";
import {agents, exec, panes, run, shared, spaces, terminals, theme, window} from "herdr";
import {DEVICE} from "./release.js";
import {workView} from "./work-roster.js";
import {button, device, input, label, line, list, note} from "./ui.js";

import {novaEnabled} from "./nova.js";
import {compactTokens, detailBlock, milestone, promptText} from "./timeline-view.js";

const apps = {codex:"Codex", "claude-code":"Claude", antigravity:"AGY"};
const states = {working:"작업 중", done:"완료", interrupted:"중단", error:"오류", recorded:"기록"};
const reader = "import os,runpy,pathlib; runpy.run_path(str(pathlib.Path(os.environ.get('HERDR_APP_HOME') or pathlib.Path.home()/'.config/herdr-app')/'mods/ultra-tools/timeline.py'),run_name='__main__')";
const localID = id => id.split("/").pop();
const short = s => String(s??"").replace(/\s+/g," ").trim();
const pad = n => String(n).padStart(2,"0");
const pageSize = 12;

function stamp(ms) {
  const d=new Date(ms);
  return pad(d.getMonth()+1)+"/"+pad(d.getDate())+"  "+pad(d.getHours())+":"+pad(d.getMinutes());
}

function stats(r,compact=false) {
  const ms = r.duration ?? ((r.end || (r.status==="working" && Date.now())) - r.at);
  const sec=Math.floor(ms/1000);
  const elapsed=ms>0 ? (sec<60 ? Math.max(1,sec)+"초" : Math.floor(sec/60)+"분 "+(sec%60)+"초") : "";
  return [states[r.status], elapsed, r.tokens!=null?"출력 "+(compact?compactTokens(r.tokens):r.tokens)+" 토큰":"",
    r.files?"편집 "+r.files+"개":"", r.cmds?"명령 "+r.cmds+"회":""].filter(Boolean).join("  ·  ");
}

export function visibleSessions(v,scope) {
  if (shared("names.hidden")) return [];
  const projects=spaces(), archive=shared("ultra.archive.v1");
  const index=new Map(projects.map(s=>[s.id,s])), terms=terminals(), all=panes();
  const info=new Map(terms.map(t=>[t.address,t]));
  const result=[];
  const work=workView({spaces:projects,archive,agents:agents(),terminals:terms,panes:all});
  for(const a of work.visible){
    const s=index.get(a.space), t=info.get(a.address), app=a.app||t.report?.app||a.program?.key;
    if (!s || !apps[app] ||
        !all.some(p=>p.pane===a.pane && p.tab===a.tab && p.terminal===a.address)) continue;
    if (scope==="current" && a.address!==v.terminal) continue;
    if (scope==="project" && s.id!==v.space?.id) continue;
    const on=s.machine??null;
    const core=archive?.machines?.[on??"@local"]?.coreId;
    if ((on && !a.address.startsWith(on+"/")) || (!on && a.address.includes("/"))) continue;
    result.push({on,core,address:a.address,pane:a.pane,project:s.name,tab:a.pane_name||a.tab_name,
      machine:device(on,DEVICE),agent:apps[app],query:{id:localID(a.address),app,space:localID(a.space),
        tab:localID(a.tab),created:t.created_ms}});
  }
  return result;
}

export async function queryHost(group,limit,detail) {
  const {machine,on,core}=group[0];
  if (!core) throw Error(machine+" 기기 정보 확인 필요");
  const queries=group.map(s=>detail?{...s.query,sid:detail.sid,key:detail.key}:s.query);
  const r=await exec(machine==="Mac"?"python3":"python",["-I","-B","-X","utf8","-c",reader,
    JSON.stringify({core,queries,limit})],{on,timeout:18000});
  if (r.code!==0) throw Error(machine+" 기록 조회 실패");
  const result=JSON.parse(r.stdout);
  if (result.error) throw Error(machine+" 기록 조회 실패");
  return result;
}

function same(a,b) {
  return a.address===b.address && a.pane===b.pane && a.core===b.core &&
    a.query.created===b.query.created && a.query.app===b.query.app;
}

export class Timeline {
  constructor(v,requested) {
    this.v=v;
    this.scope=requested ?? "all";
    this.filter="";
    this.entries=[];
    this.issues=[];
    this.loaded=0;
    this.refreshed=0;
    this.generation=0;
    this.waiting=[];
  }
  start(cx) {
    this.load(cx);
    // No work in the background after this overlay is closed. Large combined views refresh on request.
    cx.timer.every(15000,cx=>{
      const v=this.v;
      if (this.scope!=="current" || this.selected || v.closed || v.busy || this.waiting.length || v.field.value() ||
          !window()?.visible || shared("names.hidden")) return;
      if (this.entries[0]?.status==="working" ||
          agents().some(a=>a.address===v.terminal && a.status==="working")) this.load(cx);
    });
  }
  load(cx,scope=this.scope) {
    const v=this.v;
    if (v.busy || v.closed || (scope===this.scope && this.waiting.length)) return;
    const generation=++this.generation;
    if (scope!==this.scope) {
      this.filter=""; this.scope=scope; this.entries=[]; this.issues=[]; this.loaded=0;
      this.refreshed=0; v.page=0; v.field.set_value("");
    }
    v.error="";
    const sessions=visibleSessions(v,scope);
    const limit=scope==="current"?60:scope==="project"?12:8;
    const groups=new Map();
    for (const s of sessions) {
      if(!groups.has(s.on)) groups.set(s.on,[]);
      groups.get(s.on).push(s);
    }
    this.waiting=[...groups.keys()];
    const entries=[], issues=[];
    let loaded=0;
    if(!groups.size) {
      this.entries=[]; this.issues=[]; this.loaded=0; this.refreshed=0;
    }
    cx.notify();
    // Each Core can finish independently. Never let a late reply overwrite another scope.
    for(const [on,group] of groups) cx.spawn(async cx=>{
      let data;
      try {data=await queryHost(group,limit);}
      catch {data={};}
      if(v.closed || generation!==this.generation)return;
      this.waiting=this.waiting.filter(m=>m!==on);
      const live=visibleSessions(v,scope);
      for(const source of group) {
        if(!live.some(s=>same(s,source)))continue;
        const result=data[source.query.id];
        if(!Array.isArray(result?.rows)) {
          issues.push(source.machine+" · "+source.project+" · "+source.query.id+"  "+(result?.error||"연결 및 설치 확인 필요"));
          continue;
        }
        loaded++;
        for(const item of result.rows) entries.push({...item,source,sid:result.sid});
      }
      this.entries=entries.sort((a,b)=>b.at-a.at);
      this.loaded=loaded;
      this.issues=issues;
      this.refreshed=Date.now();
      cx.notify();
    });
  }
  reset(cx){
    const v=this.v;
    this.filter=""; v.page=0; v.error="";
    v.field.set_value(""); v.field.blur(); v.handle.focus();
    if(this.scope!=="all")this.load(cx,"all");
    else cx.notify();
  }
  count(agent) {
    return agent?this.entries.filter(r=>r.source.agent===agent).length:this.entries.length;
  }
  filtered(){
    const q=this.v.field.value().trim().toLowerCase();
    return this.entries.filter(r=>{
      const s=r.source;
      return (!this.filter||s.agent===this.filter) &&
        (!q||[s.machine,s.agent,s.project,s.tab,s.address,r.prompt,r.reply].join(" ").toLowerCase().includes(q));
    });
  }
  openFirst(cx) {
    this.show(this.filtered()[this.v.page*pageSize],cx);
  }
  show(entry,cx) {
    if(!entry || this.v.busy || this.selected)return;
    const source=entry.source;
    this.v.job(cx,async()=>{
      if(!visibleSessions(this.v,this.scope).some(s=>same(s,source))) throw Error("세션이 바뀌었습니다. 새로고침하세요.");
      const data=await queryHost([source],1,entry);
      const result=data[source.query.id], item=result?.rows?.[0];
      if(result?.sid!==entry.sid || item?.key!==entry.key) throw Error(result?.error||"대화가 바뀌었습니다.");
      if(this.v.closed)return;
      this.selected={...item,source,sid:entry.sid};
      this.v.field.blur();
      this.v.handle.focus();
    });
  }
  back(cx){
    this.selected=null;
    this.v.error="";
    this.v.handle.focus();
    cx.notify();
  }
  showPane(){
    const s=this.selected.source;
    if(!visibleSessions(this.v,this.scope).some(x=>same(x,s))) return;
    this.v.dismiss();
    run("pane.focus",{pane:s.pane});
  }
  detail(){
    const r=this.selected,s=r.source,t=theme();
    const nova=novaEnabled();
    const section=(title,text,markdown=false)=>nova
      ? detailBlock(s.address+"-"+r.key+"-"+title,t,title,text,markdown)
      : v_flex().flex_none().gap(6).p(12).rounded(8).bg(t.background)
      .child(div().text_size(12).font_semibold().text_color(t.muted).child(title))
      .child(div().w_full().whitespace_normal().child(text));
    const active=visibleSessions(this.v,this.scope).some(x=>same(x,s));
    return [line().child(button("back","‹  목록",(_,cx)=>this.back(cx)))
      .child(label(s.machine+"  ·  "+s.project+"  ·  "+s.tab+"  ·  "+s.agent+"  "+s.query.id))
      .child(button("focus","세션으로 이동",()=>this.showPane(),true,active)),
      note(stamp(r.at)+"  ·  "+stats(r)),
      list("timeline-detail-"+s.address+r.key).gap(9)
        .child(section("요청",nova?promptText(r.prompt):r.prompt,true))
        .child(section("답변",r.reply||"저장된 답변이 없습니다.",true))
        .when(!!r.paths?.length,e=>e.child(section("편집 기록",r.paths.join("\n"))))
        .when(!!r.programs?.length,e=>e.child(section("실행 명령 · 인수 제외",r.programs.join("  ·  "))))];
  }
  render() {
    if (shared("names.hidden")) return [note("이름 가리기를 해제한 뒤 다시 열어 주세요.")];
    if (this.selected) return this.detail();
    const t=theme(),v=this.v,rows=this.filtered();
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));
    v.page=Math.min(v.page,pages-1);
    const blocks=[
      line().children([["all","모든 기기"],["project","이 프로젝트"],["current","현재 세션"]].map(([id,name])=>
        button("scope-"+id,name,(_,cx)=>this.load(cx,id),this.scope===id,!v.busy)))
        .child(div().flex_1()).child(note(this.waiting.length?this.waiting.map(m=>device(m,DEVICE)).join(" · ")+" 조회 중…":""))
        .child(note(this.loaded+"개 세션  ·  "+rows.length+"개 요청"))
        .child(button("reload","새로고침",(_,cx)=>this.load(cx),false,!v.busy&&!this.waiting.length)),
      line().children(["","Codex","Claude","AGY"].map(id=>button("filter-"+id,(id||"전체")+" "+this.count(id),(_,cx)=>{
        this.filter=id;v.page=0;cx.notify();
      },id===this.filter,!v.busy&&(!id||this.count(id)>0)))).child(input(v.field))
        .when(!!v.field.value()||!!this.filter||this.scope!=="all",el=>el.child(
          button("reset","전체 보기",(_,cx)=>this.reset(cx),false,!v.busy)))];
    const nova=novaEnabled();
    const cards=rows.slice(v.page*pageSize,(v.page+1)*pageSize).map((r,i)=>{
      const s=r.source;
      if(nova) return milestone(t,r,i,v.page===0 && i===0,stamp(r.at),stats(r,true),(_,cx)=>this.show(r,cx));
      return v_flex().id("turn-"+i).flex_none().gap(5).p(11).rounded(8).bg(t.background)
        .border_1().border_color(r.status==="working"?t.working:t.border)
        .cursor_pointer().hover(e=>e.bg(t.hover)).on_click((_,cx)=>this.show(r,cx))
        .child(line().text_size(12)
          .child(div().flex_none().font_semibold().text_color(t.accent).child(s.agent+"  ·  "+s.machine))
          .child(label(s.project+"  ›  "+s.tab+"  ·  "+s.query.id))
          .child(note(stamp(r.at))))
        .child(div().truncate().font_semibold().child(short(r.prompt)))
        .when(!!r.reply,e=>e.child(note(short(r.reply))))
        .child(line().child(note(stats(r))).child(div().flex_1()).child(note("자세히  ›")));
    });
    if(!cards.length){
      const query=v.field.value().trim();
      const reason=this.waiting.length?"기기에서 대화 기록을 읽는 중입니다.":query?
        "‘"+query.slice(0,40)+"’ 검색 결과가 없습니다.":this.filter?
        "이 범위에 "+this.filter+" 기록이 없습니다.":this.issues.length?
        "기록을 불러오지 못했습니다. 기기 연결을 확인한 뒤 새로고침하세요.":this.loaded?
        "선택한 세션에 저장된 요청이 없습니다.":"이 범위에 열린 Codex · Claude · AGY 세션이 없습니다.";
      cards.push(line().p(12).rounded(8).bg(t.background).child(label(reason))
        .when(!this.waiting.length && (!!query||!!this.filter||this.scope!=="all"),el=>el.child(
          button("empty-reset","모든 기기 기록 보기",(_,cx)=>this.reset(cx),true,!v.busy))));
    }
    blocks.push(list("timeline-"+this.scope+this.filter+v.page).gap(nova?0:8)
        .children(cards).children(this.issues.map(text=>note(text).text_color(t.ansi1))),
      line().child(label((this.refreshed?stamp(this.refreshed).slice(7)+" 기준  ·  ":"")+
        "세션당 최근 "+(this.scope==="current"?60:this.scope==="project"?12:8)+"개  ·  최신순"))
        .child(button("prev","이전",(_,cx)=>{v.page--;cx.notify();},false,v.page>0))
        .child(note((v.page+1)+" / "+pages))
        .child(button("next","다음",(_,cx)=>{v.page++;cx.notify();},false,v.page+1<pages)));
    return blocks;
  }
}
