import {exec, focused} from "herdr";
import {div} from "gpui-kit";
import {button, input, line, list, note, row, label, device} from "./ui.js";
import {DEVICE} from "./release.js";

const runner = "import os,runpy,pathlib; runpy.run_path(str(pathlib.Path(os.environ.get('HERDR_APP_HOME') or pathlib.Path.home()/'.config/herdr-app')/'mods/skillshare/extensions.py'),run_name='__main__')";
const verbs = {install:"설치",enable:"켜기",disable:"끄기",update:"업데이트",check:"확인"};

export function loadExtensions(v, cx, action) {
  v.job(cx, async () => {
    if (action && v.space?.id !== focused()?.space) throw Error("프로젝트가 바뀌었습니다. 다시 열어 주세요.");
    const agent = v.runtime;
    const args = ["-I","-B","-X","utf8","-c",runner,JSON.stringify({agent,...action})];
    const windows = device(v.on,DEVICE)!=="Mac";
    // Never try a second interpreter after a write. A timeout can hide a successful install.
    const r = await exec(windows?"python":"python3",args,{on:v.on,timeout:action?115000:12000});
    if (r.code!==0) throw Error("실행 결과를 확인할 수 없습니다. 새로고침 후 기기 설정과 CLI를 확인하세요.");
    const data = JSON.parse(r.stdout);
    if (!Array.isArray(data.plugins)||!Array.isArray(data.mcp)) throw Error("응답 형식 오류");
    v.data = data;
    if (action && action.action!=="check") v.message=action.name+" · "+verbs[action.action]+" 확인. 새 세션부터 반영될 수 있습니다.";
  });
}

export function extensions(v) {
  const data = v.data, category = v.category;
  const query = v.field.value().toLowerCase().trim();
  const tab = (key,text,active,click) => button(key,text,(_,cx)=>{
    v.confirm = null; v.page=0; click(cx); cx.notify();
  },active,!v.busy);
  const total = data?.plugins.filter(x=>x.state!=="미설치").length ?? 0;
  const source = category==="mcp"?data?.mcp:data?.plugins;
  const rows = (source??[]).filter(x=>(category==="mcp" || (category==="market")===(x.state==="미설치"))
    && x.name.toLowerCase().includes(query));
  const perPage = 35;
  v.page=Math.min(v.page, Math.max(0,Math.ceil(rows.length/perPage)-1));
  const blocks = [
    line().children(["Codex","Claude"].map(a=>tab(a,a,v.runtime===a,cx=>{
      v.runtime=a; v.data=null; loadExtensions(v,cx);
    }))).child(div().flex_1()).child(note("사용자 설정 · "+device(v.on,DEVICE)))
      .child(tab("refresh","새로고침",false,cx=>loadExtensions(v,cx))),
    line().children([["plugins","플러그인 "+total],["market","설치 후보"],["mcp","MCP "+(data?.mcp.length??0)]].map(([key,text])=>
      tab(key,text,key===category,()=>{v.category=key;v.field.set_value("");}))).child(input(v.field)),
  ];
  if(v.confirm) {
    const q=v.confirm;
    blocks.push(note(device(v.on,DEVICE)+" · "+v.runtime+" · "+q.name+" · "+verbs[q.action]),
      line().child(label(q.action==="install"||q.action==="update"?"신뢰하는 출처인지 확인하세요. 코드를 내려받습니다.":"이 기기의 사용자 설정이 바뀝니다."))
        .child(button("cancel","취소",(_,cx)=>{v.confirm=null;cx.notify();}))
        .child(button("confirm","확인 후 "+verbs[q.action],(_,cx)=>{v.confirm=null; loadExtensions(v,cx,q);},true,!v.busy)));
  } else blocks.push(note(category==="mcp" ? "Codex는 CLI 설정, Claude는 CLI가 보고한 연결 상태를 확인합니다." :
    category==="market" ? "등록된 마켓의 로컬 목록입니다. 인증이 필요한 항목은 CLI에서 확인하세요." :
    "사용자 범위 · Codex는 config.toml 등록 기준입니다. 변경 후 새 세션에서 확인하세요."));
  const cards=rows.slice(v.page*perPage,(v.page+1)*perPage).map((item,i)=>{
    const actions = category==="mcp"?["check"]:item.state==="미설치"?["install"]:
      [item.state==="ON"?"disable":"enable",...(v.runtime==="Claude"?["update"]:[])];
    return row("ext-"+i).child(label(item.name)).child(note([item.version||item.available,item.state].filter(Boolean).join(" · ")))
      .children(actions.map(action=>button(action+i,verbs[action],(_,cx)=>{
        const q={action,name:item.name,state:item.state};
        if(action==="check") loadExtensions(v,cx,q); else v.confirm=q;
        cx.notify();
      },false,!v.busy&&!v.confirm)));
  });
  blocks.push(list("extensions-"+v.runtime+category+v.page).children(cards.length?cards:[note(v.busy?"조회 중…":"표시할 항목이 없습니다.")]),
    line().child(label(rows.length+"개"+(data?.warnings.length?" · 확인 불가 마켓 "+data.warnings.length+"개":"")))
      .child(button("prev","이전",(_,cx)=>{v.page--;cx.notify();},false,v.page>0))
      .child(note((v.page+1)+" / "+Math.max(1,Math.ceil(rows.length/perPage))))
      .child(button("next","다음",(_,cx)=>{v.page++;cx.notify();},false,(v.page+1)*perPage<rows.length)));
  return blocks;
}
