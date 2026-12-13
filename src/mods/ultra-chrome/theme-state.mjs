import {mkdir,writeFile,rename,readFile,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
async function writeRemote(on,ids,profile,execRemote){
 const payload=Buffer.from(JSON.stringify({profile:{...profile,remoteViewer:true},ids})).toString('base64');
 const code=`from pathlib import Path
import json,base64,os
p=json.loads(base64.b64decode('${payload}'))
d=Path.home()/'.config/herdr-app/.ultra-terminal-colors'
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
  }catch(error){summary.failed+=ids.length;failure??=error;}
 }));
 if(summary.failed)throw Object.assign(failure??new Error('Partial palette write'),{summary});
 return summary;
}

if(process.argv[1]&&import.meta.url.endsWith('/'+path.basename(process.argv[1]))){
 publish(JSON.parse(process.argv[2])).then(r=>console.log(JSON.stringify(r))).catch(e=>{
  if(e.summary)console.log(JSON.stringify(e.summary));
  console.error('Terminal color sync failed');
  process.exitCode=1;
 });
}
