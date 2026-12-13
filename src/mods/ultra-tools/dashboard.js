import {div} from "gpui-kit";
import {theme} from "herdr";
import {Timeline} from "./timeline.js";
import {button, input, label, line, list, note, row} from "./ui.js";

const categories = [
  ["overview","전체 현황"],["timeline","타임라인"],["tools","도구·명령"],
  ["prompts","지시"],["files","파일"],["links","링크"],["usage","사용량"]
];
const pageSize=12;
const flat=text=>String(text??"").replace(/\s+/g," ").trim();
const time=ms=>Number.isFinite(ms)?new Date(ms).toLocaleString():"시간 미상";

export function dashboardItems(entries, category) {
  if(category==="overview") return [];
  const items=[];
  for(const entry of entries) {
    let values;
    switch(category) {
      case "tools":
        values=[...(entry.tools??[]).map(x=>"도구  "+x),...(entry.programs??[]).map(x=>"명령  "+x)];
        break;
      case "prompts": values=entry.prompt?[entry.prompt]:[];break;
      case "files": values=entry.paths??[];break;
      case "links": values=entry.links??[];break;
      case "usage": values=Number.isFinite(entry.tokens)?["출력 "+entry.tokens.toLocaleString()+" 토큰"]:[];break;
      default: values=[entry.prompt||"요청"];
    }
    for(const value of [...new Set(values)]) items.push({entry,value:String(value)});
  }
  return items.sort((a,b)=>b.entry.at-a.entry.at);
}

export class Dashboard {
  constructor(host) {
    this.host=host;
    this.timeline=new Timeline(host,"all");
    this.category="overview";
    this.machine="";
    this.agent="";
    this.page=0;
  }
  start(cx) { this.timeline.start(cx); }
  submit(cx) { this.openFirst(cx); }
  openFirst(cx) {
    const item=dashboardItems(this.filtered(),this.category)[this.page*pageSize];
    if(item) this.timeline.show(item.entry,cx);
  }
  filtered() {
    const query=this.host.field.value().trim().toLowerCase();
    return this.timeline.entries.filter(e=>(!this.machine||e.source.machine===this.machine) &&
      (!this.agent||e.source.agent===this.agent) &&
      (!query||[e.source.machine,e.source.project,e.source.tab,e.source.agent,e.prompt,e.reply,
        ...(e.paths??[]),...(e.programs??[]),...(e.tools??[]),...(e.links??[])]
        .some(x=>String(x??"").toLowerCase().includes(query))));
  }
  render(cx) {
    if(this.timeline.selected) return this.timeline.detail();
    const v=this.host,t=theme(),entries=this.filtered(),waiting=this.timeline.waiting.length;
    const machines=[...new Set(this.timeline.entries.map(e=>e.source.machine))].sort();
    const agents=[...new Set(this.timeline.entries.map(e=>e.source.agent))].sort();
    const items=dashboardItems(entries,this.category);
    const pages=Math.max(1,Math.ceil(items.length/pageSize));
    this.page=Math.min(this.page,pages-1);
    const controls=[
      line().children([["","전체 기기"],...machines.map(x=>[x,x])].map(([id,name],i)=>
        button("dash-machine-"+i,name,(_,cx)=>{this.machine=id;this.page=0;cx.notify();},id===this.machine)))
        .child(div().flex_1()).child(note(this.timeline.loaded+"개 세션"+(waiting?" · 조회 중…":"")))
        .child(button("dash-reload","새로고침",(_,cx)=>this.timeline.load(cx),false,!waiting&&!v.busy)),
      line().children([["","모든 에이전트"],...agents.map(x=>[x,x])].map(([id,name],i)=>
        button("dash-agent-"+i,name,(_,cx)=>{this.agent=id;this.page=0;cx.notify();},id===this.agent)))
        .child(input(v.field)),
      line().children(categories.map(([id,name],i)=>
        button("dash-category-"+i,name,(_,cx)=>{this.category=id;this.page=0;cx.notify();},id===this.category)))
    ];
    if(this.category==="overview") {
      const grouped=new Map();
      for(const e of entries) {
        const key=e.source.machine+" · "+e.source.agent;
        const current=grouped.get(key)??{turns:0,files:0,commands:0,tokens:0,working:0};
        current.turns++;current.files+=e.files||0;current.commands+=e.cmds||0;
        current.tokens+=e.tokens||0;current.working+=Number(e.status==="working");
        grouped.set(key,current);
      }
      controls.push(line().child(label(entries.length+"개 요청  ·  "+
        entries.reduce((n,e)=>n+(e.files||0),0)+"개 파일 변경  ·  "+
        entries.reduce((n,e)=>n+(e.cmds||0),0)+"회 명령  ·  "+
        entries.reduce((n,e)=>n+(e.tokens||0),0).toLocaleString()+" 출력 토큰")));
      controls.push(list("dashboard-overview").children([...grouped].map(([key,x],i)=>
        row("dashboard-summary-"+i).h(48).child(label(key).font_semibold())
          .child(note(x.working?"작업 중 "+x.working+"  ·  ":""))
          .child(note("요청 "+x.turns+"  ·  파일 "+x.files+"  ·  명령 "+x.commands+
            "  ·  출력 "+x.tokens.toLocaleString()+" 토큰"))))
        .when(!grouped.size,el=>el.child(note(waiting?"대화 기록을 읽는 중입니다.":"표시할 기록이 없습니다."))));
    } else {
      controls.push(list("dashboard-"+this.category+"-"+this.page).gap(5)
        .children(items.slice(this.page*pageSize,(this.page+1)*pageSize).map((item,i)=>
          row("dashboard-item-"+i).h(58).cursor_pointer().on_click((_,cx)=>this.timeline.show(item.entry,cx))
            .child(label(flat(item.value).slice(0,260)).font_semibold())
            .child(note(item.entry.source.machine+" · "+item.entry.source.agent+" · "+time(item.entry.at)).w(210))))
        .when(!items.length,el=>el.child(note(waiting?"대화 기록을 읽는 중입니다.":
          this.timeline.issues.length?this.timeline.issues.join(" · "):"이 분류에 표시할 기록이 없습니다."))));
      controls.push(line().child(label("표시한 기록을 누르면 해당 요청·답변과 세션으로 이동할 수 있습니다."))
        .child(button("dashboard-prev","이전",(_,cx)=>{this.page--;cx.notify();},false,this.page>0))
        .child(note((this.page+1)+" / "+pages))
        .child(button("dashboard-next","다음",(_,cx)=>{this.page++;cx.notify();},false,this.page+1<pages)));
    }
    return controls;
  }
}
