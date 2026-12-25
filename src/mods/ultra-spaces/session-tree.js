import {div,svg} from "gpui-kit";
import {h_flex} from "gpui-base";
import {panes,run,openOverlay} from "herdr";
import {RANK,workPriority} from "./work-roster.js";
import {chip,indicator,programIcon,stateName,glyph,activityCard,selectedEdge} from "./nova.js";

export const CHILD_H=23;
const KEY="ray.sessions.collapsed.v1";

export function readFolded(){
  try{
    const saved=JSON.parse(localStorage.getItem(KEY)??"[]");
    return new Set(Array.isArray(saved)?saved.filter(k=>typeof k==="string"):[]);
  }catch{return new Set();}
}
export function saveFolded(set){
  localStorage.setItem(KEY,JSON.stringify([...set]));
}

// Match a placed terminal to a project through its tab, not its cwd, title,
// or parent. Two machines can have the same local tab and terminal names.
export function sessionsBySpace(projects,placed,terminals,agents,focus,hidden,workTime){
  const live=new Map(terminals.filter(t=>t.state==="live").map(t=>[t.address,t]));
  const agentsById=new Map(agents.map(a=>[a.address,a]));
  const byTab=new Map(),result=new Map(),seen=new Set();
  for(const p of placed){
    if(!p.pane||!p.terminal||!p.tab||!live.has(p.terminal)||seen.has(p.pane))continue;
    seen.add(p.pane);
    if(!byTab.has(p.tab))byTab.set(p.tab,[]);
    byTab.get(p.tab).push(p);
  }
  for(const s of projects){
    const items=[];
    for(const tab of s.tabs??[]){
      const members=byTab.get(tab.id)??[];
      const urgent=tab.status==="working"||tab.status==="blocked"||
        members.some(p=>{const st=agentsById.get(p.terminal)?.status??p.status;return st==="working"||st==="blocked";});
      if(tab.settled&&!tab.active&&!urgent)continue;
      for(const [i,p] of members.entries()){
        const a=agentsById.get(p.terminal),term=live.get(p.terminal);
        const program=a?.program??p.program??term.program;
        const provider=program?.name||a?.app||"터미널";
        const tabName=String(tab.name||"").replace(/^\d+\s*·\s*/,"").split(" › ").pop().trim();
        const title=(p.title||"").trim();
        const informative=title&&title!==p.terminal&&!/^(?:[~/]|[a-z]:[\\/]|t[0-9a-z]+$)/i.test(title)&&!title.includes("@");
        const custom=tabName&&!/^\d+$/.test(tabName)&&tabName!==provider&&!/\s--?\w/.test(tabName);
        const label=p.name||a?.pane_name||term.name||(custom&&(members.length===1||i===0)?tabName:null)||
          (a&&informative?title:null)||provider;
        const name=/\s--?\w/.test(label)?provider:label;
        items.push({pane:p.pane,terminal:p.terminal,tab:tab.id,program,provider,
          active:focus?.pane?focus.pane===p.pane:!!focus?.terminal&&focus.terminal===p.terminal,
          name:hidden?"세션 "+(items.length+1):name,status:a?.status??"idle"});
      }
    }
    items.sort((a,b)=>(RANK[b.status]??0)-(RANK[a.status]??0)||
      (workTime?(workTime.terminal?workTime.terminal(b.terminal)-workTime.terminal(a.terminal):workTime.agent(b.terminal)-workTime.agent(a.terminal)):0));
    if(items.length)result.set(s.id,items);
  }
  return result;
}

function valid(item){
  return panes().some(p=>p.pane===item.pane&&p.tab===item.tab&&p.terminal===item.terminal);
}
export function sessionRow(t,item,last,hidden,parentTree=null){
  const {name,active,pane,terminal,status,provider,program}=item;
  const hint=[name,provider,hidden?null:terminal,stateName(status)].filter(Boolean).join(" · ");
  const urgent=status==="blocked"||status==="working";
  const badge=hidden?provider:terminal.split("/").pop();
  const row=h_flex().id("session-"+pane).flex_1().min_w(0).h(CHILD_H-1).gap(4).px(4)
    .rounded(7).items_center().cursor_pointer().border_1()
    .bg(active?t.selected:t.chrome).border_color(active?t.edge:t.chrome)
    .when(urgent,el=>activityCard(el,t,status,active))
    .when(active,el=>selectedEdge(el,t.edge))
    .when(!urgent,el=>el.hover(e=>e.bg(active?t.selected:t.hover))).tooltip(hint).accessibility_label(hint)
    .on_click((_,cx)=>{cx.stop_propagation();if(valid(item))run("pane.focus",{pane});})
    .on_mouse_down("right",(_,cx)=>{
      cx.stop_propagation();
      if(valid(item))openOverlay({mod:"ultra-tools",kind:"popup",width:330,height:490,
        props:{tool:"menu",tab:"pane",target:{pane,terminal}}});
    })
    .child(program?.icon?programIcon(t,program,provider,14):glyph("ui-terminal",t.muted,14))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5)
      .text_color(active||urgent?t.foreground:t.muted).when(active,e=>e.font_semibold()).child(name))
    .child(chip(badge,active?t.accent:t.muted,t.background,10).h(16).px(4))
    .child(status==="idle"?h_flex().size(14).items_center().justify_center().flex_none()
      .child(div().size(7).rounded_full().border_1().border_color(t.dim)):indicator(t,status,16));
  const mid=Math.floor(CHILD_H/2);
  const guide=div().relative().w(parentTree?18:22).h(CHILD_H).flex_none()
    .child(div().absolute().left(parentTree?8:12).top(0).h(last?mid+1:CHILD_H).w(1).bg(t.border))
    .child(div().absolute().left(parentTree?8:12).top(mid).w(9).h(active?2:1).bg(active?t.edge:t.border));
  if(!parentTree)return h_flex().h(CHILD_H).flex_none().items_center().child(guide).child(row);
  const trunk=div().relative().w(22).h(CHILD_H).flex_none()
    .when(parentTree==="├─",el=>el.child(div().absolute().left(12).top(0).h(CHILD_H).w(1).bg(t.border)));
  return h_flex().h(CHILD_H).flex_none().items_center().child(trunk).child(guide).child(row);
}

function control(t,id,icon,title,click){
  return h_flex().id(id).size(19).flex_none().items_center().justify_center().rounded(6)
    .cursor_pointer().hover(e=>e.bg(t.hover)).tooltip(title).accessibility_label(title)
    .on_mouse_down("left",(_,cx)=>cx.stop_propagation()).on_mouse_up("left",(_,cx)=>cx.stop_propagation())
    .on_click((_,cx)=>{cx.stop_propagation();click(cx);})
    .child(svg("mods/workspace-chrome/"+icon+".svg").size(14).text_color(t.muted));
}

export function disclosure(t,id,open,toggle){
  return control(t,"fold-"+id,open?"chevron-down":"chevron-right",open?"세션 접기":"세션 펼치기",toggle);
}
