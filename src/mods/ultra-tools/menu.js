import {launchFolder,pinId} from "./project-identity.js";
import {favorites,projectPins,updateFavorite,updateProjectPin} from "./project-favorites.js";
import {div,svg} from "gpui-kit";
import {checking,exec,focused,openOverlay,panes,props,run,spaces,terminals,theme} from "herdr";
import {button,input,line,list,note,row} from "./ui.js";

// Lucide outline assets live once in the chrome mod.
export const menuIcons={
  "copy":"ui-copy",
  "paste":"ui-clipboard-paste",
  "select-all":"ui-scan",
  "search":"search",
  "right-click":"ui-mouse-pointer-click",
  "split-right":"ui-columns-2",
  "split-down":"ui-rows-2",
  "zoom":"ui-maximize-2",
  "rename-pane":"ui-pencil",
  "close-pane":"ui-circle-x",
  "park":"ui-undo-2",
  "new-tab":"ui-square-plus",
  "rename-tab":"ui-pencil",
  "move-tab-left":"ui-arrow-left",
  "move-tab-right":"ui-arrow-right",
  "close-tab":"ui-circle-x",
  "rename-space":"ui-pencil",
  "pin-space":"pin",
  "unpin-space":"pin-off",
  "favorite-space":"favorite",
  "unfavorite-space":"favorite-on",
  "note":"ui-notebook-pen",
  "notes":"ui-notebook-pen",
  "sessions":"ui-file-clock",
  "identity":"ui-palette",
  "worktree-new":"ui-git-branch-plus",
  "worktree-open":"git-branch",
  "worktree-remove":"ui-git-branch-minus",
  "archive-note":"ui-clipboard-pen",
  "archive-save":"ui-archive",
  "close-space":"ui-circle-x",
  "folder":"ui-folder-open",
  "new-space":"folder-plus",
  "archive":"ui-inbox",
  "monitor":"ui-monitor-cog",
  "dashboard":"ui-layout-dashboard",
  "prompts":"ui-messages-square",
};
function commandIcon(item,t){
  const icon=item.id==="zoom"&&item.unzoom?"ui-minimize-2":menuIcons[item.id];
  return svg("mods/ultra-chrome/"+icon+".svg").size(19).flex_none()
    .text_color(item.danger?t.blocked:item.id==="unfavorite-space"?t.ansi3:t.foreground);
}
const targetOf = p => p?.target ?? {};
const allPanes = () => panes();
const findPane = id => allPanes().find(item => item.pane === id);
const findTab = id => spaces().flatMap(space => (space.tabs ?? []).map(tab => ({...tab,space:space.id}))).find(tab => tab.id === id);
const findSpace = id => spaces().find(space => space.id === id);
const folderOf = space => {
  if (!space) return "";
  const tabs = new Set((space.tabs ?? []).map(tab => tab.id));
  return space.folder || allPanes().find(pane => tabs.has(pane.tab) && pane.cwd)?.cwd || "";
};
const safe = value => typeof value === "string" ? value : "";
const kindName = {pane:"페인",tab:"탭",space:"프로젝트"};
const closeCommand = {pane:"pane.close",tab:"tab.close",space:"space.close"};
const closeArgs = (kind,id) => kind === "pane" ? {pane:id} : {id,confirmed:true};
const terminalCounts = (kind,id) => {
  const matching = kind === "pane" ? allPanes().filter(p => p.pane === id)
    : kind === "tab" ? allPanes().filter(p => p.tab === id)
    : allPanes().filter(p => (findSpace(id)?.tabs ?? []).some(tab => tab.id === p.tab));
  return matching.filter(p => p.terminal).length;
};
export function openCloseConfirmation(kind,id) {
  if (!closeCommand[kind] || !id) return false;
  openOverlay({mod:"ultra-tools",kind:"dialog",width:490,height:310,
    props:{tool:"menu",confirm:{kind,id}}});
  return true;
}
export function menuTarget(p,focus=focused()) {
  const target=targetOf(p);
  if (p?.tab === "pane" || target.pane) {
    const pane=findPane(target.pane ?? focus?.pane);
    return {scope:"pane",pane:pane?.pane ?? null,terminal:target.terminal ?? pane?.terminal ?? focus?.terminal ?? null,
      tab:pane?.tab ?? focus?.tab ?? null};
  }
  if (p?.tab === "tab") return {scope:"tab",tab:target.id ?? focus?.tab ?? null};
  if (p?.tab === "space") return {scope:"space",space:target.id ?? target.space ?? focus?.space ?? null};
  if (p?.tab === "global") return {scope:"global"};
  const pane=findPane(focus?.pane);
  return pane ? {scope:"pane",pane:pane.pane,terminal:pane.terminal,tab:pane.tab} :
    focus?.tab ? {scope:"tab",tab:focus.tab} : focus?.space ? {scope:"space",space:focus.space} : {scope:"global"};
}
const rowDef = (id,name,action,options={}) => ({id,name,action,...options});
export function menuItems(target,git=null) {
  const pane=target.pane && findPane(target.pane);
  const tab=target.tab && findTab(target.tab);
  const space=findSpace(target.space ?? tab?.space ?? findTab(pane?.tab)?.space);
  const terminal=terminals().find(item => item.address === target.terminal);
  const parent=terminal?.parent && terminals().find(item => item.address === terminal.parent);
  const result=[];
  if (target.scope === "pane" && target.terminal) {
    if (pane) {
      result.push(rowDef("copy","복사",["terminal.copy",{}]));
      result.push(rowDef("paste","붙여넣기",["terminal.paste",{}]));
    }
    result.push(rowDef("select-all","전체 선택",["terminal.select_all",{terminal:target.terminal}]));
    if (pane) result.push(rowDef("search","터미널 내용 검색",["terminal.search",{}]));
    if (terminal) result.push(rowDef("right-click",terminal.labels?.["herdr.right-click"] === "program" ?
      "우클릭을 Herdr 메뉴로 전환" : "우클릭을 실행 프로그램으로 전달",
      ["terminal.right_click",{terminal:target.terminal,to:terminal.labels?.["herdr.right-click"] === "program" ? "menu" : "program"}]));
  }
  if (pane) {
    result.push(rowDef("split-right","오른쪽에 분할",["pane.split",{pane:pane.pane,direction:"right"}]));
    result.push(rowDef("split-down","아래에 분할",["pane.split",{pane:pane.pane,direction:"down"}]));
    result.push(rowDef("zoom",pane.zoomed?"분할 화면으로 돌아가기":"이 페인 확대",["pane.zoom",{pane:pane.pane}],{unzoom:pane.zoomed}));
    result.push(rowDef("rename-pane","페인 이름 변경",["pane.rename",{pane:pane.pane}],{rename:true}));
    result.push(rowDef("close-pane","페인 닫기",["pane.close",{pane:pane.pane}],{danger:true,kind:"pane",identity:pane.pane}));
  }
  if (parent && pane?.terminal) result.push(rowDef("park","상위 에이전트로 돌려보내기",["terminal.park",{terminal:pane.terminal}],{danger:true,park:true}));
  if (target.scope === "tab" && tab) {
    result.push(rowDef("new-tab","이 프로젝트에 새 탭",["tab.new",{space:tab.space}]));
    result.push(rowDef("rename-tab","탭 이름 변경",["tab.rename",{id:tab.id}],{rename:true}));
    result.push(rowDef("move-tab-left","탭을 왼쪽으로 이동",["tab.move",{id:tab.id,by:-1}]));
    result.push(rowDef("move-tab-right","탭을 오른쪽으로 이동",["tab.move",{id:tab.id,by:1}]));
    result.push(rowDef("close-tab","탭 닫기",["tab.close",{id:tab.id}],{danger:true,kind:"tab",identity:tab.id}));
  }
  if (target.scope === "space" && space) {
    result.push(rowDef("new-tab","이 프로젝트에 새 탭",["tab.new",{space:space.id}]));
    const key=pinId(space),pinned=projectPins().has(key);
    const favorite=favorites().items.includes(key);
    result.push(rowDef(favorite?"unfavorite-space":"favorite-space",favorite?"즐겨찾기 해제":"즐겨찾기 추가",null,
      {favoriteSpace:key,identity:space.id}));
    result.push(rowDef(pinned?"unpin-space":"pin-space",pinned?"프로젝트 고정 해제":"프로젝트 고정",null,
      {pinSpace:key,identity:space.id}));
    result.push(rowDef("rename-space","프로젝트 이름 변경",["space.rename",{id:space.id}],{rename:true}));
    result.push(rowDef("note","프로젝트 메모",null,{tool:"notes"}));
    result.push(rowDef("sessions","이전 세션",null,{tool:"sessions"}));
    result.push(rowDef("identity","아이콘과 색상 변경",null,{tool:"identity"}));
    if(git) {
      result.push(rowDef("worktree-new","새 Worktree",null,{worktree:"new"}));
      result.push(rowDef("worktree-open","Worktree 열기",null,{worktree:"open"}));
      if(git==="linked") result.push(rowDef("worktree-remove","Worktree 제거",null,{worktree:"remove"}));
    }
    result.push(rowDef("archive-note","보관함 메모",null,{archiveAction:true}));
    result.push(rowDef("archive-save","잠시 보관",null,{archiveAction:true}));
    result.push(rowDef("close-space","프로젝트 닫기",["space.close",{id:space.id}],{danger:true,kind:"space",identity:space.id}));
  }
  if (space && target.scope !== "global" && folderOf(space)) result.push(rowDef("folder","프로젝트 폴더를 탐색기로 열기",null,{folder:folderOf(space),on:space.machine??null}));
  if (target.scope === "global") {
    result.push(rowDef("new-space","새 프로젝트",["space.new",{}]));
    result.push(rowDef("archive","보관함",null,{archive:true}));
    for (const [tool,name] of [["notes","프로젝트 메모"],["sessions","이전 세션"],["monitor","실행 현황"],["dashboard","통합 관리"],["prompts","자주 쓰는 지시문"]])
      result.push(rowDef(tool,name,null,{tool}));
  }
  return result;
}
async function revealFolder(folder,on) {
  const script = "const c=require('child_process'),p=process.argv[1];if(!p)process.exit(2);const win=process.platform==='win32';const x=c.spawn(win?'explorer.exe':'open',[p],{detached:true,stdio:'ignore',windowsHide:false});x.once('error',e=>{console.error(e.message);process.exitCode=1});x.once('spawn',()=>{x.unref();console.log('opened')})";
  const r=await exec("node",["-e",script,folder],{on,timeout:8000});
  if(r.code!==0 || !r.stdout?.includes("opened")) throw Error(safe(r.stderr).trim() || "폴더를 열지 못했습니다.");
}
export class Menu {
  constructor(host) {this.host=host;this.selection=0;this.rename=null;this.confirmPark=false;}
  start(cx) {
    this.target=menuTarget(props());this.confirm=props()?.confirm??null;this.git=null;
    if(this.confirm || this.target.scope!=="space" || checking())return;
    const space=findSpace(this.target.space), folder=folderOf(space);
    if(!folder)return;
    cx.spawn(async cx=>{
      try {
        const [top,common]=await Promise.all([
          exec("git",["rev-parse","--show-toplevel"],{cwd:folder,on:space.machine,timeout:6000}),
          exec("git",["rev-parse","--path-format=absolute","--git-common-dir"],{cwd:folder,on:space.machine,timeout:6000})]);
        if(top.code===0 && common.code===0) {
          const clean=value=>safe(value).trim().replaceAll("\\","/").replace(/\/$/,"").toLowerCase();
          this.git=clean(common.stdout)===clean(top.stdout)+"/.git"?"main":"linked";
        }
      } catch {this.git=null;}
      if(!this.host.closed)cx.notify();
    });
  }
  rows() {return menuItems(this.target,this.git);}
  valid(kind,id) {
    return kind==="pane" ? !!findPane(id) : kind==="tab" ? !!findTab(id) : !!findSpace(id);
  }
  perform(item,cx) {
    const host=this.host;
    if(item.favoriteSpace){
      const space=findSpace(item.identity);
      if(space && pinId(space)===item.favoriteSpace)
        updateFavorite(item.favoriteSpace,item.id==="favorite-space"?"add":"remove");
      host.dismiss();
      return;
    }
    if(item.pinSpace){
      const space=findSpace(item.identity);
      if(space && pinId(space)===item.pinSpace)
        updateProjectPin(space,item.id==="pin-space");
      host.dismiss();
      return;
    }
    if(item.danger) {
      if(item.park){this.confirmPark=true;cx.notify();return;}
      this.confirm={kind:item.kind,id:item.identity};
      cx.notify();return;
    }
    if(item.rename) {
      this.rename=item;
      host.field.set_value("");
      host.field.focus();
      cx.notify();return;
    }
    if(item.folder) {
      host.job(cx,async()=>revealFolder(item.folder,item.on));
      return;
    }
    if(item.worktree) {
      const space=this.target.space;
      if(!findSpace(space)) {host.error="프로젝트가 더 이상 열려 있지 않습니다.";cx.notify();return;}
      host.dismiss();
      if(item.worktree==="new") {
        openOverlay({mod:"ultra-tools",kind:"dialog",width:560,height:240,props:{tool:"worktree",space}});
        return;
      }
      openOverlay({mod:"worktree",kind:"dialog",width:item.worktree==="open"?560:440,height:item.worktree==="open"?480:260,
        props:{space,action:item.worktree}});
      return;
    }
    if(item.archiveAction) {
      const spaceId=this.target.space;
      if(!findSpace(spaceId)){host.error="프로젝트가 더 이상 열려 있지 않습니다.";cx.notify();return;}
      const ids=props()?.relatedSpaceIds;
      const relatedSpaceIds=Array.isArray(ids) ? ids.filter(id=>typeof id==="string" && !!findSpace(id)) : [spaceId];
      if(!relatedSpaceIds.includes(spaceId))relatedSpaceIds.unshift(spaceId);
      host.dismiss();
      openOverlay({mod:"ultra-archive",kind:"dialog",width:800,height:620,
        props:{mode:"actions",spaceId,relatedSpaceIds}});
      return;
    }
    if(item.archive) {
      host.dismiss();
      openOverlay({mod:"ultra-archive",kind:"dialog",width:800,height:650,props:{mode:"browser"}});
      return;
    }
    if(item.tool) {
      const p=props()??{};
      const current=targetOf(p);
      const space=item.tool==="identity"||item.tool==="notes"||item.tool==="sessions"
        ? this.target.space ?? findTab(this.target.tab ?? findPane(this.target.pane)?.tab)?.space : undefined;
      host.dismiss();
      openOverlay({mod:"ultra-tools",kind:"dialog",width:850,height:item.tool==="identity"?706:item.tool==="notes"?580:720,
        props:{tool:item.tool,...(space?{space}:{}),...(current.id?{target:current}:{})}});
      return;
    }
    if(item.action) {
      const [command,args]=item.action;
      if(command==="tab.new" || command==="pane.split"){
        const panel=command==="pane.split"?findPane(args.pane):null;
        const current=focused();
        const space=findSpace(args.space ?? findTab(panel?.tab)?.space);
        const cwd=panel?.cwd ?? (current?.space===space?.id?current?.cwd:null);
        const {folder}=launchFolder(space,cwd);
        if(folder && (command==="tab.new" || (panel && panel.pane===current?.pane))){
          host.dismiss();
          if(command==="tab.new")run(command,{...args,folder});
          else run("terminal.open",{place:args.direction,folder});
          return;
        }
      }
      host.dismiss();
      if(this.target.scope==="pane" && this.target.pane && ["copy","paste","search"].includes(item.id))
        run("pane.focus",{pane:this.target.pane});
      run(item.action[0],item.action[1]);
    }
  }
  submit(cx) {
    const item=this.rename;
    if(!item)return;
    const name=this.host.field.value().trim();
    if(!name){this.host.error="이름을 입력하세요.";cx.notify();return;}
    if(item.id==="rename-pane" && !findPane(item.action[1].pane) ||
       item.id==="rename-tab" && !findTab(item.action[1].id) ||
       item.id==="rename-space" && !findSpace(item.action[1].id)) {
      this.host.error="대상이 더 이상 열려 있지 않습니다.";cx.notify();return;
    }
    this.host.dismiss();
    run(item.action[0],{...item.action[1],name});
  }
  confirmClose(cx) {
    const {kind,id}=this.confirm??{};
    if(!this.valid(kind,id)){this.host.error="대상이 더 이상 열려 있지 않습니다.";cx.notify();return;}
    this.host.dismiss();
    run(closeCommand[kind],closeArgs(kind,id));
  }
  confirmReturn(cx) {
    const terminal=this.target.terminal;
    const current=terminals().find(t=>t.address===terminal);
    if(!this.target.pane || findPane(this.target.pane)?.terminal!==terminal || !current?.parent || !terminals().some(t=>t.address===current.parent)) {
      this.host.error="터미널이 더 이상 열려 있지 않습니다.";cx.notify();return;
    }
    this.host.dismiss();
    run("terminal.park",{terminal});
  }
  cancel(cx) {this.confirm=null;this.confirmPark=false;this.rename=null;this.host.error="";cx.notify();}
  keyDown(e,cx) {
    if(e.key==="escape" && (this.confirm || this.confirmPark || this.rename)){this.cancel(cx);return true;}
    if(e.key==="enter" && this.confirm){this.confirmClose(cx);return true;}
    if(e.key==="enter" && this.confirmPark){this.confirmReturn(cx);return true;}
    if(e.key==="enter" && this.rename){this.submit(cx);return true;}
    if(this.confirm || this.confirmPark || this.rename)return false;
    const rows=this.rows();
    if(e.key==="down" && rows.length)this.selection=(this.selection+1)%rows.length;
    else if(e.key==="up" && rows.length)this.selection=(this.selection+rows.length-1)%rows.length;
    else if(e.key==="enter" && rows.length)this.perform(rows[this.selection],cx);
    else return false;
    cx.notify();return true;
  }
  render(cx) {
    const t=theme(), host=this.host;
    if(this.confirm) {
      const {kind,id}=this.confirm;
      return [note(kindName[kind]+"을 닫으면 실행 중인 터미널도 종료됩니다."),
        note("대상 "+id+" · 터미널 "+terminalCounts(kind,id)+"개"),
        line().child(button("menu-cancel","취소",()=>host.dismiss()))
          .child(button("menu-confirm","종료",(_,cx)=>this.confirmClose(cx),true))];
    }
    if(this.confirmPark) return [note("터미널을 부모 에이전트로 돌려보냅니다. 현재 페인은 닫히고 작업은 계속 실행됩니다."),
      line().child(button("menu-cancel","취소",(_,cx)=>this.cancel(cx)))
        .child(button("menu-park","돌려보내기",(_,cx)=>this.confirmReturn(cx),true))];
    if(this.rename) return [note(this.rename.name),line().child(input(host.field))
      .child(button("menu-rename-save","저장",(_,cx)=>this.submit(cx),true))
      .child(button("menu-rename-cancel","취소",(_,cx)=>this.cancel(cx)))];
    const rows=this.rows();
    return [note(this.target.scope==="pane"?"터미널 · 페인":this.target.scope==="tab"?"탭":this.target.scope==="space"?"프로젝트":"전체 메뉴"),
      list("ultra-context-menu").children(rows.length?rows.map((item,index)=>
        row("menu-"+item.id+"-"+index,this.selection===index).cursor_pointer()
          .on_click((_,cx)=>this.perform(item,cx))
          .gap(11).h(35).child(commandIcon(item,t))
          .child(div().flex_1().truncate().text_color(item.danger?t.blocked:t.foreground).child(item.name))):[note("사용 가능한 명령이 없습니다.")])];
  }
}
