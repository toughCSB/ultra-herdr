import {knownAgents, machines, spaces, pickFolder, exec, run, shared, theme} from "herdr";
import {div} from "gpui-kit";
import {DEVICE} from "./release.js";
import {resolveArchive} from "./archive-state.js";
import {novaEnabled, programIcon} from "./nova.js";
import {agentOptions, launchPlan, projectMatches} from "./model.js";
import {button, input, label, line, list, note, row, device} from "./ui.js";

const archive = () => shared("ultra.archive.v1");
const ready = m => machines().some(x => x.name === m && x.layout === "ready");
const probe = `const fs=require("fs"),p=require("path"),path=process.argv[1];
if (!p.isAbsolute(path) || !fs.statSync(path).isDirectory()) process.exit(2);
const full=p.normalize(path);
const dirs=process.argv[2]==="list"?fs.readdirSync(full,{withFileTypes:true})
.filter(f=>!f.name.startsWith(".")&&(f.isDirectory()||f.isSymbolicLink()))
.map(f=>f.name).sort().slice(0,500).map(name=>({name,path:p.join(full,name)})):[];
console.log(JSON.stringify({full,parent:p.dirname(full),dirs}));`;
async function folderInfo(on, value, mode) {
  const path = value.trim().replace(/^"([^"]+)"$/, "$1");
  if (!path || !ready(on)) throw Error("기기 연결과 폴더를 확인하세요.");
  const r = await exec("node", ["-e",probe,"--",path,mode], {on, timeout:8000});
  if (r.code !== 0) throw Error("폴더가 없거나 접근할 수 없습니다. 절대 경로를 확인하세요.");
  return JSON.parse(r.stdout);
}

export function selectMachine(v, on, cx) {
  if (v.busy) return;
  v.on = on;
  v.agent = null;
  v.options = [];
  v.folders = null;
  v.destination = undefined;
  const active = spaces().find(s=>s.active && s.machine===on);
  v.field.set_value(active?.folder ?? "");
  v.job(cx, async () => {
    const [known, agy] = await Promise.all([
      knownAgents({on}),
      exec("agy",["--version"],{on,timeout:4000}).catch(()=>null)
    ]);
    v.options = agentOptions(known, agy?.code===0);
    v.agent = v.options.find(a=>a.run?.[0]==="codex") ?? v.options[0];
    if (!active?.folder) {
      const home = await exec("node",["-p","require('os').homedir()"],{on,timeout:5000});
      if (!home.code && !v.field.value()) v.field.set_value(home.stdout.trim());
    }
  });
}

export function launcher(v, cx) {
  const nova=novaEnabled(), t=theme();
  const on = v.on, path = v.field.value().trim();
  const {open, archived} = projectMatches(spaces(),archive(),on,path);
  const target = v.destination ?? (open.length===1 ? open[0].id : null);
  const active = open.find(x=>x.id===target);
  const browse = (path,cx) => v.job(cx, async () => {
    const info = await folderInfo(on,path,"list");
    v.field.set_value(info.full);
    v.folders = info;
  });
  const choose = (folder,cx) => {v.field.set_value(folder); v.folders=null; v.destination=undefined; cx.notify();};
  const click = (_,cx) => v.job(cx, async cx => {
    const folder = (await folderInfo(on,path,"check")).full;
    if (!ready(on) || on!==v.on || v.field.value().trim()!==path) throw Error("기기 또는 폴더가 바뀌었습니다.");
    const same = projectMatches(spaces(),archive(),on,folder);
    if (!target && same.open.length && v.destination!=="") {
      choose(folder,cx);
      throw Error("같은 폴더가 이미 열려 있습니다. 실행 위치를 선택하세요.");
    }
    const [command,args] = launchPlan({spaces:spaces(),archive:archive(),machine:on,folder,agent:v.agent,target,colorHost:true});
    run(command,args);
    v.dismiss();
  });
  const bindings = resolveArchive(spaces(),archive()).bySpace;
  const projects = spaces().filter(s=>s.machine===on && s.folder && !bindings.get(s.id)?.archived);
  const browseList = list("dirs").child(row("parent").cursor_pointer()
    .on_click((_,cx)=>browse(v.folders.parent,cx)).child("↑  상위 폴더"))
    .children((v.folders?.dirs??[]).map((d,i)=>row("dir-"+i).cursor_pointer()
      .on_click((_,cx)=>browse(d.path,cx)).child(label(d.name))));
  const targets = open.map((s,i)=>button("dest-"+i,s.name.slice(0,18)+" · "+s.index,
    (_,cx)=>{v.destination=s.id;cx.notify();},target===s.id,!v.busy));
  return [
    line().child(note("기기")).children(machines().filter(m=>m.layout==="ready").map((m,i)=>
      button("machine-"+i,device(m.name,DEVICE),(_,cx)=>selectMachine(v,m.name,cx),on===m.name,!v.busy))),
    line().child(input(v.field))
      .when(on===null,e=>e.child(button("choose","폴더 선택",(_,cx)=>v.job(cx,async cx=>{
        const path=await pickFolder({prompt:"선택"}); if(path) choose(path,cx);
      }),false,!v.busy)))
      .child(button("browse",v.folders?"여기 선택":"폴더 탐색",(_,cx)=>v.folders?choose(v.folders.full,cx):browse(path,cx),false,!v.busy)),
    note(v.folders ? "폴더를 누르면 안으로 이동합니다" : "열린 프로젝트  ·  경로를 직접 입력할 수도 있습니다"),
    v.folders ? browseList : list("projects").children(projects.map((s,i)=>row("project-"+i,s.id===target).cursor_pointer()
      .on_click((_,cx)=>{if(!v.busy){choose(s.folder,cx); v.destination=s.id;}})
      .child(div().w(167).truncate().child(s.name)).child(label(s.folder)))),
    line().id("agent-options").w_full().flex_wrap().child(note("실행")).children(v.options.map((a,i)=>
      button("agent-"+i,nova ? line().child(programIcon(t,a,a.name,15)).child(a.name) : a.name,(_,cx)=>{v.agent=a;cx.notify();},a===v.agent,!v.busy))),
    line().id("targets").w_full().flex_wrap().child(note("위치")).children(targets)
      .child(button("new-space","새 스페이스",(_,cx)=>{v.destination="";cx.notify();},!target && (!open.length||v.destination===""),!v.busy)),
    line().when(nova,el=>el.child(div().text_color(t.accent).font_semibold().child(device(on,DEVICE)+"  ›")))
      .child(label(active ? active.name+"  ·  새 탭" : archived&&!open.length ? "보관함에서 먼저 복원하세요" :
      open.length>1 && !target && v.destination!=="" ? "같은 경로의 프로젝트를 선택하세요" : nova ? "새 스페이스  ·  "+path : "새 스페이스  ·  "+device(on,DEVICE)))
      .child(button("start", (v.agent?.name??"작업")+" 시작",click,true, !v.busy && ready(on) && !!v.agent && !!path &&
        (!archived||!!open.length) && (!!target || !open.length || v.destination===""))),
  ];
}
