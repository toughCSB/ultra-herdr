import {div} from "gpui-kit";
import {ScrollHandle, TextView, v_flex} from "gpui-base";
import {appHome, openOverlay, readTextFile, setShared, shared, terminals, theme} from "herdr";
import {button, label, line, list, note} from "./ui.js";
import {mergeThreads, threadsFromCollab, threadsFromRay} from "./chat-model.mjs";
import {readHcThreads} from "./hc-threads.js";

const COLLAB_KEY = "ultra.collab.v1";
const PAGE=12;
const time=ms=>{
  if(!ms)return "시간 미상";
  const d=new Date(ms),two=x=>String(x).padStart(2,"0");
  return (d.getMonth()+1)+"/"+d.getDate()+"  "+two(d.getHours())+":"+two(d.getMinutes());
};
const safeMarkdown = value => String(value || "").replace(/!\[/g, "! [");

function oldRequests() {
  try {
    const data = JSON.parse(localStorage.getItem(COLLAB_KEY) || "[]");
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

export class Chat {
  constructor(host) {
    this.host = host;
    this.page=0;
    this.threads = [];
    this.open = null;
    this.loading = false;
    this.issue = "";
    this.scroll = ScrollHandle.new();
  }
  start(cx) {
    this.since=shared("ultra.chat.since")??Date.now();
    if(shared("ultra.chat.since")==null&&!shared("names.hidden"))setShared("ultra.chat.since",this.since);
    this.refresh(cx);
  }
  close() { this.scroll.release(); }
  unread(seen=shared("ultra.chat.read") || {}) {
    return this.threads.reduce((sum,thread)=>sum+thread.messages.filter(m=>
      m.kind==="message" && !m.outgoing && m.at>Math.max(this.since,seen[thread.key] || 0)).length,0);
  }
  badge(seen) {
    const count=this.unread(seen);
    if (shared("ultra.chat.unread")!==count) setShared("ultra.chat.unread",count);
  }
  markRead(thread) {
    const read=shared("ultra.chat.read") || {};
    const next={...read,[thread.key]:Math.max(Date.now(),thread.last)};
    if ((read[thread.key] || 0)<thread.last) {
      setShared("ultra.chat.read",next);
    }
    this.badge(next);
  }
  refresh(cx) {
    if (this.loading || this.host.closed || shared("names.hidden")) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async cx => {
      let ray = [], hc = [], issue = "";
      try {
        const text = await readTextFile(appHome() + "/ray-chat/log.json");
        if (text) ray = threadsFromRay(JSON.parse(text));
      } catch {
        issue = "Ray 대화 기록을 읽을 수 없습니다. 이 기기의 Ray watcher와 log.json을 확인하세요.";
      }
      try {
        const found=await readHcThreads();
        hc=threadsFromRay(found);
        if(found.missing)issue="기록을 확인할 수 없는 세션 "+found.missing+"개";
      }
      catch { issue = "hc 대화 기록을 읽지 못했습니다. 새로고침으로 다시 시도하세요."; }
      if (this.host.closed) return;
      if(shared("names.hidden")){this.loading=false;return;}
      this.threads = mergeThreads(ray, threadsFromCollab(oldRequests()), hc);
      if (this.open && !this.threads.some(t => t.key === this.open)) this.open = null;
      this.issue = issue;
      this.loading = false;
      if (this.open) this.markRead(this.threads.find(t=>t.key===this.open));
      else this.badge();
      cx.notify();
    });
  }
  openRequest() {
    openOverlay({mod:"ultra-tools",kind:"dialog",width:820,height:690,
      props:{tool:"collab",terminal:this.host.docked?undefined:this.host.terminal,space:this.host.docked?undefined:this.host.space?.id}});
  }
  viewThread(thread,cx) {
    this.open = thread.key;
    this.page=0;
    this.markRead(thread);
    this.scroll.scroll_to_item(Math.min(PAGE,thread.messages.length)-1);
    cx.notify();
  }
  message(item,i,cx) {
    const t=theme(), event=item.kind!=="message";
    const heading=(event ? (item.what || "상태") : item.from+(item.to ? " → "+item.to : ""));
    return v_flex().id("chat-message-"+i).flex_none().gap(6).p(11).rounded(8)
      .bg(event?t.background:t.surface).border_1().border_color(t.border)
      .child(line().child(label(heading).font_semibold().text_color(event?t.muted:t.accent))
        .child(note(time(item.at)))
        .when(!!item.text,e=>e.child(button("chat-copy-"+i,"복사",(_,cx)=>{
          cx.write_to_clipboard(item.text);this.host.message="대화 내용을 복사했습니다.";cx.notify();
        }))))
      .when(!!item.text,e=>e.child(TextView.markdown("chat-body-"+i,safeMarkdown(item.text))
        .raw_html(false).on_link_click(()=>{}).selectable(true).scrollable(false)))
      .when(!item.text,e=>e.child(note(item.what || "상태 변경")));
  }
  render(cx) {
    const t=theme();
    if (shared("names.hidden")) return [note("이름 가리기를 해제한 뒤 대화를 확인해 주세요.")];
    const heading=line().when(this.host.docked,e=>e.child(div().font_semibold().text_size(16).child("대화")))
      .child(div().flex_1())
      .child(button("chat-refresh","새로고침",(_,cx)=>this.refresh(cx),false,!this.loading))
      .child(button("chat-request","질문 · 위임",()=>this.openRequest()));
    const read=shared("ultra.chat.read")||{};
    const thread=this.threads.find(g=>g.key===this.open);
    if (!thread) return [heading,
      note(this.loading?"에이전트 기록을 읽는 중…":"대화 "+this.threads.length+"개  ·  미확인 "+this.unread()+"건"),
      list("chat-threads").children(this.threads.map((g,i)=>
        v_flex().id("chat-thread-"+i).flex_none().gap(5).p(10).rounded(8)
          .bg(t.surface).border_1().border_color(t.border).cursor_pointer()
          .on_click((_,cx)=>this.viewThread(g,cx))
          .child(line().child(label(g.title).font_semibold()).child(note(time(g.last))))
          .child(note("참여 "+g.members.length+"개  ·  기록 "+g.messages.length+"건").tooltip(g.members.map(m=>m.label).join(" · ")))
          .child(line().child(note(g.source==="hc"?"에이전트 간 기록":"Ultra 협업")).child(div().flex_1())
            .child(note(g.messages.some(m=>m.kind==="message"&&!m.outgoing&&m.at>Math.max(this.since,read[g.key]||0))?"● 새 메시지":"열기  ›").text_color(t.solid)))))
        .when(!this.loading&&!this.threads.length,e=>e.child(note("아직 대화가 없습니다. 질문 · 위임으로 시작하세요."))),
      ...(this.issue?[note(this.issue)]:[])];
    const addresses=new Set(terminals().filter(x=>x.state==="live").map(x=>x.address));
    const active=thread.members.some(m=>addresses.has(m.address));
    const pages=Math.ceil(thread.messages.length/PAGE);
    this.page=Math.min(this.page,pages-1);
    const end=thread.messages.length-PAGE*this.page;
    const shown=thread.messages.slice(Math.max(0,end-PAGE),end);
    return [heading,
      line().child(button("chat-back","← 목록",(_,cx)=>{this.open=null;cx.notify();}))
        .child(label(thread.title).font_semibold()),
      line().children(thread.members.slice(0,2).map((m,i)=>
        label(m.label).id("chat-member-"+i).px(8).py(4).rounded(12).bg(t.selected)
          .text_color(t.foreground))).when(thread.members.length>2,e=>e.child(note("+"+(thread.members.length-2))
            .tooltip(thread.members.slice(2).map(m=>m.label).join(" · ")))),
      note(thread.messages.length+"건 · "+(active?"참여자 실행 중":"현재 실행 중인 참여자 없음")),
      list("chat-messages").track_scroll(this.scroll)
        .children(shown.map((m,i)=>this.message(m,end-shown.length+i,cx))),
      line().when(pages>1,e=>e
          .child(button("chat-prev","이전",(_,ctx)=>{this.page++;this.scroll.scroll_to_item(0);ctx.notify();},false,this.page+1<pages))
          .child(note((pages-this.page)+" / "+pages))
          .child(button("chat-next","다음",(_,ctx)=>{this.page--;this.scroll.scroll_to_item(0);ctx.notify();},false,this.page>0)))
        .when(pages===1,e=>e.child(note(active?"참여 중":"대화 종료 또는 연결 해제")))
        .child(div().flex_1())
        .child(button("chat-latest","최신으로",(_,cx)=>{
          this.page=0;this.scroll.scroll_to_item(Math.min(PAGE,thread.messages.length)-1);cx.notify();
        }))];
  }
}
