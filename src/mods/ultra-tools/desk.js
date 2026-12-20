import {div} from "gpui-kit";
import {InputState, TextareaState, Textarea, TextView} from "gpui-base";
import {appHome, exec, focused, run, setShared, shared, spaces, theme} from "herdr";
import {button, input, label, line, list, note, row} from "./ui.js";

const archive=()=>shared("ultra.archive.v1");
const localSpace=s=>s?.id?.split("/").pop();
const identity=(s,on)=>({space:localSpace(s),on,coreId:archive()?.machines?.[on??"@local"]?.coreId});
const valid=(s,on)=>s && spaces().some(x=>x.id===s.id && x.machine===on);
const readClipboardSafe=cx=>{
  if(typeof cx?.read_from_clipboard!=="function")return undefined;
  try{return cx.read_from_clipboard();}catch{return undefined;}
};
async function request(host,kind,context,change){
  const body={kind,space:context.space,on:context.on,coreId:context.coreId,
    ...(change?{change,version:context.version}:{})};
  const r=await exec("node",[appHome()+"/mods/ultra-tools/desk-store.mjs",JSON.stringify(body)],
    {timeout:23000});
  if(r.code!==0)throw Error((r.stderr??"").trim()||"Core 문서를 읽지 못했습니다.");
  const doc=JSON.parse(r.stdout);
  if(!Number.isSafeInteger(doc.version) || (kind==="notes"?typeof doc.text!=="string":!Array.isArray(doc.items)))
    throw Error("문서 응답 형식을 확인하세요.");
  return doc;
}
const textArea=(state,height)=>Textarea.new(state).h(height).w_full().p(10).rounded(8)
  .border_1().border_color(theme().border).bg(theme().background).text_color(theme().foreground).text_size(13);

export class Notes {
  constructor(host){
    this.host=host;this.cache=new Map();this.space=host.space;this.on=host.on;
    this.editor=TextareaState.new({placeholder:"이 프로젝트의 Markdown 메모",rows:12});
    this.editor.on("change",(_event,cx)=>{
      if(this.setting||this.host.closed||!this.current)return;
      this.current.draft=this.editor.value();this.current.dirty=true;this.current.seq++;
      this.current.conflict=false;
      if(this.current.coreId)setShared(this.draftKey(this.current),
        {text:this.current.draft,baseVersion:this.current.version,at:Date.now()});
      this.schedule(this.current,cx);cx.notify();
    });
  }
  key(s,on){return (on??"@local")+":"+localSpace(s);}
  draftKey(state){return "ultra.notes.draft.v1:"+state.coreId+":"+state.space;}
  start(cx){this.select(this.space,this.on,cx);}
  select(space,on,cx){
    if(!valid(space,on)){this.host.error="프로젝트와 기기 연결을 확인하세요.";return;}
    const key=this.key(space,on);
    if(this.current?.key===key)return;
    this.space=space;this.on=on;
    let state=this.cache.get(key);
    if(!state){
      state={...identity(space,on),key,version:undefined,draft:"",remote:"",dirty:false,seq:0};
      const saved=state.coreId&&shared(this.draftKey(state));
      if(saved && typeof saved.text==="string" && saved.text.length<=100000){
        state.draft=saved.text;state.dirty=true;state.restoreBase=saved.baseVersion;
      }
      this.cache.set(key,state);
    }
    this.current=state;this.setting=true;this.editor.set_value(state.draft);this.setting=false;
    this.host.error="";
    if(!state.loaded)this.load(state,cx);
    else if(state.dirty)this.schedule(state,cx);
  }
  load(state,cx){
    if(state.loading||this.host.closed)return;
    state.loading=true;
    cx.spawn(async cx=>{
      try{
        const doc=await request(this.host,"notes",state);
        if(this.host.closed)return;
        state.version=doc.version;state.remote=doc.text;state.loaded=true;
        if(!state.dirty){state.draft=doc.text;if(this.current===state){this.setting=true;this.editor.set_value(doc.text);this.setting=false;}}
        else if(state.draft!==doc.text){
          state.conflict=doc.version!==0&&doc.version!==state.restoreBase;
          if(!state.conflict)this.schedule(state,cx);
        }
        else {state.dirty=false;setShared(this.draftKey(state),null);}
      }catch(e){if(!this.host.closed)this.host.error=String(e.message??e);}
      finally{state.loading=false;if(!this.host.closed)cx.notify();}
    });
  }
  schedule(state,cx){
    const seq=state.seq;
    cx.spawn(async cx=>{
      await cx.sleep(950);
      if(this.host.closed||seq!==state.seq||!state.loaded||!state.dirty||state.conflict)return;
      await this.save(state,cx);
    });
  }
  async save(state,cx,override=false){
    if(state.saving||!state.loaded||this.host.closed)return;
    if(state.conflict&&!override)return;
    state.saving=true;
    const draft=state.draft,seq=state.seq;
    try{
      const doc=await request(this.host,"notes",state,{op:"save",text:draft});
      if(this.host.closed)return;
      state.version=doc.version;state.remote=doc.text;
      if(doc.conflict){state.conflict=true;this.host.error="다른 화면에서 메모가 변경됐습니다. 내 초안은 그대로 있습니다.";}
      else{
        state.dirty=state.draft!==draft;
        if(!state.dirty)setShared(this.draftKey(state),null);
        state.conflict=false;
        if(this.current===state)this.host.message="메모 저장됨";
      }
    }catch(e){if(!this.host.closed)this.host.error=String(e.message??e);}
    finally{
      state.saving=false;
      if(!this.host.closed){cx.notify();if(!state.conflict&&state.dirty&&state.seq!==seq)this.schedule(state,cx);}
    }
  }
  refresh(cx){
    const state=this.current;if(!state||state.loading)return;
    if(state.dirty){this.host.error="초안이 있습니다. 복사하거나 저장한 뒤 새로고침하세요.";cx.notify();return;}
    state.loaded=false;this.load(state,cx);
  }
  copy(cx){if(this.current){cx.write_to_clipboard(this.current.draft);this.host.message="메모 초안을 클립보드에 복사했습니다.";cx.notify();}}
  switchIfNeeded(cx){
    const id=focused()?.space;
    const next=id&&spaces().find(s=>s.id===id);
    if(!this.host.docked||!next||this.current?.key===this.key(next,next.machine)||this.pendingSwitch===id)return;
    this.pendingSwitch=id;
    cx.spawn(async cx=>{this.pendingSwitch=null;if(!this.host.closed)this.select(next,next.machine,cx);cx.notify();});
  }
  render(cx){
    this.switchIfNeeded(cx);
    const state=this.current,t=theme();
    const status=!state?"프로젝트를 선택하세요.":state.loading?"메모 불러오는 중…":state.conflict?
      "저장 충돌 · 다른 화면의 변경을 확인하세요.":state.saving?"저장 중…":state.dirty?"자동 저장 대기 중":"저장됨";
    const blocks=[
      line().child(label(this.host.docked?(this.space?.name??"프로젝트"):(this.space?.name??"프로젝트")+" · Markdown 메모")
        .font_semibold()).child(note(status).text_color(state?.conflict?t.ansi1:t.muted)),
      this.host.docked ? Textarea.new(this.editor).w_full().flex_1().min_h(96).p(8).rounded(8)
        .border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(12)
        : textArea(this.editor,380),
      line().w_full().flex_wrap().child(button("note-save",this.host.docked?"저장":"지금 저장",(_,cx)=>this.save(this.current,cx),true,
        !!state?.loaded&&!!state?.dirty&&!state?.saving&&!state?.conflict))
        .child(button("note-copy",this.host.docked?"복사":"초안 복사",(_,cx)=>this.copy(cx),false,!!state))
        .child(button("note-refresh","새로고침",(_,cx)=>this.refresh(cx),false,!!state&&!state.loading))
    ];
    if(state?.conflict)blocks.push(
      note("다른 화면의 메모와 충돌했습니다. 내 초안은 보존됩니다."),
      TextView.markdown("note-conflict",state.remote||"(원격 메모가 비어 있습니다)")
        .raw_html(false).on_link_click(()=>{}).selectable(true).scrollable(true).h(90),
      line().child(button("note-override","내 초안으로 저장",(_,cx)=>this.save(state,cx,true),false,!state.saving))
        .child(button("note-use-remote","원격 내용 사용",(_,cx)=>{
          state.draft=state.remote;state.dirty=false;state.conflict=false;state.seq++;
          setShared(this.draftKey(state),null);
          this.setting=true;this.editor.set_value(state.remote);this.setting=false;this.host.error="";cx.notify();
        },false,!state.saving)));
    return blocks;
  }
  close(){this.editor.release();}
}

export class Prompts {
  constructor(host){
    this.host=host;this.space=host.space;this.on=host.on;
    this.title=InputState.new({placeholder:"버튼 이름"});
    this.text=TextareaState.new({placeholder:"에이전트에게 전달할 지시문",rows:5});
    this.scope="common";this.agent="All";this.runtime=host.runtime??"Codex";
    this.selected=null;this.items=[];this.page=0;this.snapshot={title:"",text:"",scope:"common",agent:"All"};
    this.forms=new Map();
    this.title.on("change",(_,cx)=>cx.notify());
    this.text.on("change",(_,cx)=>cx.notify());
    host.field.on("change",(_,cx)=>{this.page=0;cx.notify();});
  }
  start(cx){this.reload(cx);}
  context(){return identity(this.space,this.on);}
  reload(cx){
    if(this.host.busy)return;
    const target=this.context();
    this.host.job(cx,async()=>{
      if(!valid(this.space,this.on)||!target.coreId)throw Error("프로젝트와 기기 연결을 확인하세요.");
      const doc=await request(this.host,"prompts",target);
      if(this.host.closed)return;
      this.version=doc.version;this.items=doc.items;
      this.host.message="프롬프트 "+doc.items.length+"개";
    });
  }
  change(cx,change){
    if(this.host.busy||this.version===undefined)return;
    const target={...this.context(),version:this.version};
    this.host.job(cx,async()=>{
      if(!valid(this.space,this.on)||target.coreId!==this.context().coreId)throw Error("프로젝트나 기기 연결이 바뀌었습니다.");
      const doc=await request(this.host,"prompts",target,change);
      if(this.host.closed)return;
      this.version=doc.version;this.items=doc.items;
      if(doc.conflict)throw Error("다른 화면에서 목록을 변경했습니다. 입력 내용은 보존됐습니다. 목록을 확인한 뒤 다시 저장하세요.");
      if(change.op==="add"||change.op==="edit")this.reset(cx,true);
      if(change.op==="remove")this.selected=null;
    });
  }
  dirty(){return this.title.value()!==this.snapshot.title||this.text.value()!==this.snapshot.text||
    this.scope!==this.snapshot.scope||this.agent!==this.snapshot.agent;}
  reset(cx,force=false){
    if(!force&&this.dirty()){this.pendingChoice="new";this.host.error="작성 중인 프롬프트가 있습니다. 초안을 확인하거나 버리기를 누르세요.";cx.notify();return;}
    this.selected=null;this.title.set_value("");this.text.set_value("");this.scope="common";this.agent="All";
    this.snapshot={title:"",text:"",scope:"common",agent:"All"};this.pendingChoice=null;this.host.error="";cx.notify();
  }
  choose(item,cx,force=false){
    if(!force&&this.selected!==item.id&&this.dirty()){
      this.pendingChoice=item.id;this.host.error="작성 중인 프롬프트가 있습니다. 초안을 확인하거나 버리기를 누르세요.";cx.notify();return;
    }
    this.selected=item.id;this.title.set_value(item.title);this.text.set_value(item.text);
    this.scope=item.scope;this.agent=item.agent;this.snapshot={title:item.title,text:item.text,scope:item.scope,agent:item.agent};
    this.pendingChoice=null;this.host.error="";cx.notify();
  }
  save(cx){
    const change={op:this.selected?"edit":"add",id:this.selected,title:this.title.value(),text:this.text.value(),
      scope:this.scope,agent:this.agent};
    this.change(cx,change);
  }
  visible(){
    const space=localSpace(this.space);
    const query=this.host.field.value().toLowerCase().trim();
    return this.items.filter(x=>(x.scope==="common"||x.space===space) &&
      (this.runtime==="All"||x.agent==="All"||x.agent===this.runtime) &&
      (!query||(x.title+" "+x.text+" "+x.agent).toLowerCase().includes(query)))
      .sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.order-b.order||a.title.localeCompare(b.title));
  }
  copy(cx){
    const text=this.text.value();if(!text.trim())return;
    this.previousClipboard=readClipboardSafe(cx);cx.write_to_clipboard(text);
    this.host.error="";
    this.host.message=typeof this.previousClipboard==="string"
      ?"클립보드에 복사했습니다. 기존 클립보드는 복원 버튼으로 되돌릴 수 있습니다."
      :"클립보드에 복사했습니다.";
    cx.notify();
  }
  paste(cx){
    const text=this.text.value().replace(/[\r\n]+/g," ").trim();
    const terminal=this.host.terminal;
    if(!text||!terminal||focused()?.terminal!==terminal){
      this.host.error="대상 터미널이 바뀌었습니다. 다시 열고 현재 입력창을 확인하세요.";cx.notify();return;
    }
    this.previousClipboard=readClipboardSafe(cx);cx.write_to_clipboard(text);
    try{
      if(this.host.docked)run("pane.focus",{terminal});
      run("terminal.paste");
      this.host.error="";
      this.host.message="현재 커서에 붙여넣었습니다. 기존 입력 초안은 유지되며 전송하지 않았습니다.";
    }catch(e){this.host.error=String(e.message??e);}
    cx.notify();
  }
  restoreClipboard(cx){
    if(typeof this.previousClipboard!=="string")return;
    cx.write_to_clipboard(this.previousClipboard);this.previousClipboard=undefined;
    this.host.message="이전 클립보드를 복원했습니다.";cx.notify();
  }
  switchIfNeeded(cx){
    const id=focused()?.space;
    const next=id&&spaces().find(s=>s.id===id);
    if(!this.host.docked||!next||this.space?.id===next.id||this.pendingSwitch===id)return;
    this.pendingSwitch=id;
    cx.spawn(async cx=>{
      this.pendingSwitch=null;if(this.host.closed)return;
      const old=identity(this.space,this.on),fresh=identity(next,next.machine);
      this.forms.set(old.coreId+":"+old.space,{selected:this.selected,title:this.title.value(),text:this.text.value(),
        scope:this.scope,agent:this.agent,snapshot:this.snapshot});
      this.space=next;this.on=next.machine;this.page=0;
      const form=this.forms.get(fresh.coreId+":"+fresh.space);
      this.selected=form?.selected??null;this.title.set_value(form?.title??"");this.text.set_value(form?.text??"");
      this.scope=form?.scope??"common";this.agent=form?.agent??"All";
      this.snapshot=form?.snapshot??{title:"",text:"",scope:"common",agent:"All"};
      this.pendingChoice=null;
      if(old.coreId!==fresh.coreId){this.version=undefined;this.items=[];this.reload(cx);}
      cx.notify();
    });
  }
  render(cx){
    this.switchIfNeeded(cx);
    const shown=this.visible(),start=this.page*12;
    if(start>=shown.length&&this.page>0)this.page=Math.max(0,Math.ceil(shown.length/12)-1);
    const cards=shown.slice(this.page*12,this.page*12+12).map((item,i)=>
      row("prompt-"+i,this.selected===item.id).cursor_pointer().on_click((_,cx)=>this.choose(item,cx))
        .child(div().w(20).child(item.favorite?"★":"☆"))
        .child(label(item.title+" · "+(item.scope==="common"?"공통":"이 프로젝트")+" · "+item.agent))
        .child(button("fav-"+i,item.favorite?"즐겨찾기 해제":"즐겨찾기",(_,cx)=>this.change(cx,{op:"favorite",id:item.id}),false,!this.host.busy))
        .child(button("up-"+i,"↑",(_,cx)=>this.change(cx,{op:"move",id:item.id,by:-1}),false,!this.host.busy))
        .child(button("down-"+i,"↓",(_,cx)=>this.change(cx,{op:"move",id:item.id,by:1}),false,!this.host.busy)));
    return [
      line().child(input(this.host.field)).child(button("prompts-refresh","새로고침",(_,cx)=>this.reload(cx),false,!this.host.busy)),
      line().w_full().flex_wrap().child(note("표시 대상"))
        .children(["All","Codex","Claude","Antigravity","Grok","OmO","Hermes"].map(agent=>
          button("filter-"+agent,agent==="All"?"전체":agent,(_,cx)=>{
            this.runtime=agent;this.page=0;cx.notify();
          },this.runtime===agent))),
      list("prompts-"+this.page).children(cards.length?cards:[note(this.host.busy?"불러오는 중…":"저장된 프롬프트가 없습니다.")]),
      line().child(note(shown.length+"개"))
        .child(button("prompts-prev","이전",(_,cx)=>{this.page--;cx.notify();},false,this.page>0))
        .child(button("prompts-next","다음",(_,cx)=>{this.page++;cx.notify();},false,(this.page+1)*12<shown.length)),
      line().child(input(this.title)).child(button("prompt-new","새로 작성",(_,cx)=>this.reset(cx))),
      ...(this.pendingChoice ? [line().child(note("작성 중인 내용이 있습니다. 먼저 저장하거나 초안을 버리세요."))
        .child(button("prompt-discard","초안 버리고 이동",(_,cx)=>{
          const destination=this.pendingChoice;
          if(destination==="new")this.reset(cx,true);
          else{const item=this.items.find(x=>x.id===destination);if(item)this.choose(item,cx,true);}
        }))] : []),
      line().w_full().flex_wrap().children([["common","공통"],["space","이 프로젝트"]].map(([key,title])=>
        button("scope-"+key,title,(_,cx)=>{this.scope=key;cx.notify();},this.scope===key))),
      line().w_full().flex_wrap().child(note("적용 에이전트"))
        .children(["All","Codex","Claude","Antigravity","Grok","OmO","Hermes"].map(agent=>
          button("agent-"+agent,agent==="All"?"전체":agent,(_,cx)=>{this.agent=agent;cx.notify();},this.agent===agent))),
      textArea(this.text,115),
      line().child(button("prompt-save",this.selected?"수정 저장":"추가",(_,cx)=>this.save(cx),true,
        !this.host.busy&&!!this.title.value().trim()&&!!this.text.value().trim()))
        .child(button("prompt-delete","삭제",(_,cx)=>{
          if(this.confirmDelete===this.selected){this.change(cx,{op:"remove",id:this.selected});this.confirmDelete=null;}
          else{this.confirmDelete=this.selected;cx.notify();}
        },false,!!this.selected&&!this.host.busy))
        .child(button("prompt-copy","복사",(_,cx)=>this.copy(cx),false,!!this.text.value().trim()))
        .child(button("prompt-paste","입력창에 넣기",(_,cx)=>this.paste(cx),false,!!this.text.value().trim()))
        .when(typeof this.previousClipboard==="string",el=>el.child(
          button("prompt-restore","클립보드 복원",(_,cx)=>this.restoreClipboard(cx)))) ,
      note(this.confirmDelete?"삭제 버튼을 한 번 더 누르면 삭제됩니다.":"입력창에 넣기는 현재 커서에 붙여넣고 전송하지 않습니다. 기존 초안이 있으면 이어 붙습니다.")
    ];
  }
  close(){this.title.release();this.text.release();}
}
