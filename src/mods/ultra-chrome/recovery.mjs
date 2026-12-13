// A kept terminal survives a lost holder as a shell, not as its former agent.
// Resume only a verified conversation after that terminal's root PID changes.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,open,mkdir,unlink,stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readCodexTask} from './task-state.mjs';
import {screenIdentity,session,observeConversation} from './conversation-state.mjs';
export {screenIdentity,session} from './conversation-state.mjs';
export const LABEL='ultra.resume';
import {TASK_LABEL,encodeTask} from './attention-state.mjs';
export {TASK_LABEL};
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const normalize=value=>{const s=String(value??'').replaceAll('\\','/').replace(/^\/\/\?\//,'').replace(/\/+$/,'');return /^[a-z]:/i.test(s)?s.toLowerCase():s;};
const shell=t=>/^(?:zsh|bash|sh|fish|pwsh|powershell)(?:\.exe)?$/i.test(path.basename(t.foreground?.name??''));
const codex=t=>String(t.status?.app??'').toLowerCase()==='codex';
const bound=t=>t?.state==='live'&&t.keep===true&&!t.address.includes('/')&&t.labels?.['herdr.space']&&t.labels?.['herdr.tab'];
export function parseRecord(raw){
 try{
  const r=JSON.parse(raw);
  return r?.v===1&&uuid.test(r.id)&&Number.isInteger(r.rootPid)&&r.rootPid>0&&Number.isFinite(r.created)
   &&typeof r.cwd==='string'&&r.cwd.length>0&&typeof r.space==='string'&&typeof r.tab==='string'
   &&(r.remote==null||/^unix:\/\/\/[^\0\r\n]+$/.test(r.remote))?r:null;
 }catch{return null;}
}
export function recoveryAction(t,r){
 if(!r||!bound(t)||t.created_ms!==r.created||t.labels['herdr.space']!==r.space||t.labels['herdr.tab']!==r.tab)return null;
 if(t.status!=null||!shell(t)||t.foreground?.pid!==t.pid||normalize(t.foreground.cwd)!==normalize(r.cwd))return null;
 if(t.pid===r.rootPid)return 'forget'; // Ordinary agent exit is an intentional stop.
 return r.attemptPid===t.pid?null:'resume';
}
export function resumeCommand(r,platform=process.platform){
 if(!parseRecord(JSON.stringify(r)))throw new Error('Invalid recovery identity');
 const args=['codex',...(r.remote?['--remote',r.remote]:[]),'resume',r.id];
 if(platform==='win32')return "$env:TERM='xterm-256color'; $env:COLORTERM='truecolor'; & "+args.map(s=>"'"+s.replaceAll("'","''")+"'").join(' ');
 const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
 return 'env TERM=xterm-256color COLORTERM=truecolor '+args.map(quote).join(' ');
}
const execute=promisify(execFile);
const hc=async args=>(await execute('hc',args,{timeout:8000,maxBuffer:2*1024*1024,windowsHide:true})).stdout;
const get=async id=>JSON.parse(await hc(['get',id]));
const label=async(t,r)=>hc(['label',t.address,LABEL+'='+(r?JSON.stringify(r):'')]);
const publish=async(t,r)=>hc(['label',t.address,TASK_LABEL+'='+(r?JSON.stringify(r):'')]);
const read=async id=>hc(['read',id,'--lines','0']);
const remote=t=>{
 const args=t.foreground?.argv??[],i=args.indexOf('--remote');
 return i<0?null:args[i+1];
};
export async function scan(addresses,{get:inspect=get,label:save=label,screen:readScreen=read,lookup=session,task=readCodexTask,publish:saveTask=publish,send=hc,platform=process.platform}={}){
 const events=[],errors=[],observations=[],current=[];
 // Only addresses resolved from this app's actual local panes are eligible.
 for(const address of [...new Set(addresses)].filter(id=>/^t[0-9a-z]+$/.test(id))){
  try{const t=await inspect(address);if(bound(t))current.push(t);}catch(error){errors.push({address,message:String(error.message).slice(0,200)});}
 }
 const liveIds=new Set();let uncertainLive=false;
 for(const t of current.filter(codex)){
  try{
   const observation=await observeConversation(t,{screen:readScreen,lookup,task});
   observations.push({address:t.address,kind:observation.kind,reason:observation.reason});
   if(observation.kind!=='verified'){
    if(observation.kind==='mismatch'||observation.kind==='ambiguous'){
     const latest=await inspect(t.address);
     if(latest.created_ms===t.created_ms&&latest.pid===t.pid&&latest.foreground?.pid===t.foreground?.pid){
      if(t.labels[LABEL])await save(t,null);if(t.labels[TASK_LABEL])await saveTask(t,null);
     }
    }
    // No new launch while a live Codex conversation cannot be identified.
    uncertainLive=true;continue;
   }
   const {info,task:value}=observation;
   liveIds.add(info.id);
   const latest=await inspect(t.address);
   if(latest.created_ms!==t.created_ms||latest.pid!==t.pid||latest.foreground?.pid!==t.foreground?.pid||!codex(latest))continue;
   if(value){
    const proof=encodeTask(t,info.id,value);
    if(t.labels[TASK_LABEL]!==JSON.stringify(proof))await saveTask(t,proof);
   }else if(observation.invalidateTask)await saveTask(t,null);
   // Windows may report the parent PowerShell while Codex owns its console.
   // Its verified task is usable, but it is not a safe recovery candidate.
   if(shell(t)&&t.foreground?.pid===t.pid)continue;
   const r={v:1,id:info.id,created:t.created_ms,rootPid:t.pid,agentPid:t.foreground?.pid??t.pid,cwd:t.foreground?.cwd??t.cwd,
    space:t.labels['herdr.space'],tab:t.labels['herdr.tab'],remote:remote(t)};
   if(!parseRecord(JSON.stringify(r)))continue;
   if(JSON.stringify(parseRecord(t.labels[LABEL]))!==JSON.stringify(r)){await save(t,r);events.push({address:t.address,action:'remember',id:r.id});}
  }catch(error){errors.push({address:t.address,message:String(error.message).slice(0,200)});}
 }
 const targets=current.map(t=>({t,r:parseRecord(t.labels[LABEL])})).filter(x=>recoveryAction(x.t,x.r)==='resume');
 for(const {t,r} of targets){
  if(uncertainLive||liveIds.has(r.id)||targets.filter(x=>x.r.id===r.id).length!==1)continue;
  try{
   if(!await lookup(r.id,r.cwd))throw new Error('Saved conversation identity could not be verified');
   let latest=await inspect(t.address);
   if(recoveryAction(latest,parseRecord(latest.labels[LABEL]))!=='resume'||latest.pid!==t.pid)continue;
   // Do not submit a partially written shell command. hc send also preserves
   // a draft typed after this check; never use --force or terminal keys.
   const last=(await readScreen(t.address)).trimEnd().split('\n').at(-1).trim();
   if(!/^(?:[╰─ ]*[❯➜>]\s*|[^\n]*[$#%>]\s*)$/.test(last))continue;
   await save(latest,{...r,attemptPid:latest.pid});
   latest=await inspect(t.address);
   const saved=parseRecord(latest.labels[LABEL]);
   if(recoveryAction(latest,r)!=='resume'||latest.pid!==t.pid||saved?.id!==r.id||saved?.attemptPid!==t.pid)continue;
   await send(['send',t.address,resumeCommand(r,platform)]);
   // Commit the new root immediately: quitting before the next observation
   // must still be an ordinary exit, not another lost-agent recovery.
   await save(latest,{...r,rootPid:t.pid,attemptPid:t.pid});
   events.push({address:t.address,action:'resume',id:r.id});liveIds.add(r.id);
  }catch(error){errors.push({address:t.address,message:String(error.message).slice(0,200)});}
 }
 for(const t of current){const r=parseRecord(t.labels[LABEL]);if(recoveryAction(t,r)==='forget')await save(t,null);}
 return {events,errors,observations};
}
async function lockedScan(addresses){
 const folder=path.join(homedir(),'.local/state/ultra-herdr');await mkdir(folder,{recursive:true});
 const file=path.join(folder,'recovery.lock');let lock;
 try{lock=await open(file,'wx');}
 catch(error){
  if(error.code!=='EEXIST')throw error;
  let owner;try{owner=JSON.parse(await readFile(file,'utf8'));}catch{
   if(Date.now()-(await stat(file)).mtimeMs<45000)return {events:[],errors:[]};
   await unlink(file);return lockedScan(addresses);
  }
  try{process.kill(owner.pid,0);return {events:[],errors:[]};}catch(error){if(error.code!=='ESRCH')return {events:[],errors:[]};}
  await unlink(file);return lockedScan(addresses);
 }
 try{await lock.writeFile(JSON.stringify({pid:process.pid}));return await scan(addresses);}
 finally{await lock.close();await unlink(file);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const request=JSON.parse(process.argv[2]??'{}');console.log(JSON.stringify(await lockedScan(request.addresses??[])));}
 catch(error){console.log(JSON.stringify({events:[],errors:[{message:String(error.message).slice(0,200)}]}));process.exitCode=1;}
}
