import {appHome, exec, focused, home, panes, run, terminalRows} from "herdr";
import {DEVICE} from "./release.js";
import {origins, webUrl} from "./model.js";
import {button, input, label, line, list, note, row, device} from "./ui.js";

export function suggestions(id) {
  if (!id) return [];
  const n = terminalRows(id,0,1)?.total;
  return n ? origins(terminalRows(id,Math.max(0,n-100),100)?.rows ?? []) : [];
}
function validate(v) {
  if (!v.terminal || focused()?.terminal!==v.terminal || !panes().some(p=>p.terminal===v.terminal))
    throw Error("미리볼 세션에서 다시 여세요.");
}
const mac = v => device(v.on,DEVICE)==="Mac";

async function execute(on, cmd, args, seconds=20) {
  const r = await exec(cmd,args,{on,timeout:seconds*1000});
  if (r.code!==0) throw Error(cmd+" 실행 실패 · 설치 또는 연결 상태를 확인하세요.");
  return r.stdout.trim();
}

export async function openWeb(v) {
  validate(v);
  const url = webUrl(v.field.value());
  if (DEVICE==="Mac" && v.on===null) {
    await execute(null,"env",["HERDR_APP_HOME="+appHome(),"COCKPIT_FRONTEND=app","HC_TERMINAL_ID="+v.terminal,
      home()+"/.local/bin/cockpit","browse",url],28);
  } else if (mac(v)) {
    await execute(v.on,"open",[url]);
  } else {
    // Keep loopback on its own machine. Do not build a command string from the URL.
    await execute(v.on,"explorer.exe",[url]);
  }
  v.dismiss();
}

async function loadDevices(v) {
  validate(v);
  v.devices = [];
  if (mac(v)) {
    const result = JSON.parse(await execute(v.on,"xcrun",["simctl","list","devices","available","-j"]));
    for (const [os,devices] of Object.entries(result.devices))
      for (const d of devices) if (os.includes("iOS") && /^[a-f0-9-]{36}$/i.test(d.udid))
        v.devices.push({name:d.name+" · "+os.split(".").pop()+" · "+d.state, id:d.udid, boot:d.state==="Booted"});
    if (!v.devices.length) v.message="사용 가능한 iOS 시뮬레이터가 없습니다. Xcode에서 런타임을 확인하세요.";
  } else {
    const result = await execute(v.on,"adb",["devices"]);
    for (const l of result.split(/\r?\n/)) {
      const match = /^([a-z0-9][\w.:-]+)\s+device\s*$/i.exec(l);
      if (match) v.devices.push({id:match[1],name:"Android · "+match[1]});
    }
    if (!v.devices.length) v.message="연결된 Android 기기 또는 실행 중인 에뮬레이터가 없습니다.";
  }
}
async function mirror(v,d) {
  validate(v);
  if (mac(v)) {
    if (!d.boot) await execute(v.on,"xcrun",["simctl","boot",d.id],60);
    await execute(v.on,"open",["-a","Simulator","--args","-CurrentDeviceUDID",d.id]);
  } else {
    // Use the interactive desktop so the viewer survives when the Core exec job exits.
    const script = "$ErrorActionPreference='Stop';$p=(Get-Command scrcpy.exe).Source;"+
      "(New-Object -ComObject Shell.Application).ShellExecute($p,'--serial "+d.id+"','','open',1)";
    await execute(v.on,"powershell.exe",["-NoProfile","-NonInteractive","-Command",script]);
  }
  v.message="기기 화면 열기를 요청했습니다.";
}

export function preview(v) {
  const cockpit = DEVICE==="Mac" && !v.on;
  const who = device(v.on,DEVICE);
  const disabled = v.busy || !v.terminal;
  const blocks = [
    note(cockpit ? "현재 세션 옆에서 Cockpit으로 엽니다." : who+" 기기의 기본 브라우저에서 엽니다. localhost도 "+who+"에서 연결합니다."),
    line().child(input(v.field)).child(button("go",cockpit?"Cockpit 열기":who+"에서 열기",
      (_,cx)=>v.job(cx,()=>openWeb(v)),true,!disabled && !!v.field.value().trim())),
    note("최근 터미널 출력에서 찾은 개발 서버  ·  주소를 선택한 뒤 열기를 누르세요."),
    list("urls").children(v.urls.length ? v.urls.map((url,i)=>row("url-"+i).cursor_pointer()
      .on_click((_,cx)=>{v.field.set_value(url); cx.notify();}).child(label(url))) : [note("감지된 주소가 없습니다. 직접 입력하세요.")]),
  ];
  if (cockpit) blocks.push(line().child(label("휴대폰 · 태블릿 · 데스크톱 크기는 Cockpit 상단에서 선택하세요."))
    .child(button("show-browser","기존 브라우저 보기",()=>{
      v.dismiss();
      run("layout.select",{stack:"panel-body",child:"web"});
      run("layout.show",{id:"panel-body"});
      run("layout.show",{id:"panel"});
    })));
  blocks.push(line().child(label(mac(v)?"iOS Simulator":"Android · scrcpy"))
      .child(button("load","기기 조회",(_,cx)=>v.job(cx,()=>loadDevices(v)),false,!disabled)),
    note("네이티브 앱은 기기에서 실행한 화면을 별도 창으로 봅니다. 프로젝트 빌드나 설치는 실행하지 않습니다."),
    list("devices").children((v.devices??[]).map((d,i)=>row("device-"+i).child(label(d.name))
      .child(button("mirror-"+i,"화면 열기",(_,cx)=>v.job(cx,()=>mirror(v,d)),false,!disabled)))));
  return blocks;
}
