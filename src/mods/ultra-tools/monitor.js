import {div, PathBuilder} from "gpui-kit";
import {v_flex} from "gpui-base";
import {exec, hc, machines, panes, run, shared, spaces, terminalRows, terminals, theme, window as appWindow} from "herdr";
import {DEVICE} from "./release.js";
import {PM_KEY,monitorReadings} from "./quota-policy.js";
import {button, device, input, label, line, list, note, row} from "./ui.js";

const reader = "import os,runpy,pathlib; runpy.run_path(str(pathlib.Path(os.environ.get('HERDR_APP_HOME') or pathlib.Path.home()/'.config/herdr-app')/'mods/ultra-tools/monitor.py'),run_name='__main__')";
const INTERVAL = 20000;
const MAX_AGE = 3600000;
const fmtMemory = bytes => bytes == null ? "—" : bytes >= 1073741824 ? (bytes/1073741824).toFixed(1)+" GB" : Math.round(bytes/1048576)+" MB";
const fmtCpu = value => Number.isFinite(value) ? value.toFixed(1)+"%" : "—";

export function rootsForMachine(all, on) {
  const seen = new Set();
  return all.filter(t => t.state === "live" && (on ? t.address?.startsWith(on+"/") : !t.address?.includes("/")))
    .map(t => ({address:t.address, pid:Number(t.foreground?.pid || t.pid), created:t.created_ms}))
    .filter(t => Number.isSafeInteger(t.pid) && t.pid > 1 && !seen.has(t.pid) && !!seen.add(t.pid));
}

async function currentTerminals(on) {
  const visible=new Set(panes().map(p=>p.terminal).filter(Boolean));
  const candidates=terminals().filter(t=>t.state==="live" && visible.has(t.address) &&
    (on ? t.address?.startsWith(on+"/") : !t.address?.includes("/"))).slice(0,50);
  const detailed=[];
  // hc ls exposes compact rows; get supplies the live process PID and creation identity.
  for(let i=0;i<candidates.length;i+=8){
    const batch=await Promise.allSettled(candidates.slice(i,i+8).map(t=>hc(["get","--json",t.address])));
    for(let j=0;j<batch.length;j++){
      const result=batch[j];
      if(result.status!=="fulfilled" || result.value.code!==0) continue;
      try { detailed.push(JSON.parse(result.value.stdout)); } catch {}
    }
  }
  return rootsForMachine(detailed,on);
}

export const readings=monitorReadings;

export function ringPath(percent, size=68) {
  const radius=size/2-6, center=size/2, segments=Math.max(1, Math.round(48*Math.max(0,Math.min(100,percent))/100));
  let path=PathBuilder.stroke(7);
  for (let i=0; i<=segments; i++) {
    const angle=-Math.PI/2+Math.PI*2*i/48;
    const x=center+radius*Math.cos(angle), y=center+radius*Math.sin(angle);
    path=i===0?path.move_to(x,y):path.line_to(x,y);
  }
  return path.build();
}

function circle(percent,color,id) {
  const t=theme(), size=68, painter=globalThis.window?.paint_path;
  if (typeof painter !== "function") return line().child(note(id)).child(note(Math.round(percent)+"%"));
  const back=ringPath(100,size), foreground=percent>0?ringPath(percent,size):null;
  return div().relative().size(size).flex_none()
    .child(globalThis.window.paint_path(back,t.border).absolute().left(0).top(0).size_full())
    .when(!!foreground,e=>e.child(globalThis.window.paint_path(foreground,color).absolute().left(0).top(0).size_full()))
    .child(div().absolute().left(0).top(22).w_full().text_center().font_semibold().text_size(15)
      .text_color(color).child(Math.round(percent)+"%"));
}

function sourceRows(data, roots, on) {
  const lookup = new Map(roots.map(r=>[r.pid,r]));
  const present = new Map(panes().filter(p=>p.terminal).map(p=>[p.terminal,p]));
  const projects = spaces();
  const live = new Set(terminals().filter(t=>t.state==="live").map(t=>t.address));
  return (data?.groups??[]).flatMap(group => {
    const root=lookup.get(group.root);
    if(!root || !live.has(root.address)) return [];
    const pane=present.get(root.address);
    const space=pane?projects.find(s=>s.tabs?.some(t=>t.id===pane.tab)):null;
    return group.processes.map(p=>({...p,root:root.pid,root_born:group.root_born,
      address:root.address,pane:pane?.pane??null,project:space?.name??"",
      terminal_created:root.created,machine:device(on,DEVICE)}));
  });
}

export class Monitor {
  constructor(host) {
    this.host=host;
    this.on=host.on??null;
    this.tab="processes";
    this.data=null;
    this.rows=[];
    this.confirm=null;
    this.selected=null;
    this.generation=0;this.page=0;
    this.previous=new Map();
    this.sampleAt=0;
  }
  start(cx) {
    this.load(cx);
    cx.timer.every(INTERVAL,cx=>{
      if(this.host.closed || !appWindow()?.visible || this.tab==="usage" || this.host.busy) return;
      this.load(cx);
    });
  }
  close() { this.generation++; this.data=null; this.rows=[]; }
  select(on,cx) {
    if (on===this.on || this.host.busy) return;
    this.extraUsage=null;this.page=0;
    this.on=on; this.data=null; this.rows=[]; this.selected=null; this.confirm=null;
    this.previous.clear(); this.load(cx);
  }
  load(cx) {
    if (this.host.closed || this.host.busy || !machines().some(m=>m.name===this.on && m.layout==="ready")) return;
    const serial=++this.generation, on=this.on;
    this.host.job(cx,async()=>{
      const roots=await currentTerminals(on);
      if(this.host.closed || serial!==this.generation || on!==this.on) return;
      const r=await exec(device(on,DEVICE)==="Mac"?"python3":"python",
        ["-I","-B","-X","utf8","-c",reader,JSON.stringify({roots:roots.map(x=>x.pid)})],{on,timeout:17000});
      if (r.code!==0) throw Error(device(on,DEVICE)+"의 실행 현황을 읽지 못했습니다.");
      const data=JSON.parse(r.stdout);
      if(data.error || !Array.isArray(data.groups) || !data.system) throw Error(data.error||"응답 형식 오류");
      if(this.host.closed || serial!==this.generation || on!==this.on) return;
      const rows=sourceRows(data,roots,on), elapsed=(data.at-this.sampleAt)/1000;
      for (const p of rows) {
        const prev=this.previous.get(p.pid+":"+p.born);
        if(p.cpu_time!=null && prev && elapsed>0 && p.cpu_time>=prev)
          p.cpu=100*(p.cpu_time-prev)/elapsed;
      }
      this.previous=new Map(rows.filter(p=>p.cpu_time!=null).map(p=>[p.pid+":"+p.born,p.cpu_time]));
      this.sampleAt=data.at; this.rows=rows; this.data=data; this.confirm=null;
      if(this.selected && !rows.some(x=>x.address===this.selected)) this.selected=null;
    });
  }
  async stop(item,cx) {
    const h=this.host;
    if(!this.confirm || this.confirm.pid!==item.pid || this.confirm.born!==item.born ||
       this.confirm.address!==item.address || this.confirm.root_born!==item.root_born) return;
    this.confirm=null;
    const lookup=await hc(["get","--json",item.address]);
    const current=lookup.code===0?JSON.parse(lookup.stdout):null;
    if(!current || current.state!=="live" || current.created_ms!==item.terminal_created ||
       Number(current.foreground?.pid || current.pid)!==item.root ||
       !this.rows.some(p=>p.pid===item.pid && p.born===item.born && p.address===item.address))
      throw Error("터미널 또는 프로세스가 바뀌었습니다. 새로고침하세요.");
    const r=await exec(device(this.on,DEVICE)==="Mac"?"python3":"python",
      ["-I","-B","-X","utf8","-c",reader,JSON.stringify({op:"stop",target:{pid:item.pid,
        root:item.root,born:item.born,root_born:item.root_born,name:item.name}})],{on:this.on,timeout:12000});
    if(r.code!==0 || JSON.parse(r.stdout).stopped!==item.pid) throw Error("중지 상태를 확인하지 못했습니다. 새로고침하세요.");
    if(!h.closed){h.message=item.name+" 중지 요청을 보냈습니다. 새로고침으로 종료 상태를 확인하세요.";
      this.rows=this.rows.filter(p=>p.pid!==item.pid || p.born!==item.born);cx.notify();}
  }
  output() {
    if(!this.selected) return [];
    const info=terminalRows(this.selected,0,1);
    if(!info) return [note("이 화면에 연결된 터미널 출력이 없습니다. 터미널로 이동해 확인하세요.")];
    const tail=terminalRows(this.selected,Math.max(0,info.total-30),30);
    return (tail?.rows??[]).map((r,i)=>div().id("output-"+i).flex_none().whitespace_pre().font_family("monospace")
      .text_size(11).child(r.cells.map(c=>c.text||" ").join("").slice(0,240)));
  }
  processView(cx) {
    const q=this.host.field.value().trim().toLowerCase();
    const filtered=this.rows.filter(p=>[p.name,p.project,p.address,p.machine,p.pid].join(" ").toLowerCase().includes(q));
    if(q!==this.query){this.page=0;this.query=q;}
    const pages=Math.max(1,Math.ceil(filtered.length/16));
    this.page=Math.min(this.page,pages-1);
    const shown=filtered.slice(this.page*16,this.page*16+16);
    const cards=shown.map((p,i)=>{
      const armed=this.confirm?.pid===p.pid && this.confirm?.born===p.born;
      const title=line().child(label(p.name.split(/[\\/]/).pop()+"  ·  PID "+p.pid+"  ·  "+p.machine).tooltip(p.name))
        .child(note("CPU "+fmtCpu(p.cpu)+"  RAM "+fmtMemory(p.rss)));
      const actions=line().child(note(String(p.project).slice(0,65)+"  ·  "+p.address))
        .child(button("focus-"+i,"터미널",()=>{if(p.pane){this.host.dismiss();run("pane.focus",{pane:p.pane});}},false,!!p.pane))
        .child(button("log-"+i,"출력",(_,cx)=>{this.selected=p.address;cx.notify();},this.selected===p.address,!!p.pane))
        .child(button("stop-"+i,armed?"중지 확인":"중지",(_,cx)=>{
          if(armed) this.host.job(cx,()=>this.stop(p,cx));
          else {this.confirm=p;cx.notify();}
        },armed,!this.host.busy && p.pid!==p.root && !!p.born && !!p.root_born));
      return v_flex().id("monitor-process-"+i).flex_none().gap(3).p(9).rounded(7)
        .bg(theme().surface).border_1().border_color(armed?theme().blocked:theme().border)
        .child(title).child(actions)
        .when(armed,e=>e.child(note("이 하위 프로세스를 종료합니다. 다시 클릭하면 실행됩니다.").text_color(theme().blocked)));
    });
    const processList=list("monitor-processes").children(cards)
      .when(!shown.length,e=>e.child(note(this.host.busy?"조회 중…":this.data?"표시할 프로세스가 없습니다.":"새로고침을 눌러 확인하세요.")))
      .when(!!this.selected,e=>e.child(v_flex().flex_none().gap(2).p(9).bg(theme().background)
        .children(this.output())));
    return [line().child(input(this.host.field)).child(button("monitor-refresh","새로고침",(_,cx)=>this.load(cx),false,!this.host.busy)),
      note("Herdr 터미널에 연결된 프로세스 "+filtered.length+"개 · 실행 중인 명령의 내부 파이프 출력은 터미널에서 확인하세요."),
      processList,
      line().child(button("prev","이전",(_,ctx)=>{this.page--;this.confirm=null;ctx.notify();},false,this.page>0))
        .child(note((this.page+1)+" / "+pages+"쪽"))
        .child(button("next","다음",(_,ctx)=>{this.page++;this.confirm=null;ctx.notify();},false,this.page+1<pages))
        .when(!!this.confirm,e=>e.child(button("cancel-stop","중지 취소",(_,cx)=>{this.confirm=null;cx.notify();})))];
  }
  systemView(cx) {
    const s=this.data?.system, t=theme();
    return [line().child(label("시스템 자원 · "+device(this.on,DEVICE)))
      .child(button("system-refresh","새로고침",(_,cx)=>this.load(cx),false,!this.host.busy)),
      s?v_flex().gap(17).p(20).rounded(9).bg(t.surface)
        .child(line().gap(18).child(s.cpu==null?div().size(68).rounded_full().border(6).border_color(t.border):circle(s.cpu,t.accent,"CPU"))
          .child(label("CPU  "+fmtCpu(s.cpu))))
        .child(line().gap(18).child(circle(s.total?100*s.used/s.total:0,t.done,"RAM"))
          .child(label("메모리  "+fmtMemory(s.used)+" / "+fmtMemory(s.total)))):
        note(this.host.busy?"기기 자원을 조회 중입니다.":"새로고침을 눌러 자원을 확인하세요."),
      note("CPU는 현재 선택한 기기의 전체 사용률입니다. 수치는 화면이 열려 있을 때만 갱신됩니다.")];
  }
  quotas(cx) {
    const on=this.on;
    this.host.job(cx,async()=>{
      const r=await exec("agy",["usage","--json"],{on,timeout:22000});
      if(this.host.closed||this.on!==on)return;
      if(r.code!==0)throw Error("선택한 기기의 AGY 로그인을 확인하세요.");
      const groups=JSON.parse(r.stdout)?.command?.data?.groups??[];
      this.extraUsage=groups.flatMap(g=>(g.buckets??[]).filter(b=>b.window==="weekly" &&
        Number.isFinite(b.remaining_fraction)&&b.remaining_fraction>=0&&b.remaining_fraction<=1)
        .map(b=>({name:"AGY · "+g.name,pct:(1-b.remaining_fraction)*100,at:Date.now(),
          resets:Date.parse(b.reset_time),source:"주간 한도"})));
      if(!this.extraUsage.length)throw Error("AGY에서 주간 한도를 확인하지 못했습니다.");
    });
  }
  usageView() {
    const t=theme(), local=this.on===null;
    const pm=shared(PM_KEY);
    const data=readings({at:pm?.at,...pm?.providers},this.data?.usage,Date.now(),local);
    const ids=["Codex","Claude","Grok"];
    const live=this.extraUsage?.filter(x=>Date.now()-x.at<MAX_AGE&&(!x.resets||x.resets>Date.now()));
    if(live?.length)for(const group of live){data[group.name]=group;ids.push(group.name);}
    else ids.push("AGY");
    return [line().child(label(device(this.on,DEVICE)+" · 최근 사용량 기록"))
      .child(button("agy-usage","AGY 한도 조회",(_,cx)=>this.quotas(cx),false,!this.host.busy)),
      list("monitor-usage").children(ids.map((name,i)=>{
        const r=data[name], color=[t.accent,t.ansi3,t.ansi4,t.ansi5][i%4];
        return line().id("usage-"+i).h(95).flex_none().p(12).gap(16).rounded(8).bg(t.surface)
          .child(r?circle(r.pct,color,name):div().size(68).rounded_full().border(6).border_color(t.border))
          .child(v_flex().gap(7).child(label(name).font_semibold())
            .child(note(r?Math.round(r.pct)+"% 사용 · "+r.source:"연결된 사용량 기록 없음"))
            .child(note(r?(r.resets?"초기화 "+new Date(r.resets).toLocaleString():"초기화 시각 미제공"):"수치가 없으면 0%로 표시하지 않습니다.")));
      }))];
  }
  render(cx) {
    return [line().children([["processes","실행 현황"],["system","CPU · 메모리"],["usage","사용량"]].map(([id,title])=>
      button("monitor-tab-"+id,title,(_,cx)=>{this.tab=id;this.confirm=null;cx.notify();},this.tab===id)))
      .child(div().flex_1()).children(machines().filter(m=>m.layout==="ready").map((m,i)=>
        button("monitor-machine-"+i,device(m.name,DEVICE),(_,cx)=>this.select(m.name,cx),this.on===m.name,!this.host.busy))),
      ...(this.tab==="processes"?this.processView(cx):this.tab==="system"?this.systemView(cx):this.usageView())];
  }
}
