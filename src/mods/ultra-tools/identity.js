import {div} from "gpui-kit";
import {appHome,exec,theme,shared,setShared,terminals,agents,spaces} from "herdr";
import {button,input,line,note,label,list} from "./ui.js";
import {rayEnabled,projectColor,legacyProjectIcon,projectSymbol,projectBadge,projectIcons,glyph} from "./nova.js";

const key="ultra.ray.identity.v1";
const colors=["#ffbe81","#9ee0b2","#84ceff","#91dfd8","#ff9db0","#c2acff","#e6d874"];
function swatches(id,active,choose) {
  return line().child(button(id+"-auto","자동",(_,cx)=>choose("",cx),!active))
    .children(colors.map((color,i)=>button(id+"-"+i,color===active?"✓":"",(_,cx)=>choose(color,cx))
      .w(33).bg(color).text_color("#10161d").tooltip(color)));
}
export class Identity {
  constructor(host){this.host=host;}
  start(cx){
    const s=this.host.space;
    if(!s)return;
    const item=shared(key)?.[s.id]??{};
    this.symbol=item.symbol??legacyProjectIcon(item);
    this.logo=this.symbol?"":item.logo||"";
    this.photo=item.photo||"";
    this.color=item.color||"";
    this.agents={...item.agents};
  }
  save(){
    const v=this.host,s=v.space;
    if(!spaces().some(x=>x.id===s.id&&x.folder===s.folder&&x.machine===s.machine)){
      v.error="프로젝트가 변경됐습니다. 다시 선택하세요."; return;
    }
    const latest={...shared(key)};
    latest[s.id]={symbol:this.symbol,logo:this.logo,photo:this.photo,color:this.color,agents:this.agents};
    setShared(key,latest);v.dismiss();
  }
  render(){
    const v=this.host,s=v.space,t=theme();
    if(!s)return [note("먼저 프로젝트를 선택하세요.")];
    const all=new Map(terminals().map(x=>[x.address,x]));
    const entries=agents().filter(a=>a.space===s.id && all.has(a.address));
    const icon=(symbol,cx,logo="")=>{this.symbol=symbol;this.logo=logo;this.photo="";cx.notify();};
    const color=this.color||projectColor(shared("space.colors"),s.id);
    const current=projectSymbol(s,this);
    const caption=projectIcons.find(x=>x[0]===current)?.[1]??(this.photo?"사진":this.logo?"직접 입력":this.symbol==="initial"?"첫 글자":"프로젝트");
    const choices=projectIcons.map(([symbol,title])=>{
      const on=current===symbol;
      return line().id("project-pick-"+symbol).flex_1().min_w(0).h(52).justify_center().rounded(9)
        .bg(on?color:t.surface).border_1().border_color(on?color:t.border).cursor_pointer()
        .hover(e=>e.bg(on?color:t.hover).border_color(color))
        .tooltip(title).accessibility_label(title).on_click((_,next)=>icon(symbol,next))
        .child(glyph("ui-"+symbol,on?"#101721":t.foreground,31));
    });
    return [line().gap(12).child(projectBadge(s,this,color,50))
      .child(label(s.name+"   ·   "+(this.symbol||this.photo||this.logo?"":"자동 · ")+caption).font_semibold())
      .child(button("auto","자동",(_,next)=>icon("",next),!this.symbol&&!this.logo&&!this.photo))
      .child(button("first-letter","첫 글자",(_,next)=>icon("initial",next),this.symbol==="initial")),
      ...Array.from({length:Math.ceil(choices.length/8)},(_,i)=>line().children(choices.slice(i*8,i*8+8))),
      line().child(input(v.field)).child(button("choose","문자 또는 사진 사용",(_,cx)=>{
        const path=v.field.value().trim();
        if(!path)return;
        if([...path].length<=2)return icon("",cx,path);
        v.job(cx,async()=>{
          const r=await exec("node",[appHome()+"/mods/ultra-tools/logo.mjs",path],{timeout:6000});
          if(r.code!==0||!/^data\/ultra-tools\/[a-f0-9]{64}\.png$/.test(r.stdout.trim()))throw Error("이 컴퓨터에 있는 1MB 이하의 PNG 파일 경로를 입력하세요.");
          this.photo=r.stdout.trim();this.logo="";this.symbol="";
        });
      },false,!v.busy)),
      line().child(label("프로젝트 색상")).child(swatches("project",this.color,(x,cx)=>{this.color=x;cx.notify();})),
      note("에이전트별 표시 색상   ·   상태 아이콘은 그대로 유지됩니다."),
      list("identity").children(entries.map((a,i)=>{
        const k=a.address+"@"+all.get(a.address).created_ms;
        return line().child(label(a.pane_name||a.tab_name||a.address)).child(note(a.address))
          .child(swatches("ag"+i,this.agents?.[k],(x,cx)=>{if(x)this.agents[k]=x;else delete this.agents[k];cx.notify();}));
      })),
      line().child(button("reset","기본값 복원",(_,cx)=>{this.agents={};this.color="";icon("",cx);}))
        .child(div().flex_1()).child(note(rayEnabled()?"현재 기기의 Ray 테마에 적용":"저장 후 Ray 테마에서 확인할 수 있습니다.")).child(button("save","저장",(_,cx)=>{this.save();cx.notify();},true,!v.busy))];
  }
}
