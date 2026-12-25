import {View, div} from "gpui-kit";
import {v_flex, InputState} from "gpui-base";
import {agents, appHome, checking, closeOverlay, exec, focused, panes, props, run, shared, spaces, terminals, theme} from "herdr";
import {ATTENTION_KEY} from "./attention-state.js";
import {DEVICE} from "./release.js";
import {dialogBody, dialogHeading, indicator, novaEnabled, programIcon, projectColor, selectedEdge, stateName} from "./nova.js";
import {switchRows} from "./model.js";
import {launcher, selectMachine} from "./launch.js";
import {preview, suggestions, openWeb} from "./preview.js";
import {extensions, loadExtensions} from "./extensions.js";
import {Timeline} from "./timeline.js";
import {Notes,Prompts} from "./desk.js";
import {Display} from "./display.js";
import {SplitPicker} from "./split-picker.js";
import {Identity} from "./identity.js";
import {Sessions} from "./sessions.js";
import {Monitor} from "./monitor.js";
import {Dashboard} from "./dashboard.js";
import {Chat} from "./chat.js";
import {Usage} from "./usage.js";
import {Quota} from "./quota.js";
import {Collab} from "./collab.js";
import {Prs} from "./prs.js";
import {Alerts} from "./alerts.js";
import {Menu} from "./menu.js";
import {Worktree} from "./worktree.js";
import {button, input, label, line, list, note, row, device} from "./ui.js";

const views={usage:Usage,chat:Chat,quota:Quota,splits:SplitPicker,notes:Notes,prompts:Prompts,display:Display,identity:Identity,sessions:Sessions,
  monitor:Monitor,dashboard:Dashboard,collab:Collab,prs:Prs,alerts:Alerts,menu:Menu,worktree:Worktree};
const titles = {usage:"전체 에이전트 사용량",chat:"에이전트 대화",quota:"모델 사용 한도",splits:"분할 미니맵",notes:"프로젝트 메모",prompts:"자주 쓰는 지시문",display:"화면 구성",identity:"Ray · 프로젝트 꾸미기",
  sessions:"이전 세션 · 복구",monitor:"실행 현황",dashboard:"통합 대시보드",collab:"대화 · 작업 위임",prs:"GitHub PR",alerts:"휴대폰 알림",menu:"빠른 메뉴",switcher:"에이전트 전환",todo:"프로젝트 할 일",launch:"새 작업 시작",preview:"미리보기",extensions:"확장 관리",timeline:"통합 타임라인",worktree:"새 Worktree"};
const prompts = {usage:"",chat:"대화 검색",quota:"",splits:"",notes:"",prompts:"지시문 검색",display:"",identity:"문자 · 이모지 또는 이 컴퓨터의 PNG 절대 경로",
  sessions:"제목 · 폴더 · 대화 ID",monitor:"프로세스 검색",dashboard:"작업 · 명령 · 파일 · 링크 검색",
  collab:"전달할 내용",prs:"PR 검색",alerts:"휴대폰에서 구독한 비공개 토픽",menu:"이름 입력",switcher:"프로젝트 · 탭 · 에이전트 · 기기 검색",todo:"할 일을 입력하고 Enter",launch:"프로젝트 폴더의 전체 경로",preview:"http://localhost:3000",extensions:"이름 · 마켓 검색",timeline:"프로젝트 · 탭 · 요청과 답변 요약 검색",worktree:"브랜치 이름"};
const archive = () => shared("ultra.archive.v1");

export default class Tools extends View {
  init(_props,cx) {
    const p=props()??{}, focus=focused();
    this.tool=Object.hasOwn(titles,p.tool)?p.tool:p.tab&&p.target?"menu":"switcher";
    this.docked=p.docked===true;
    this.recent=p.recent??[];
    this.at=0; this.page=0; this.busy=false; this.urls=[]; this.options=[];
    this.handle=cx.focus_handle();
    this.space=spaces().find(s=>s.id===(p.space??focus?.space))??null;
    this.on=this.space?.machine??null;
    this.terminal=p.terminal??(p.space&&p.space!==focus?.space?null:focus?.terminal);
    const agent=agents().find(a=>a.address===this.terminal);
    this.runtime=p.runtime||({"claude-code":"Claude",claude:"Claude",antigravity:"Antigravity",agy:"Antigravity",
      codex:"Codex",omo:"OmO",hermes:"Hermes",grok:"Grok"})[agent?.app??agent?.program?.key]||"All";
    this.category=p.category==="mcp"?"mcp":"plugins";
    this.field=InputState.new({placeholder:prompts[this.tool]});
    this.field.on("change",(_,cx)=>{
      this.at=0; this.page=0; this.confirm=null;
      if(this.tool==="launch"){this.destination=undefined;this.folders=null;}
      cx.notify();
    });
    this.field.on("submit",(_,cx)=>{
      if(this.tool==="switcher") this.go(this.agents()[this.at]);
      if(this.tool==="todo") this.save(cx);
      if(this.tool==="preview") this.job(cx,()=>openWeb(this));
      if(this.timeline) this.timeline.openFirst(cx);
      this.view?.submit?.(cx);
    });
    if(this.tool==="extensions"&&!["Claude","Codex"].includes(this.runtime))this.runtime="Codex";
    if(this.tool==="timeline")this.timeline=new Timeline(this,p.scope);
    if(Object.hasOwn(views,this.tool))this.view=new views[this.tool](this);
    if(checking()) return;
    if(this.view){
      if(!this.docked)this.handle.focus();
      this.view.start?.(cx);
      return;
    }
    this.timeline?.start(cx);
    if(this.tool==="todo") this.tasks(cx);
    if(this.tool==="launch") selectMachine(this,this.on,cx);
    if(this.tool==="extensions") loadExtensions(this,cx);
    if(this.tool==="preview"){
      this.urls=suggestions(this.terminal);
      if(this.urls.length===1) this.field.set_value(this.urls[0]);
    }
    // Opening the timeline must not turn typing intended for a terminal into a search.
    if(this.timeline)this.handle.focus();
    else this.field.focus();
  }
  dismiss(){if(!this.docked)closeOverlay(props().overlay);}
  close(cx){this.closed=true;this.view?.close?.(cx);this.field.release();}
  job(cx,task) {
    if(this.busy||this.closed) return;
    this.busy=true; this.message=""; this.error="";
    cx.notify();
    cx.spawn(async cx=>{
      try {await task(cx);}
      catch(e){this.error=String(e.message||e);}
      finally {this.busy=false;if(!this.closed)cx.notify();}
    });
  }
  agents(){
    const projects=spaces();
    const machines=new Map(projects.map(s=>[s.id,device(s.machine,DEVICE)]));
    return switchRows({spaces:projects,agents:agents().map(a=>({...a,device:machines.get(a.space)})),
      terminals:terminals(),panes:panes(),focus:focused(),archive:archive(),attention:shared(ATTENTION_KEY),
      recent:this.recent,query:this.field.value()});
  }
  go(a) {
    if(!a || !this.agents().some(b=>b.address===a.address && b.pane===a.pane))return;
    this.dismiss();
    run("pane.focus",{pane:a.pane});
  }
  switcher(){
    const all=this.agents(), t=theme();
    this.at=Math.max(0,Math.min(this.at,all.length-1));
    const start=Math.floor(this.at/8)*8;
    const colors=novaEnabled() ? shared("space.colors")??{} : null;
    const cards=all.slice(start,start+8).map((a,i)=>colors ?
      row("agent-"+i,start+i===this.at).cursor_pointer().on_click(()=>this.go(a))
        .when(start+i===this.at,el=>selectedEdge(el,projectColor(colors,a.space)))
        .child(indicator(t,a.status)).child(programIcon(t,a.program,a.app))
        .child(label(a.pane_name||a.tab_name||a.title||a.space_name).font_medium())
        .child(note(a.address===this.terminal?"현재":stateName(a.status)).w(56).text_color(t[a.status]??t.dim))
        .child(note(a.space_name).w(154).text_color(projectColor(colors,a.space)).tooltip(a.space_name))
        .child(note(a.device).w(44)).child(note(a.address.split("/").pop()).w(42)) :
      row("agent-"+i,start+i===this.at).cursor_pointer().on_click(()=>this.go(a))
        .child(div().w(40).text_color(t.muted).child(a.device))
        .child(label(a.space_name+"  ·  "+(a.pane_name||a.tab_name)))
        .child(note(a.program?.name||a.app||""))
        .child(note(a.address===this.terminal?"현재":a.status)).child(note(a.address.split("/").pop())));
    return [line().child(input(this.field)),
      list("agents-"+start).children(cards.length?cards:[note("전환할 세션이 없습니다.")]),
      line().child(label("↑ ↓ 이동   ·   Enter 전환   ·   최근 사용 순   ·   "+all.length+"개"))
        .child(button("prev","이전",(_,cx)=>{this.at=start-8;cx.notify();},false,start>0))
        .child(button("next","다음",(_,cx)=>{this.at=start+8;cx.notify();},false,start+8<all.length))];
  }
  tasks(cx, change) {
    const s=this.space, on=this.on;
    const coreId=archive()?.machines?.[on??"@local"]?.coreId;
    this.job(cx,async()=>{
      if(!s || !coreId || !spaces().some(x=>x.id===s.id && x.machine===on))
        throw Error("프로젝트와 기기 연결을 확인한 뒤 새로고침하세요.");
      const todo={on,coreId,space:s.id.split("/").pop(),change,version:this.doc?.version};
      const r=await exec("node",[appHome()+"/mods/ultra-archive/sync.mjs",JSON.stringify({todo})],{timeout:23000});
      const doc=JSON.parse(r.stdout);
      if(r.code!==0 || !Array.isArray(doc.items)) throw Error(doc.errors?.[0]?.message||"목록을 확인하지 못했습니다.");
      if(this.closed)return;
      this.doc=doc;
      this.remove=null;
      if(doc.conflict) throw Error("다른 화면에서 변경했습니다. 새 목록을 확인한 뒤 다시 시도하세요.");
      if(change?.op==="edit"||change?.op==="add"){
        this.edit=null;
        if(change.text===this.field.value()) this.field.set_value("");
      }
    });
  }
  save(cx){
    if(!this.doc || !this.field.value().trim())return;
    this.tasks(cx,{op:this.edit?"edit":"add",id:this.edit,text:this.field.value()});
  }
  todos(){
    const items=this.doc?.items??[], enabled=!this.busy;
    const t=theme(),nova=novaEnabled(),done=items.filter(x=>x.done).length;
    const shown=items.filter(x=>!nova || !x.done || !this.foldDone || x.id===this.edit || x.id===this.remove);
    const cards=shown.sort((a,b)=>Number(a.done)-Number(b.done)).map((item,i)=>
      row("task-"+i).child(nova ?
        button("done-"+i,item.done?"✓":"",(_,cx)=>this.tasks(cx,{op:"toggle",id:item.id}),item.done,enabled)
          .px(0).size(20).rounded_full().border_1().border_color(item.done?t.done:t.dim)
          .bg(item.done?t.done:t.surface).text_color(t.background).accessibility_label(item.done?"완료 취소":"완료로 표시")
        : button("done-"+i,item.done?"✓ 완료":"○ 할 일",
        (_,cx)=>this.tasks(cx,{op:"toggle",id:item.id}),item.done,enabled))
      .child(label(item.text).when(nova && item.done,el=>el.text_color(t.dim)))
      .child(button("edit-"+i,"수정",(_,cx)=>{this.edit=item.id;this.remove=null;this.field.set_value(item.text);this.field.focus();cx.notify();},false,enabled))
      .child(button("del-"+i,this.remove===item.id?"삭제 확인":"삭제",(_,cx)=>{
        if(this.remove===item.id)this.tasks(cx,{op:"remove",id:item.id});
        else{this.remove=item.id;cx.notify();}
      },this.remove===item.id,enabled&&!this.edit)));
    return [
      line().child(input(this.field))
        .when(!!this.edit||!!this.remove,e=>e.child(button("cancel","취소",(_,cx)=>{
          if(this.edit)this.field.set_value("");this.edit=null;this.remove=null;cx.notify();
        })))
        .child(button("save",this.edit?"저장":"추가",(_,cx)=>this.save(cx),true,enabled&&!!this.doc&&!!this.field.value().trim())),
      line().child(label("남은 할 일 "+(items.length-done)+"  ·  전체 "+items.length))
        .when(nova,el=>el.child(button("fold-done","완료 "+done+(this.foldDone?"  펼치기":"  접기"),(_,cx)=>{
          this.foldDone=!this.foldDone;cx.notify();
        },false,done>0)))
        .child(button("refresh","새로고침",(_,cx)=>this.tasks(cx),false,enabled)),
      list("tasks").children(cards.length?cards:[note(nova && done && this.foldDone?"남은 할 일이 없습니다.":this.doc?"등록된 할 일이 없습니다.":this.busy?"목록을 불러오고 있습니다.":"새로고침으로 다시 확인하세요.")]),
      note("이 스페이스가 있는 기기에 저장됩니다. 다른 화면의 변경 사항은 새로고침으로 확인하세요.")];
  }
  render(cx){
    const t=theme();
    const nova=novaEnabled();
    const icons={usage:"ui-chart-no-axes-combined",chat:"ui-messages-square",quota:"ui-chart-pie",splits:"ui-columns-2",notes:"file-text",prompts:"square-pen",identity:"pin",display:"settings",sessions:"clock",
      monitor:"monitor",dashboard:"layers",collab:"git-branch",prs:"git-compare",alerts:"server",menu:"layers",timeline:"clock",switcher:"layers",todo:"circle-check",launch:"terminal",preview:"monitor",extensions:"settings",worktree:"git-branch"};
    const content = this.view?this.view.render(cx):this.timeline?this.timeline.render():this.tool==="launch"?launcher(this,cx):this.tool==="preview"?preview(this):
      this.tool==="extensions"?extensions(this):this.tool==="todo"?this.todos():this.switcher();
    const compact=this.docked||this.tool==="menu";
    return v_flex().size_full().p(compact?9:17).gap(10).text_size(13).text_color(t.foreground).bg(t.popover)
      .when(nova&&!compact,el=>dialogBody(el,t))
      .track_focus(this.handle).on_key_down((e,cx)=>{
        if(this.docked)return;
        if(this.view?.keyDown?.(e,cx)){cx.stop_propagation();return;}
        if(e.key==="escape"){cx.stop_propagation();if(this.timeline?.selected)this.timeline.back(cx);else this.dismiss();return;}
        if(this.tool!=="switcher"||!["up","down"].includes(e.key))return;
        const n=this.agents().length;
        this.at=n?(this.at+(e.key==="up"?-1:1)+n)%n:0;
        cx.stop_propagation();cx.notify();
      })
      .when(!compact,el=>el.child(line().child(nova?dialogHeading(t,icons[this.tool],titles[this.tool]):div().font_semibold().text_size(17).child(titles[this.tool]))
        .child(label(["launch","switcher","timeline","splits","chat","quota","usage"].includes(this.tool)?"":"  "+device(this.on,DEVICE)+"  ·  "+(this.space?.name??"")))
        .child(button("dismiss","닫기",()=>this.dismiss()))))
      .children(content)
      .when(!!(this.busy||this.error||this.message),e=>e.child(div().flex_none().text_size(12)
        .text_color(this.error?t.ansi1:t.muted).child(this.error||(this.busy?"처리 중…":this.message))));
  }
}
