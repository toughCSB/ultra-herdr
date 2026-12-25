import {mkdir,writeFile,rename,readFile,unlink,chmod} from 'node:fs/promises';
import {existsSync,statSync,openSync,readSync,closeSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);

function isShimScript(file) {
 try {
  const st = statSync(file);
  if (!st.isFile() || st.size <= 0 || st.size > 8192) return false;
  const fd = openSync(file, 'r');
  try {
   const buf = Buffer.alloc(Math.min(st.size, 2048));
   const n = readSync(fd, buf, 0, buf.length, 0);
   return buf.subarray(0, n).toString('utf8').includes('agent-colors-host.cjs');
  } finally {
   closeSync(fd);
  }
 } catch {
  return false;
 }
}

function findInstalledAgentExe(exe, homeDir, env = process.env, platform = process.platform) {
 const shimDir = path.resolve(path.join(homeDir, '.config', 'herdr-app', 'bin'));
 const norm = d => (platform === 'win32' ? path.resolve(d).toLowerCase() : path.resolve(d));
 if (platform !== 'win32' && exe === 'agy') {
  const nativeAgy = path.join(homeDir, '.local', 'share', 'antigravity-cli', 'agy-native');
  if (existsSync(nativeAgy)) return nativeAgy;
 }
 const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
 const rawDirs = String(env[pathKey] || '').split(path.delimiter).filter(Boolean);
 const extraDirs = platform === 'win32'
  ? [
     path.join(homeDir, '.local', 'bin'),
     path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'agy', 'bin'),
     path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'Programs', 'claude'),
     path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'npm'),
    ]
  : [path.join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
 const hasWinExt = /\.(?:exe|cmd|bat|com)$/i.test(exe);
 const exts = platform === 'win32' ? (hasWinExt ? [''] : ['.exe', '.cmd', '.bat', '.com']) : [''];
 for (const dir of [...rawDirs, ...extraDirs]) {
  if (norm(dir) === norm(shimDir)) continue;
  for (const ext of exts) {
   const full = path.join(dir, exe + ext);
   if (existsSync(full) && !isShimScript(full)) return full;
  }
 }
 return null;
}

export async function syncLocalColorShims(homeDir, env = process.env, platform = process.platform) {
 const appDir = path.join(homeDir, '.config', 'herdr-app');
 const hostScript = path.join(appDir, 'mods', 'ultra-chrome', 'agent-colors-host.cjs');
 if (!existsSync(hostScript)) return;
 const binDir = path.join(appDir, 'bin');
 await mkdir(binDir, { recursive: true });
 const agyExe = findInstalledAgentExe('agy', homeDir, env, platform);
 const claudeExe = findInstalledAgentExe('claude', homeDir, env, platform);
 for (const [kind, exeName, found] of [
  ['agy', 'agy', agyExe],
  ['claude', 'claude', claudeExe],
 ]) {
  if (!found) continue;
  if (platform === 'win32') {
   const target = path.join(binDir, exeName + '.cmd');
   const oscLine = kind === 'agy'
    ? ['if defined HC_TERMINAL_ID if not defined AGY_CLI_OSC7501 set "AGY_CLI_OSC7501=on"']
    : [];
   const body = [
    '@echo off',
    ...oscLine,
    'set "ULTRA_COLOR_HOST=%USERPROFILE%\\.config\\herdr-app\\mods\\ultra-chrome\\agent-colors-host.cjs"',
    'if exist "%ULTRA_COLOR_HOST%" (',
    '  where node >nul 2>nul',
    '  if not errorlevel 1 (',
    `    node "%ULTRA_COLOR_HOST%" ${kind} ${exeName} %*`,
    '    exit /b %ERRORLEVEL%',
    '  )',
    ')',
    `"${found}" %*`,
    'exit /b %ERRORLEVEL%',
    '',
   ].join('\r\n');
   let prev = '';
   try { prev = await readFile(target, 'utf8'); } catch {}
   if (prev !== body) {
    const tmp = target + '.' + process.pid + '.tmp';
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, target);
   }
  } else {
   const target = path.join(binDir, exeName);
   const body = [
    '#!/bin/sh',
    'host="$HOME/.config/herdr-app/mods/ultra-chrome/agent-colors-host.cjs"',
    'if [ -f "$host" ]; then',
    '  for nb in /opt/homebrew/bin/node /usr/local/bin/node node; do',
    '    if command -v "$nb" >/dev/null 2>&1; then',
    `      exec "$nb" "$host" ${kind} ${exeName} "$@"`,
    '    fi',
    '  done',
    'fi',
    `exec "${found}" "$@"`,
    '',
   ].join('\n');
   let prev = '';
   try { prev = await readFile(target, 'utf8'); } catch {}
   if (prev !== body) {
    const tmp = target + '.' + process.pid + '.tmp';
    await writeFile(tmp, body, { encoding: 'utf8', mode: 0o755 });
    await chmod(tmp, 0o755);
    await rename(tmp, target);
   }
  }
 }
}

const PORTABLE_COLOR_HOST_BOOT =
 "const p=require('path').join(require('os').homedir(),'.config','herdr-app','mods','ultra-chrome','agent-colors-host.cjs');" +
 "if(require('fs').existsSync(p))require(p).runCli();" +
 "else{const r=require('child_process').spawnSync(process.argv[2],process.argv.slice(3),{stdio:'inherit'});process.exit(r.status??1);}";

export function portableColorHostRun(kind, exeName) {
 return ['node', '-e', PORTABLE_COLOR_HOST_BOOT, kind, exeName];
}

async function syncLocalProgramsJson(homeDir, env = process.env, platform = process.platform) {
 const appDir = path.join(homeDir, '.config', 'herdr-app');
 const hostScript = path.join(appDir, 'mods', 'ultra-chrome', 'agent-colors-host.cjs');
 if (!existsSync(hostScript)) return;
 const agyExe = findInstalledAgentExe('agy', homeDir, env, platform);
 const claudeExe = findInstalledAgentExe('claude', homeDir, env, platform);
 if (!agyExe && !claudeExe) return;
 const file = path.join(appDir, 'programs.json');
 let doc = {};
 try {
  doc = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
 } catch (err) {
  if (err.code !== 'ENOENT') return;
 }
 if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return;
 const programs = doc.programs && typeof doc.programs === 'object' && !Array.isArray(doc.programs)
  ? { ...doc.programs }
  : {};
 let changed = false;
 for (const [key, kind, exeName, found] of [
  ['antigravity', 'agy', 'agy', agyExe],
  ['claude', 'claude', 'claude', claudeExe],
 ]) {
  if (!found) continue;
  const desiredRun = portableColorHostRun(kind, exeName);
  const prev = programs[key] && typeof programs[key] === 'object' ? programs[key] : {};
  if (JSON.stringify(prev.run) !== JSON.stringify(desiredRun)) {
   programs[key] = { ...prev, run: desiredRun };
   changed = true;
  }
 }
 if (!changed) return;
 const next = { ...doc, programs };
 const tmp = file + '.' + process.pid + '.tmp';
 try {
  await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
 } catch {
  await unlink(tmp).catch(() => {});
 }
}

async function writeRemote(on,ids,profile,execRemote){
 const payload=Buffer.from(JSON.stringify({profile:{...profile,remoteViewer:true},ids})).toString('base64');
 const code=`from pathlib import Path
import json,base64,os,shutil
p=json.loads(base64.b64decode('${payload}'))
app=Path.home()/'.config/herdr-app'
d=app/'.ultra-terminal-colors'
d.mkdir(parents=True,exist_ok=True)
written=0
for t in p['ids']:
 f=d/(t+'.json')
 tmp=f.with_suffix('.'+str(os.getpid())+'.tmp')
 try:
  tmp.write_text(json.dumps(dict(p['profile'],terminal=t)),encoding='utf8')
  os.replace(tmp,f)
  written+=1
 except OSError:
  try: tmp.unlink(missing_ok=True)
  except OSError: pass
host=app/'mods/ultra-chrome/agent-colors-host.cjs'
node_bin=shutil.which('node')
boot="const p=require('path').join(require('os').homedir(),'.config','herdr-app','mods','ultra-chrome','agent-colors-host.cjs');if(require('fs').existsSync(p))require(p).runCli();else{const r=require('child_process').spawnSync(process.argv[2],process.argv.slice(3),{stdio:'inherit'});process.exit(r.status??1);}"
if host.is_file() and node_bin:
 pf=app/'programs.json'
 try:
  doc=json.loads(pf.read_text(encoding='utf-8-sig')) if pf.is_file() else {}
  if isinstance(doc,dict):
   progs=dict(doc.get('programs') or {})
   ch=False
   for key,kind,exe in (('antigravity','agy','agy'),('claude','claude','claude')):
    found=shutil.which(exe) or (str(Path.home()/'AppData/Local/agy/bin/agy.exe') if exe=='agy' and (Path.home()/'AppData/Local/agy/bin/agy.exe').is_file() else None)
    if found:
     want=['node','-e',boot,kind,exe]
     cur=dict(progs.get(key) or {})
     if cur.get('run')!=want:
      cur['run']=want;progs[key]=cur;ch=True
   if ch:
    doc['programs']=progs
    ptmp=pf.with_suffix('.'+str(os.getpid())+'.tmp')
    ptmp.write_text(json.dumps(doc,ensure_ascii=False,indent=2)+'\\n',encoding='utf-8')
    os.replace(ptmp,pf)
 except Exception: pass
print(json.dumps(dict(written=written)))
`;
 const run=bin=>execRemote('hc',['exec','--on',on,bin,'-c',code],{timeout:12000,maxBuffer:65536});
 let result;
 try{result=await run('python');}
 catch(error){
  // Retry only a missing executable. A lost reply may follow a successful write.
  if(!/"kind"\s*:\s*"spawn_failed"/.test(error.stderr??'')||!/cannot start python:.*(?:No such file|not found)/i.test(error.stderr??''))throw error;
  result=await run('python3');
 }
 const count=JSON.parse(result.stdout).written;
 if(!Number.isInteger(count)||count<0||count>ids.length)throw new Error('Invalid remote write count');
 return count;
}

async function writeLocal(dir,terminal,profile){
 const file=path.join(dir,terminal+'.json'),tmp=file+'.'+process.pid+'.tmp';
 try{
  const current=JSON.parse(await readFile(file,'utf8'));
  if(current.remoteViewer===true&&!['ultra-nova','ultra-ray'].includes(current.name)&&current.expires>Date.now())return 'protected';
 }catch(error){
  if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;
 }
 try{
  await writeFile(tmp,JSON.stringify({...profile,terminal,remoteViewer:false}));
  await rename(tmp,file);
 }catch(error){
  await unlink(tmp).catch(()=>{});
  throw error;
 }
 return 'written';
}

// Keep the existing input surface even for HUD processes started before the theme change.
export const composerBase=(name,background)=>name==='ultra-nova'?'#10141f':background;

const OMO_USER_COLORS={
 'ultra-ray':{bg:'#bfe8ff',fg:'#061b2e'},
 'ultra-blue':{bg:'#a8e1fb',fg:'#082238'},
 'ultra-nova':{bg:'#bae6fd',fg:'#081c30'},
 'ultra-brown':{bg:'#f5e1c8',fg:'#231208'},
 'ultra-pink':{bg:'#f4a0bf',fg:'#3d0a27'},
};

async function syncLocalOmoTheme(homeDir,name){
 const colors=OMO_USER_COLORS[name]??OMO_USER_COLORS['ultra-ray'];
 const themesDir=path.join(homeDir,'.omo','agent','themes');
 for(const target of ['ultra-herdr.json','herdr-contrast.json']){
  const file=path.join(themesDir,target);
  try{
   const parsed=JSON.parse(await readFile(file,'utf8'));
   if(!parsed||typeof parsed!=='object')continue;
   parsed.vars={...(parsed.vars??{}),userMsgBg:colors.bg};
   parsed.colors={...(parsed.colors??{}),userMessageBg:'userMsgBg',userMessageText:colors.fg};
   const tmp=file+'.'+process.pid+'.tmp';
   await writeFile(tmp,JSON.stringify(parsed,null,2)+'\n');
   await rename(tmp,file);
  }catch{}
 }
}

export async function publish(request,{homeDir=homedir(),execRemote=exec}={}){
 const {name,background,foreground,addresses}=request;
 if(![background,foreground].every(c=>/^#[0-9a-f]{6}$/i.test(c)))throw new Error('Invalid terminal colors');
 let ansi=[];try{ansi=JSON.parse(await readFile(path.join(homeDir,'.config/herdr-app/themes',name+'.json'),'utf8')).ansi??[];}catch{}
 const groups=new Map(),summary={written:0,protected:0,failed:0,skipped:0};
 for(const a of new Set(addresses)){
  if(typeof a!=='string'||!/^(?:[^/]+\/)?t[0-9a-z]+$/.test(a)){summary.skipped++;continue;}
  const at=a.lastIndexOf('/'),on=at<0?'':a.slice(0,at),id=a.slice(at+1);
  // A remote PTY shares one input surface across viewers. A local Nova choice
  // must not repaint the other machine's Brown, Pink or Blue composer.
  if(on && ['ultra-nova','ultra-ray'].includes(name)){summary.skipped++;continue;}
  if(!groups.has(on))groups.set(on,[]);
  groups.get(on).push(id);
 }
 const profile={v:1,name,background:composerBase(name,background),foreground,ansi,expires:Date.now()+120000};
 let failure;
 await Promise.all([...groups].map(async([on,ids])=>{
  try{
   if(on){
    const written=await writeRemote(on,ids,profile,execRemote);
    summary.written+=written;
    summary.failed+=ids.length-written;
    return;
   }
   const dir=path.join(homeDir,'.config/herdr-app/.ultra-terminal-colors');
   await mkdir(dir,{recursive:true});
   for(const terminal of ids){
    try{summary[await writeLocal(dir,terminal,profile)]++;}
    catch(error){summary.failed++;failure??=error;}
   }
   await syncLocalOmoTheme(homeDir,name);
   await syncLocalProgramsJson(homeDir);
   await syncLocalColorShims(homeDir);
  }catch(error){summary.failed+=ids.length;failure??=error;}
 }));
 if(summary.failed)throw Object.assign(failure??new Error('Partial palette write'),{summary});
 return summary;
}

export {syncLocalProgramsJson};

if(process.argv[1]&&import.meta.url.endsWith('/'+path.basename(process.argv[1]))){
 if(process.argv[2]==='--sync-programs'){
  Promise.all([syncLocalProgramsJson(homedir()),syncLocalColorShims(homedir())]).then(()=>console.log(JSON.stringify({synced:true}))).catch(e=>{
   console.error(String(e));
   process.exitCode=1;
  });
 }else{
  publish(JSON.parse(process.argv[2])).then(r=>console.log(JSON.stringify(r))).catch(e=>{
   if(e.summary)console.log(JSON.stringify(e.summary));
   console.error('Terminal color sync failed');
   process.exitCode=1;
  });
 }
}
