// Own the meaning of conversation evidence; transport failures are not identity changes.
import {readdir,open} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const normalize=value=>{const s=String(value??'').replaceAll('\\','/').replace(/^\/\/\?\//,'').replace(/\/+$/,'');return /^[a-z]:/i.test(s)?s.toLowerCase():s;};
function ambiguousIdentity(){const error=new Error('Conversation prefix matches multiple records');error.code='ambiguous_identity';return error;}
export function screenIdentity(screen){
 const lines=screen.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').split('\n').filter(s=>s.trim()).slice(-10);
 const ids=new Set();
 for(const line of lines){
  const native=line.match(/^\s*([0-9a-f-]{36})\s*·/i);
  const hud=line.match(/^[╭─┌└│ ]*[▸▶>]\s*.+?\s+[|│]\s+(?:◈\s+)?ID\s+([0-9a-f]{8}(?:-[0-9a-f-]+)?)(?:\s|$)/i);
  if(native&&uuid.test(native[1]))ids.add(native[1].toLowerCase());
  if(hud)ids.add(hud[1].toLowerCase());
 }
 return ids.size===1?[...ids][0]:null;
}
export async function session(prefix,cwd,{codexHome=process.env.CODEX_HOME||path.join(homedir(),'.codex')}={}){
 if(!/^[0-9a-f]{8}(?:-[0-9a-f-]+)?$/i.test(prefix))return null;
 const root=codexHome;
 // New Codex histories may no longer have a JSONL file. Read metadata only;
 // never write the database or pick a different conversation by recency.
 try{
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path.join(root,'state_5.sqlite'),{readOnly:true});
  try{
   const rows=db.prepare('SELECT id,cwd,source FROM threads WHERE id LIKE ? AND archived=0 LIMIT 64').all(prefix+'%')
    .filter(r=>uuid.test(r.id)&&normalize(r.cwd)===normalize(cwd)&&!String(r.source??'').includes('subagent'));
   if(rows.length===1)return {id:rows[0].id,cwd:rows[0].cwd};
   if(rows.length>1)throw ambiguousIdentity();
  }finally{db.close();}
 }catch(error){if(error.code==='ambiguous_identity')throw error;} // Older installations can still verify JSONL metadata.
 // A UUIDv7's first eight digits identify its creation minute. Search only
 // those date folders, never choose the most recent thread in a directory.
 const time=parseInt(prefix.slice(0,8),16)*65536;
 const folders=[path.join(root,'archived_sessions')];
 for(const offset of [-86400000,0,86400000]){
  const date=new Date(time+offset).toISOString().slice(0,10).split('-');
  folders.push(path.join(root,'sessions',...date));
 }
 const matches=[];
 for(const folder of folders){
  let names;try{names=await readdir(folder);}catch{continue;}
  for(const name of names){
   const id=name.match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i)?.[1];
   if(!id?.toLowerCase().startsWith(prefix.toLowerCase()))continue;
   const file=await open(path.join(folder,name),'r');
   try{
    const b=Buffer.alloc(65536),{bytesRead}=await file.read(b,0,b.length,0);
    const first=b.subarray(0,bytesRead).toString('utf8').split('\n')[0];
    const meta=JSON.parse(first),p=meta.payload;
    if(meta.type==='session_meta'&&p.id?.toLowerCase()===id.toLowerCase()&&normalize(p.cwd)===normalize(cwd)
      &&!JSON.stringify(p.source??'').includes('subagent'))matches.push({id:id.toLowerCase(),cwd:p.cwd});
   }catch{}finally{await file.close();}
  }
 }
 const unique=new Map(matches.map(m=>[m.id,m]));
 if(unique.size>1)throw ambiguousIdentity();
 return unique.size===1?[...unique.values()][0]:null;
}
function record(raw){try{return JSON.parse(raw);}catch{return null;}}
export async function observeConversation(t,{screen,lookup,task}){
 const saved=record(t.labels?.['ultra.resume']),proof=record(t.labels?.['ultra.codex-task']);
 const previous=saved?.id??proof?.session;
 const invalidIncarnation=(saved&&(saved.created!==t.created_ms||saved.rootPid!==t.pid
   ||(saved.agentPid!=null&&saved.agentPid!==(t.foreground?.pid??t.pid))
   ||saved.space!==t.labels?.['herdr.space']||saved.tab!==t.labels?.['herdr.tab']))
   ||(proof&&(proof.created!==t.created_ms||proof.rootPid!==t.pid||proof.agentPid!==(t.foreground?.pid??t.pid)));
 let prefix;
 try{prefix=screenIdentity(await screen(t.address));}
 catch{return {kind:invalidIncarnation?'mismatch':'unavailable',reason:'screen-unavailable'};}
 if(!prefix)return {kind:invalidIncarnation?'mismatch':'unavailable',reason:'identity-not-visible'};
 const different=previous&&!previous.toLowerCase().startsWith(prefix.toLowerCase());
 let info;
 try{info=await lookup(prefix,t.foreground?.cwd??t.cwd);}
 catch(error){return error.code==='ambiguous_identity'?{kind:'ambiguous',reason:'identity-ambiguous'}
   :{kind:different||invalidIncarnation?'mismatch':'unavailable',reason:'identity-store-unavailable'};}
 if(!info)return {kind:different||invalidIncarnation?'mismatch':'unavailable',reason:'identity-unverified'};
 let value=null;
 try{value=await task(info.id,t.foreground?.cwd??t.cwd);}catch{}
 return {kind:'verified',info,task:value,reason:value?'verified':'task-unavailable',
   invalidateTask:Boolean(proof&&(proof.session!==info.id||invalidIncarnation))};
}
