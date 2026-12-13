import {div} from "gpui-kit";
import {v_flex} from "gpui-base";
import {focused,panes,props,run,shared,spaces,theme} from "herdr";
import {MAP_KEY,rayEnabled,splitGraphic,splitIndex,chip} from "./nova.js";
import {projectView} from "./work-roster.js";
import {label,line,list,note,row,device} from "./ui.js";
import {DEVICE} from "./release.js";

export class SplitPicker {
  constructor(host){this.host=host;this.tab=props()?.tabId??focused()?.tab;}
  select(target,cx){
    const now=panes().find(x=>x.tab===target.tab&&x.pane===target.pane&&x.terminal===target.terminal);
    const projects=spaces();
    const owner=projects.find(x=>x.tabs?.some(t=>t.id===target.tab));
    if(!now||!owner||projectView(projects,shared("ultra.archive.v1")).bySpace.get(owner.id)?.archived){
      this.host.error="페인이 변경되었습니다. 현재 목록에서 다시 선택하세요.";cx.notify();return;
    }
    this.host.dismiss();
    run("pane.focus",{pane:now.pane});
  }
  render(){
    const all=spaces(),hidden=shared("names.hidden"),t=theme();
    const {archived}=projectView(all,shared("ultra.archive.v1"));
    const maps=splitIndex(panes(),rayEnabled()?shared(MAP_KEY):null);
    const groups=all.flatMap((s,i)=>archived.has(s.id)?[]:(s.tabs??[]).flatMap((tab,index)=>{
      const group=maps.get(tab.id);
      return group?[{...group,name:hidden?"프로젝트 "+(i+1):s.name,device:device(s.machine,DEVICE),index:index+1}]:[];
    }));
    if(!groups.length)return [note("여러 페인이 있는 탭이 없습니다. 터미널 우클릭에서 오른쪽 또는 아래에 분할할 수 있습니다.")];
    const active=groups.find(x=>x.tab===this.tab)??groups[0];
    const names=active.items.map((p,i)=>hidden?"페인 "+(i+1):p.name||p.program?.name||p.mod||"터미널");
    const diagram=div().w(360).h(252).relative().rounded(9).bg(t.background).flex_none();
    if(active.cells){
      for (const [id,x,y,w,h] of active.cells){
        const i=active.items.findIndex(p=>(p.terminal||p.pane)===id),p=active.items[i];
        diagram.child(v_flex().id("split-cell-"+i).absolute().left(5+x*355).top(5+y*247)
          .w(Math.max(2,w*355-5)).h(Math.max(2,h*247-5)).rounded(6).overflow_hidden()
          .border_1().border_color(p.focused?t.solid:t.border).bg(p.focused?t.selected:t.surface)
          .items_center().justify_center().gap(5).cursor_pointer().hover(el=>el.bg(t.hover).border_color(t.accent))
          .tooltip(names[i]).on_click((_,cx)=>this.select(p,cx))
          .child(chip(String(i+1),t.solid,t.background,13))
          .when(w>.17&&h>.22,el=>el.child(div().truncate().text_color(t.foreground).font_semibold().child(names[i]))));
      }
    }else diagram.child(div().p(14).text_color(t.muted).child(rayEnabled()?"배치 확인 중 · 오른쪽 목록에서도 이동할 수 있습니다.":"Ray 테마를 선택하면 실제 배치가 표시됩니다."));
    return [
      line().child(label(active.device+"   ·   "+active.name+"   /   탭 "+active.index).font_semibold())
        .child(note("페인 "+active.items.length+"개 · 선택하면 해당 화면으로 이동")),
      line().items_start().gap(12).child(diagram)
        .child(list("split-members").h(252).children(active.items.map((p,i)=>
          row("jump-"+i,p.focused).cursor_pointer().on_click((_,cx)=>this.select(p,cx))
            .child(chip(String(i+1),t.solid,t.background)).child(label(names[i]))
            .when(p.focused,el=>el.child(note("활성").text_color(t.solid)))))),
      note("분할된 탭   "+groups.length+"개"),
      list("split-tabs").children(groups.map((g,i)=>row("tab-map-"+i,g.tab===active.tab).cursor_pointer()
        .on_click((_,cx)=>{this.tab=g.tab;this.host.error="";cx.notify();})
        .child(splitGraphic(t,g,g.focused))
        .child(label(g.device+"   ·   "+g.name)).child(note("탭 "+g.index+"   ·   "+g.items.length+"개 페인"))))
    ];
  }
}
