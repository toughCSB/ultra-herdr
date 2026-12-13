// Provider task metadata, read only. Core turn numbers count status reports too.
import {open} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const normalize=value=>{
 const s=String(value??'').replaceAll('\\','/').replace(/^\/\/\?\//,'').replace(/\/+$/,'');
 return /^[a-z]:/i.test(s)?s.toLowerCase():s;
};
const milliseconds=value=>value==null?null:Number(value)*1000;
const states=new Set(['inProgress','completed','interrupted','failed']);
async function jsonlTask(file,id,cwd){
 const handle=await open(file,'r');
 try{
  const head=Buffer.alloc(65536),first=await handle.read(head,0,head.length,0);
  const meta=JSON.parse(head.subarray(0,first.bytesRead).toString('utf8').split('\n')[0]);
  if(meta.type!=='session_meta'||meta.payload?.id!==id||normalize(meta.payload.cwd)!==normalize(cwd))return null;
  const {size}=await handle.stat(),offset=Math.max(0,size-2*1024*1024),tail=Buffer.alloc(size-offset);
  const {bytesRead}=await handle.read(tail,0,tail.length,offset);
  const lines=tail.subarray(0,bytesRead).toString('utf8').split('\n');
  if(offset)lines.shift();
  for(const line of lines.reverse()){
   let event;try{event=JSON.parse(line);}catch{continue;}
   const p=event.payload;
   if(event.type!=='event_msg'||!p?.turn_id)continue;
   const status=({task_started:'inProgress',task_complete:'completed',turn_aborted:'interrupted'})[p.type];
   if(!status)continue;
   const time=Date.parse(event.timestamp);if(!Number.isFinite(time))return null;
   return {turnId:p.turn_id,status,startedAt:status==='inProgress'?time:null,completedAt:status==='inProgress'?null:time};
  }
  return offset?null:{turnId:null,status:'idle',startedAt:null,completedAt:null};
 }finally{await handle.close();}
}
export async function readCodexTask(id,cwd,{codexHome=process.env.CODEX_HOME||path.join(homedir(),'.codex')}={}){
 try{
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path.join(codexHome,'state_5.sqlite'),{readOnly:true});
  let thread;
  try{thread=db.prepare('SELECT id,cwd,history_mode,rollout_path FROM threads WHERE id=?').get(id);}
  finally{db.close();}
  if(!thread||normalize(thread.cwd)!==normalize(cwd))return null;
  if(thread.history_mode==='paginated'){
   const history=new DatabaseSync(path.join(codexHome,'thread_history_1.sqlite'),{readOnly:true});
   try{
    const turn=history.prepare('SELECT turn_id,status,started_at,completed_at FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1').get(id);
    if(!turn)return {turnId:null,status:'idle',startedAt:null,completedAt:null};
    if(!states.has(turn.status))return null;
    return {turnId:turn.turn_id,status:turn.status,startedAt:milliseconds(turn.started_at),completedAt:milliseconds(turn.completed_at)};
   }finally{history.close();}
  }
  return await jsonlTask(thread.rollout_path,id,cwd);
 }catch{return null;}
}
