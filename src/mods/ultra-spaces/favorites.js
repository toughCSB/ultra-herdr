import * as app from "herdr";
import {div} from "gpui-kit";
import {v_flex,h_flex} from "gpui-base";
import {pinId} from "./project-identity.js";
import {activityCard,chip,glyph,indicator,pinnedIcon,rayActivity,stateName} from "./nova.js";
import {projectView} from "./work-roster.js";
import {favorites,updateFavorite} from "./project-favorites.js";
import {SIDEBAR_KEY} from "./sidebar-state.js";

const gold=t=>t.ultraTheme==="ray"?"#ffd365":t.solid;
const stop=(_,cx)=>cx.stop_propagation();

function button(t,id,label,click,size=24){
  return h_flex().id(id).size(size).items_center().justify_center().flex_none().rounded(5)
    .cursor_pointer().tooltip(label).accessibility_label(label).hover(e=>e.bg(t.hover))
    .on_mouse_down("left",stop).on_mouse_up("left",stop)
    .on_click((e,cx)=>{cx.stop_propagation();click();});
}

// Decoration only. All pointer events still belong to the project row.
export function projectIcon(icon,size,pinned,favorite){
  const base=pinnedIcon(icon,size,pinned);
  if(!favorite)return base;
  const small=size<22,badge=small?12:14,offset=small?-4:-3;
  const star=h_flex().absolute().right(offset).size(badge).rounded_full()
    .items_center().justify_center().bg("#101b2d").border_1().border_color("#ffe091")
    .child(glyph("favorite-on","#ffd35c",badge-3));
  return h_flex().relative().size(size).flex_none().items_center().justify_center()
    .child(base).child(pinned?star.bottom(offset):star.top(offset));
}

function manage(){
  app.openOverlay({mod:"ultra-spaces",kind:"dialog",width:448,height:498,props:{favorites:true}});
}

function machineChip(t,device){
  return chip(device,t.muted,t.raised,10).h(17).min_w(45);
}

export function favoriteSection(t,saved,projects,device,activity,connected,compact,menu){
  const ink=gold(t);
  if(compact)return button(t,"favorites-manage","즐겨찾기 관리",manage)
    .child(glyph("favorite-on",ink,15));
  const visible=new Map(projects.map(s=>[pinId(s),s]));
  const rows=saved.items.map(k=>visible.get(k)).filter(Boolean);
  const open=rows.length>0&&!saved.closed;
  const header=h_flex().id("favorites-toggle").h(26).px(8).gap(6).flex_none().items_center()
    .rounded(6).bg(t.ultraTheme==="ray"?"#383349":t.surface)
    .cursor_pointer().hover(e=>e.bg(t.hover)).on_click(()=>rows.length?updateFavorite(null,"fold"):manage())
    .child(glyph("favorite-on",ink,15))
    .child(div().font_semibold().text_size(12).text_color(ink).child("즐겨찾기"))
    .child(div().text_size(11).text_color(t.muted).child(String(rows.length)))
    .child(div().flex_1())
    .child(h_flex().id("favorites-manage").h(21).px(5).gap(4).rounded(5).items_center()
      .cursor_pointer().text_size(11).text_color(t.foreground).hover(e=>e.bg(t.raised))
      .tooltip("즐겨찾기 추가 · 순서 변경 · 해제").accessibility_label("즐겨찾기 관리")
      .on_click((_,cx)=>{cx.stop_propagation();manage();})
      .child(glyph("ui-settings-2",t.muted,13)).child("관리"))
    .when(!!rows.length,el=>el.child(glyph(open?"chevron-down":"chevron-right",t.muted,12)));
  const section=v_flex().id("project-favorites").flex_none().px(6).mt(3).mb(1).child(header);
  if(!open)return section;
  // Keep the device list usable even with a long list of favorites.
  const list=v_flex().id("favorites-list").h(27*Math.min(3,rows.length)).flex_none().overflow_y_scrollbar();
  for(const s of rows){
    const status=activity(s),ready=connected(s.machine);
    const urgent=t.ultraTheme==="ray"&&rayActivity(status);
    const label=device(s.machine)+" · "+s.name+(ready?(status?" · "+stateName(status):""):" · 연결 대기");
    list.child(h_flex().id("favorite-go-"+s.id).h(27).flex_none().gap(6).pl(9).pr(11).items_center()
      .rounded(5).tooltip(label).accessibility_label(label)
      .when(urgent,el=>activityCard(el,t,status,s.active))
      .when(ready,el=>el.cursor_pointer().when(!urgent,e=>e.hover(h=>h.bg(t.hover)))
        .on_mouse_down("right",()=>menu(s)).on_click(()=>{
        const current=projectView(app.spaces(),app.shared("ultra.archive.v1"));
        if(current.openSpaces.some(w=>pinId(w)===pinId(s)))app.run("space.select",{id:s.id});
      }))
      .child(div().w(3).h(13).rounded(2).bg(s.active?t.accent:t.border))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium()
        .text_color(ready?t.foreground:t.dim).child(s.name))
      .when(!!status&&status!=="idle",el=>el.child(indicator(t,status,14)))
      .child(machineChip(t,device(s.machine))));
  }
  return section.child(list);
}

export function favoriteManager(t,overlay,device){
  const sp=app.spaces(),arch=app.shared("ultra.archive.v1"),sidebar=app.shared(SIDEBAR_KEY);
  const saved=favorites(sp,arch,sidebar),selected=new Set(saved.items);
  const visible=projectView(sp,arch).openSpaces;
  const hidden=app.shared("names.hidden");
  const byId=new Map(visible.map((s,i)=>[pinId(s),{...s,name:hidden?"프로젝트 "+(i+1):s.name}]));
  const available=visible.map(pinId).filter(key=>!selected.has(key));
  const line=(key,i,added)=>{
    const s=byId.get(key),title=s?.name??"보관 중 또는 연결되지 않은 프로젝트";
    const move=(dir,text,enabled)=>enabled?button(t,"favorite-"+dir+"-"+key,text,()=>updateFavorite(key,dir))
      .child(glyph(dir==="up"?"favorite-up":"chevron-down",t.muted,15)):div().size(24).flex_none();
    return h_flex().h(36).px(7).gap(5).items_center().flex_none().rounded(7).bg(t.surface)
      .child(button(t,"favorite-edit-"+key,added?"즐겨찾기 해제":"즐겨찾기 추가",
        ()=>updateFavorite(key,added?"remove":"add"))
        .child(glyph(added?"favorite-on":"favorite",added?gold(t):t.dim,17)))
      .child(div().flex_1().min_w(0).truncate().text_color(s?t.foreground:t.dim).child(title))
      .when(!!s,el=>el.child(machineChip(t,device(s.machine))))
      .when(added,el=>el.child(move("up","위로 이동",i>0)).child(move("down","아래로 이동",i<saved.items.length-1)));
  };
  const group=(title,count)=>h_flex().h(29).items_center().gap(7).flex_none()
    .child(div().font_semibold().text_color(t.muted).child(title)).child(chip(String(count),t.muted,t.raised));
  return v_flex().size_full().p(16).gap(8).text_size(13).bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center().gap(8).child(glyph("favorite-on",gold(t),19))
      .child(div().flex_1().font_bold().text_size(16).child("즐겨찾기 관리"))
      .child(button(t,"favorites-close","닫기",()=>app.closeOverlay(overlay)).child(glyph("x",t.muted,16))))
    .child(div().text_size(12).text_color(t.muted).child("별을 눌러 추가하거나 해제하세요. 화살표로 순서를 바꿀 수 있습니다."))
    .child(v_flex().id("favorites-editor").flex_1().min_h(0).gap(4).pr(8).overflow_y_scrollbar()
      .child(group("내 즐겨찾기",saved.items.length))
      .children(saved.items.map((key,i)=>line(key,i,true)))
      .when(!saved.items.length,el=>el.child(div().text_color(t.dim).child("자주 쓰는 프로젝트를 아래에서 골라보세요.")))
      .child(group("추가할 프로젝트",available.length))
      .children(available.map((key,i)=>line(key,i,false))));
}
