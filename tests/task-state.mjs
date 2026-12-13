import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const home=process.env.CHROME_HOME;
if(!home)throw new Error('CHROME_HOME must point to a built test bundle');
const {readCodexTask}=await import(pathToFileURL(home+'/task-state.mjs'));
const {scan,TASK_LABEL,LABEL}=await import(pathToFileURL(home+'/recovery.mjs'));
const {session}=await import(pathToFileURL(home+'/conversation-state.mjs'));
const folder=await mkdtemp(path.join(tmpdir(),'ultra-task-'));
try{
 const db=new DatabaseSync(path.join(folder,'state_5.sqlite'));
 db.exec('CREATE TABLE threads (id TEXT, cwd TEXT, history_mode TEXT, rollout_path TEXT)');
 const file=path.join(folder,'legacy.jsonl');
 db.prepare('INSERT INTO threads VALUES (?,?,?,?)').run('conversation','\\\\?\\D:\\Project','paginated',file);
 db.close();
 const history=new DatabaseSync(path.join(folder,'thread_history_1.sqlite'));
 history.exec('CREATE TABLE thread_turns (thread_id TEXT,turn_id TEXT,status TEXT,started_at INTEGER,completed_at INTEGER,rollout_ordinal INTEGER)');
 const insert=history.prepare('INSERT INTO thread_turns VALUES (?,?,?,?,?,?)');
 insert.run('conversation','old','completed',10,20,1);
 insert.run('conversation','actual','inProgress',30,null,2);
 const read=()=>readCodexTask('conversation','d:/Project',{codexHome:folder});
 assert.deepEqual(await read(),{turnId:'actual',status:'inProgress',startedAt:30000,completedAt:null});
 history.exec("UPDATE thread_turns SET status='completed',completed_at=40 WHERE turn_id='actual'");
 assert.deepEqual(await read(),{turnId:'actual',status:'completed',startedAt:30000,completedAt:40000});
 history.exec("UPDATE thread_turns SET status='interrupted',completed_at=41 WHERE turn_id='actual'");
 assert.equal((await read()).status,'interrupted');
 assert.equal(await readCodexTask('conversation','d:/Other',{codexHome:folder}),null);
 assert.equal(history.prepare('SELECT COUNT(*) AS n FROM thread_turns').get().n,2);
 history.close();
 console.log('PASS read-only provider task identity, completion, interruption and Windows path matching');
 const legacy=new DatabaseSync(path.join(folder,'state_5.sqlite'));
 legacy.exec("UPDATE threads SET history_mode='jsonl'");legacy.close();
 const meta=JSON.stringify({type:'session_meta',payload:{id:'conversation',cwd:'d:/Project'}})+'\n';
 const event=(type,turn_id)=>JSON.stringify({type:'event_msg',timestamp:'2026-11-16T00:00:00Z',payload:{type,turn_id}})+'\n';
 await writeFile(file,meta+event('task_started','legacy')+event('task_complete','legacy'));
 assert.equal((await read()).turnId,'legacy');assert.equal((await read()).status,'completed');
 await writeFile(file,meta+event('task_started','legacy')+' '.repeat(2*1024*1024+1)+'\n');
 assert.equal(await read(),null,'An incomplete tail must not be treated as idle or complete');
 await writeFile(file,meta+event('task_started','legacy')+' '.repeat(2*1024*1024+1)+'\n'+event('turn_aborted','legacy'));
 assert.equal((await read()).status,'interrupted');
 console.log('PASS legacy task markers and bounded history fail safely');
 const identities=new DatabaseSync(path.join(folder,'state_5.sqlite'));
 identities.exec('ALTER TABLE threads ADD COLUMN source TEXT; ALTER TABLE threads ADD COLUMN archived INTEGER DEFAULT 0');
 const firstId='01900002-0000-7000-8000-000000000004',secondId='01900002-0000-7000-8000-000000000005';
 for(const id of [firstId,secondId])identities.prepare('INSERT INTO threads (id,cwd,history_mode,rollout_path) VALUES (?,?,?,?)').run(id,'d:/Project','paginated',file);
 identities.close();
 await assert.rejects(session('01900002','D:\\Project',{codexHome:folder}),e=>e.code==='ambiguous_identity');
 assert.equal((await session(firstId,'D:\\Project',{codexHome:folder})).id,firstId);
 console.log('PASS real identity lookup rejects a shared short prefix and accepts the exact conversation');
 const t={address:'t1',state:'live',keep:true,pid:10,created_ms:100,status:{app:'codex',state:'idle'},
  labels:{'herdr.space':'s','herdr.tab':'tab'},foreground:{name:'pwsh.exe',pid:10,cwd:'d:/Project'}};
 const writes=[],sends=[];
 const deps={get:async()=>structuredClone(t),lookup:async()=>({id:'01900002-0000-7000-8000-000000000004'}),
  screen:async()=> '01900002-0000-7000-8000-000000000004 · model',task:async()=>({turnId:'task',status:'completed',startedAt:10,completedAt:20}),
  publish:async(_t,p)=>{writes.push(p);if(p)t.labels[TASK_LABEL]=JSON.stringify(p);else delete t.labels[TASK_LABEL];},
  label:async()=>assert.fail('Windows parent shell must not become a recovery candidate'),send:async args=>sends.push(args)};
 await scan(['t1'],deps);await scan(['t1'],deps);
 assert.equal(writes.length,1,'Unchanged metadata must not churn Core reports');
 assert.equal(writes[0].agentPid,10);assert.equal(sends.length,0);assert.equal(t.labels[LABEL],undefined);
 let calls=0;
 await scan(['t1'],{...deps,task:async()=>({turnId:'new',status:'completed'}),get:async()=>{
  const next=structuredClone(t);if(++calls>1)next.foreground.pid++;return next;
 }});
 assert.equal(writes.length,1,'A replacement process must not receive the old process task');
 await scan(['t1'],{...deps,lookup:async()=>null});
 assert.ok(t.labels[TASK_LABEL],'A temporary identity lookup failure must retain verified task evidence');
 await scan(['t1'],{...deps,screen:async()=>''});
 assert.ok(t.labels[TASK_LABEL],'A temporarily hidden footer must retain verified task evidence');
 const unavailable=await scan(['t1'],{...deps,lookup:async()=>{throw new Error('database locked');}});
 assert.ok(t.labels[TASK_LABEL]);assert.equal(unavailable.observations[0].kind,'unavailable');
 const missingTask=await scan(['t1'],{...deps,task:async()=>{throw new Error('history unavailable');}});
 assert.ok(t.labels[TASK_LABEL]);assert.equal(missingTask.observations[0].reason,'task-unavailable');
 await scan(['t1'],{...deps,screen:async()=> '01900002-0000-7000-8000-000000000005 · model',lookup:async()=>null});
 assert.equal(t.labels[TASK_LABEL],undefined,'A clearly different conversation must invalidate the old task');
 // Same address with another process must not carry old identity through a blind read.
 await scan(['t1'],deps);t.foreground.pid++;
 const replaced=await scan(['t1'],{...deps,screen:async()=>''});
 assert.equal(t.labels[TASK_LABEL],undefined);assert.equal(replaced.observations[0].kind,'mismatch');
 await scan(['t1'],deps);
 const ambiguous=await scan(['t1'],{...deps,lookup:async()=>{const e=new Error('ambiguous');e.code='ambiguous_identity';throw e;}});
 assert.equal(t.labels[TASK_LABEL],undefined,'Ambiguous short IDs must not retain another conversation task');
 assert.equal(ambiguous.observations[0].kind,'ambiguous');
 console.log('PASS verified Windows console publishes once, fences replaced processes and never sends input');
}finally{await rm(folder,{recursive:true,force:true});}
console.log('CODEX_TASK_REGRESSIONS_OK');
