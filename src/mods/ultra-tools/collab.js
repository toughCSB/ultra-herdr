import {div} from "gpui-kit";
import {hc, theme} from "herdr";
import {queryHost, visibleSessions} from "./timeline.js";
import {button, input, label, line, list, note, row} from "./ui.js";

const modes=["질문","코드 검토","다른 의견","작업 위임"];
const STORE="ultra.collab.v1";
const id=()=>Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);
const same=(a,b)=>a?.address===b?.address && a?.pane===b?.pane &&
  a?.core===b?.core && a?.query?.created===b?.query?.created && a?.query?.app===b?.query?.app;

function history() {
  try {
    const data=JSON.parse(localStorage.getItem(STORE)||"[]");
    return Array.isArray(data)?data.filter(x=>x&&typeof x.id==="string"&&typeof x.target==="string").slice(0,80):[];
  } catch {return [];}
}
function save(rows) {
  localStorage.setItem(STORE,JSON.stringify(rows.slice(0,80)));
}
export function collabMessage(source,text,requestId) {
  const name=source.project+" · "+source.agent+" · "+source.machine;
  return "[Ultra 협업 요청 "+requestId+"]\n요청 세션 "+name+"\n\n"+text;
}

export class Collab {
  constructor(host) {
    this.host=host;
    this.mode=modes[0];this.target=null;
    this.confirm=null;
    this.rows=[];
    this.error="";
    this.page=0;
  }
  start(cx) {this.rows=history();cx.notify();}
  candidates() {
    const current=visibleSessions(this.host,"current")[0];
    const all=visibleSessions(this.host,"all");
    return {current,targets:all.filter(s=>s.address!==current?.address)};
  }
  choose(target,cx) {
    if(this.host.busy)return;
    this.target=target;this.confirm=null;this.error="";
    cx.notify();
  }
  submit(cx) {this.prepare(cx);}
  prepare(cx) {
    const text=this.host.field.value().trim(),{current,targets}=this.candidates();
    if(!current) {this.error="요청을 보낼 현재 에이전트 세션을 확인할 수 없습니다.";cx.notify();return;}
    if(!this.target || !targets.some(s=>same(s,this.target))) {
      this.error="받을 에이전트를 다시 선택해 주세요.";cx.notify();return;
    }
    if(!text || text.length>3000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(text)) {
      this.error="전달할 내용을 입력해 주세요. 최대 3,000자이며 제어 문자는 사용할 수 없습니다.";
      cx.notify();return;
    }
    this.confirm={source:current,target:this.target,text,mode:this.mode,id:id()};
    this.error="";cx.notify();
  }
  send(cx) {
    const snapshot=this.confirm,{current,targets}=this.candidates();
    if(!snapshot || this.host.field.value().trim()!==snapshot.text ||
        !same(snapshot.source,current) || !targets.some(s=>same(s,snapshot.target))) {
      this.confirm=null;this.error="세션 또는 내용이 변경되었습니다. 다시 확인해 주세요.";cx.notify();return;
    }
    this.host.job(cx,async()=>{
      const prefix=snapshot.mode==="작업 위임"?"작업 위임 · 요청한 범위에서만 진행해 주세요.":snapshot.mode+" · 변경 없이 의견만 답해 주세요.";
      const body=collabMessage(snapshot.source,prefix+"\n"+snapshot.text,snapshot.id);
      // hc send itself waits for a person's unfinished draft. Never force a send.
      const result=await hc(["send","--json",snapshot.target.address,body]);
      if(result.code!==0) throw Error("전달하지 못했습니다. 대상 세션과 입력 중인 내용을 확인해 주세요.");
      if(this.host.closed)return;
      const record={id:snapshot.id,at:Date.now(),source:snapshot.source.address,
        target:snapshot.target.address,project:snapshot.target.project,agent:snapshot.target.agent,
        machine:snapshot.target.machine,text:snapshot.text,status:"전달됨 · 답변 미확인",reply:""};
      this.rows=[record,...this.rows].slice(0,80);
      try {save(this.rows);} catch {this.error="전달됐지만 이 기기에 내역을 저장하지 못했습니다.";}
      this.confirm=null;
      if(this.host.field.value().trim()===snapshot.text)this.host.field.set_value("");
    });
  }
  check(record,cx) {
    const target=visibleSessions(this.host,"all").find(s=>s.address===record.target);
    if(!target) {this.error="대상 세션이 보이지 않습니다. 프로젝트와 연결 상태를 확인하세요.";cx.notify();return;}
    this.host.job(cx,async()=>{
      const data=await queryHost([target],60);
      const result=data[target.query.id];
      if(!Array.isArray(result?.rows)) throw Error(result?.error||"대화 기록을 읽지 못했습니다.");
      const match=result.rows.find(r=>r.prompt?.includes("[Ultra 협업 요청 "+record.id+"]"));
      if(!match) throw Error("최근 기록에서 이 전달 건을 찾지 못했습니다. 대상 세션을 확인하세요.");
      const detail=await queryHost([target],1,{sid:result.sid,key:match.key});
      const item=detail[target.query.id]?.rows?.[0];
      if(detail[target.query.id]?.sid!==result.sid || item?.key!==match.key ||
          !item?.prompt?.includes("[Ultra 협업 요청 "+record.id+"]"))
        throw Error("답변을 조회하는 동안 대화가 바뀌었습니다. 다시 시도하세요.");
      if(this.host.closed)return;
      const updated={...record,status:item.status==="done"?"답변 확인":"작업 중 · 답변 미완료",
        reply:item.reply||"",checked:Date.now()};
      this.rows=this.rows.map(r=>r.id===record.id?updated:r);
      try {save(this.rows);} catch {this.error="답변은 표시했지만 내역 저장에 실패했습니다.";}
    });
  }
  render(cx) {
    const v=this.host,t=theme(),{current,targets}=this.candidates();
    const shown=targets.slice(this.page*10,(this.page+1)*10);
    return [
      note(current?"보내는 세션  "+current.machine+" · "+current.project+" · "+current.agent:
        "현재 열린 에이전트 세션에서 이 도구를 사용해 주세요."),
      line().children(modes.map((mode,i)=>button("collab-kind-"+i,mode,(_,ctx)=>{
        this.mode=mode;this.confirm=null;ctx.notify();
      },this.mode===mode,!v.busy))),
      line().child(input(v.field))
        .child(button("collab-prepare","요청 확인",(_,cx)=>this.prepare(cx),true,!v.busy&&!!current)),
      line().child(label("받을 에이전트를 선택하세요. 입력 중인 내용이 있는 세션에는 자동으로 전달하지 않습니다."))
        .child(button("collab-prev","이전",(_,cx)=>{this.page--;cx.notify();},false,this.page>0))
        .child(note(String(this.page+1)))
        .child(button("collab-next","다음",(_,cx)=>{this.page++;cx.notify();},false,(this.page+1)*10<targets.length)),
      list("collab-targets").children(shown.map((s,i)=>
        row("collab-target-"+i,same(s,this.target)).h(36).cursor_pointer()
          .on_click((_,cx)=>this.choose(s,cx))
          .child(label(s.machine+" · "+s.project+" · "+s.agent+" · "+(s.tab||s.query.id)))))
        .when(!targets.length,el=>el.child(note("전달 가능한 다른 에이전트 세션이 없습니다."))),
      ...(this.confirm ? [
        line().p(9).rounded(7).bg(t.selected).child(label(
          this.confirm.mode+" 확인  "+this.confirm.target.machine+" · "+this.confirm.target.project+" · "+
          this.confirm.target.agent+"  ·  "+this.confirm.text.slice(0,180)))
          .child(button("collab-cancel","취소",(_,cx)=>{this.confirm=null;cx.notify();}))
          .child(button("collab-send","이 세션에 전달",(_,cx)=>this.send(cx),true,!v.busy))
      ]:[]),
      line().child(label("전달 내역  "+this.rows.length+"건  ·  답변은 원하는 때 조회합니다.")),
      list("collab-history").children(this.rows.slice(0,30).map((r,i)=>
        row("collab-record-"+i).h(51).child(label(r.machine+" · "+r.project+" · "+r.agent+
          "  "+new Date(r.at).toLocaleString()+"  "+r.text.slice(0,80)))
          .child(note(r.status).w(135))
          .child(button("collab-check-"+i,"답변 조회",(_,cx)=>this.check(r,cx),false,!v.busy))
          .when(!!r.reply,e=>e.child(div().w(120).truncate().text_color(t.done).child(r.reply)))))
        .when(!this.rows.length,el=>el.child(note("아직 이 기기에서 보낸 협업 요청이 없습니다."))),
      ...(this.error?[note(this.error).text_color(t.ansi1)]:[])
    ];
  }
}
