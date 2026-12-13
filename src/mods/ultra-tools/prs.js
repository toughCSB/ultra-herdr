import {div} from "gpui-kit";
import {exec, spaces, theme} from "herdr";
import {DEVICE} from "./release.js";
import {button, device, input, label, line, list, note, row} from "./ui.js";

const fields="number,title,url,author,headRefName,isDraft,updatedAt,reviewDecision,statusCheckRollup";
const request=[
  ["project",[]],
  ["mine",["--author","@me"]],
  ["review",["--search","review-requested:@me"]]
];
const pageSize=12;

export function parsePrs(text) {
  const value=JSON.parse(text);
  if(!Array.isArray(value))throw Error("PR 목록 형식이 올바르지 않습니다.");
  return value.filter(x=>Number.isInteger(x?.number)&&x.number>0 &&
    typeof x.title==="string"&&typeof x.url==="string")
    .slice(0,50).map(x=>({
      number:x.number,title:x.title.slice(0,300),url:x.url,author:x.author?.login||"",
      branch:String(x.headRefName||"").slice(0,100),draft:!!x.isDraft,
      updatedAt:x.updatedAt,review:x.reviewDecision||"",
      checks:Array.isArray(x.statusCheckRollup)?x.statusCheckRollup.map(c=>c.conclusion||c.state||c.status).filter(Boolean):[]
    }));
}
function validUrl(value) {
  try {
    const u=new URL(value);
    return u.protocol==="https:" && !u.username && !u.password && !!u.hostname &&
      u.pathname.includes("/pull/");
  } catch {return false;}
}

export class Prs {
  constructor(host) {
    this.host=host;
    this.scope="project";
    this.data={project:[],mine:[],review:[]};
    this.ready=false;
    this.page=0;
    this.selected=null;
    this.issue="";
  }
  project() {
    const source=this.host.space;
    return source&&spaces().find(s=>s.id===source.id&&s.folder===source.folder &&
      s.machine===source.machine&&!!s.folder);
  }
  start(cx) {this.load(cx);}
  submit(cx) {const item=this.filtered()[this.page*pageSize];if(item){this.selected=item;cx.notify();}}
  load(cx) {
    const source=this.project();
    if(!source) {this.issue="프로젝트 폴더를 확인할 수 없습니다. 프로젝트에서 다시 여세요.";cx.notify();return;}
    this.host.job(cx,async()=>{
      const data={project:[],mine:[],review:[]};
      const errors=[];
      for(const [name,flags] of request) {
        const args=["pr","list","--state","open","--limit","40","--json",fields,...flags];
        let result;
        try {result=await exec("gh",args,{cwd:source.folder,on:source.machine,timeout:15000});}
        catch {errors.push(name);continue;}
        if(result.code!==0){errors.push(name);continue;}
        try {data[name]=parsePrs(result.stdout);} catch {errors.push(name);}
      }
      if(this.host.closed)return;
      if(!this.project())throw Error("조회 중 프로젝트가 변경되었습니다. 다시 열어 주세요.");
      this.data=data;this.ready=true;this.issue=errors.length?
        "일부 PR 목록을 읽지 못했습니다. 이 기기의 gh 로그인과 Git 프로젝트를 확인하세요.":"";
      this.page=0;this.selected=null;
      if(errors.length===request.length)throw Error(
        "PR을 읽지 못했습니다. 이 기기의 gh 설치, 로그인과 GitHub 저장소 연결을 확인하세요.");
    });
  }
  filtered() {
    const q=this.host.field.value().trim().toLowerCase();
    return (this.data[this.scope]??[]).filter(x=>!q||
      [x.title,x.author,x.branch,String(x.number)].some(y=>y.toLowerCase().includes(q)));
  }
  open(pr,cx) {
    if(!this.project() || !validUrl(pr.url)){
      this.issue="프로젝트 또는 PR 주소를 다시 확인하세요.";cx.notify();return;
    }
    this.host.job(cx,async()=>{
      const cmd=DEVICE==="Mac"?"open":"explorer.exe";
      const result=await exec(cmd,[pr.url],{timeout:8000});
      if(result.code!==0)throw Error("브라우저에서 PR을 열지 못했습니다.");
    });
  }
  render(cx) {
    const v=this.host,t=theme();
    if(this.selected) {
      const pr=this.selected;
      return [
        line().child(button("pr-back","‹ 목록",(_,cx)=>{this.selected=null;cx.notify();}))
          .child(label("#"+pr.number+"  "+pr.title)),
        note(pr.author+" · "+pr.branch+" · "+(pr.draft?"초안":"열림")+
          (pr.review?" · "+pr.review:"")),
        note("검사  "+(pr.checks.length?pr.checks.join(" · "):"정보 없음")),
        line().child(label(pr.url))
          .child(button("pr-open","브라우저에서 열기",(_,cx)=>this.open(pr,cx),true,!v.busy&&validUrl(pr.url)))
      ];
    }
    const rows=this.filtered(),pages=Math.max(1,Math.ceil(rows.length/pageSize));
    this.page=Math.min(this.page,pages-1);
    return [
      note(this.project()?device(v.on,DEVICE)+" · "+v.space.name+" · 현재 gh 계정":
        "프로젝트가 바뀌었습니다. 현재 프로젝트에서 다시 열어 주세요."),
      line().children([["project","프로젝트 PR"],["mine","내 PR"],["review","내 리뷰 요청"]].map(([key,name])=>
        button("pr-scope-"+key,name,(_,cx)=>{this.scope=key;this.page=0;cx.notify();},this.scope===key)))
        .child(div().flex_1())
        .child(button("pr-refresh","새로고침",(_,cx)=>this.load(cx),false,!v.busy)),
      line().child(input(v.field))
        .child(note(rows.length+"건")),
      list("prs-"+this.scope+"-"+this.page).children(rows.slice(this.page*pageSize,(this.page+1)*pageSize).map((pr,i)=>
        row("pr-"+i).h(52).cursor_pointer().on_click((_,cx)=>{this.selected=pr;cx.notify();})
          .child(label("#"+pr.number+"  "+pr.title).font_semibold())
          .child(note(pr.author+" · "+(pr.draft?"초안":"열림")).w(150))))
        .when(!rows.length,el=>el.child(note(v.busy?"PR을 조회하는 중입니다.":
          this.issue||"이 조건에 해당하는 열린 PR이 없습니다."))),
      line().child(label(this.issue||"목록을 눌러 검사 상태와 주소를 확인하세요."))
        .child(button("pr-prev","이전",(_,cx)=>{this.page--;cx.notify();},false,this.page>0))
        .child(note((this.page+1)+" / "+pages))
        .child(button("pr-next","다음",(_,cx)=>{this.page++;cx.notify();},false,this.page+1<pages))
    ];
  }
}
