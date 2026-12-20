import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const home=process.env.CHROME_HOME;
if(!home)throw new Error('CHROME_HOME must point to a built test bundle');
const {recoveryAction,parseRecord,resumeCommand,screenIdentity,scan,LABEL}=await import(pathToFileURL(home+'/recovery.mjs'));
// Recorded t1f identities: the same kept terminal before/after the Nov 14 boot.
const record={v:1,id:'01900002-0000-7000-8000-000000000004',created:1793580368369,rootPid:18285,
  cwd:'/project',space:'space',tab:'tab',remote:null};
const terminal={address:'t1f',state:'live',keep:true,created_ms:record.created,pid:1566,status:null,
  labels:{'herdr.space':'space','herdr.tab':'tab'},foreground:{pid:1566,name:'zsh',argv:['/bin/zsh','-l'],cwd:'/project'}};
assert.equal(recoveryAction(terminal,record),'resume','A kept agent must not remain an empty shell after its root process is recovered');
console.log('RECOVERED_ROOT_RESUMES_EXACT_CONVERSATION_OK');
for(const [name,change] of [
  ['ordinary agent exit',t=>{t.pid=record.rootPid;t.foreground.pid=record.rootPid;}],
  ['reused terminal identity',t=>{t.created_ms++;}],
  ['other project',t=>{t.labels['herdr.space']='other';}],
  ['changed folder',t=>{t.foreground.cwd='/other';}],
  ['running program',t=>{t.foreground.pid++;}],
  ['blocked program',t=>{t.status={app:'codex',state:'blocked'};}],
  ['finished terminal',t=>{t.state='finished';}],
  ['background worker',t=>{t.keep=false;}],
]){
 const t=structuredClone(terminal);change(t);assert.notEqual(recoveryAction(t,record),'resume',name);console.log('PASS '+name+' is preserved');
}
assert.equal(recoveryAction(terminal,{...record,attemptPid:terminal.pid}),null);
assert.equal(parseRecord(JSON.stringify({...record,id:'--last'})),null);
assert.equal(screenIdentity('> quoted 01900002-0000-7000-8000-000000000004'),null);
assert.equal(screenIdentity('  '+record.id+' · model · /project'),record.id);
assert.equal(screenIdentity('  01900002-0000-7000-800…'),record.id.slice(0,22));
assert.equal(screenIdentity(' ▸ project | ID 01900002 | skills'),record.id.slice(0,8));
assert.equal(screenIdentity('╭─ ▸ project │ ◈ ID '+record.id+' │ ✦ 174 skills'),record.id);
assert.equal(screenIdentity('╭─ ▸ Ultra-herdr  ∈ main ✓ │ ◈ '+record.id),record.id);
assert.equal(screenIdentity('╭─ ▸ 샘플_에이전트_워크스페이스 구축  ∈ main ✓ │ ◈ 01900002…0004'),'01900002…0004');
assert.equal(screenIdentity('╭─ ▸ project │ ◈ 01900002'),record.id.slice(0,8));
assert.equal(screenIdentity('╭─ ▸ project│◈019000'),record.id.slice(0,6));
assert.equal(screenIdentity('╭─ ▸ project│019000'),record.id.slice(0,6));
assert.ok(resumeCommand(record,'darwin').startsWith('env TERM=xterm-256color COLORTERM=truecolor '));
assert.ok(resumeCommand(record,'win32').includes("$env:COLORTERM='truecolor'"));
assert.ok(!resumeCommand(record).includes('--last'));
async function fixture({draft=false,changeBeforeSend=false,activeDuplicate=false,unidentifiedLive=false}={}){
 const t=structuredClone(terminal);t.labels[LABEL]=JSON.stringify(record);
 const sends=[],writes=[];let gets=0;
 const other={...structuredClone(t),address:'t2',pid:900,foreground:{pid:901,argv:['codex'],cwd:'/project'},status:{app:'codex',state:'idle'}};
 const deps={get:async address=>{
   if(address==='t2')return structuredClone(other);
   gets++;if(changeBeforeSend&&gets===3)t.foreground.pid=777;
   return structuredClone(t);
  },label:async(_t,r)=>{writes.push(r);if(r)t.labels[LABEL]=JSON.stringify(r);else delete t.labels[LABEL];},
  screen:async address=>address==='t2'?(unidentifiedLive?'':record.id+' · model'):draft?'❯ unfinished command':'╰─❯',
  lookup:async()=>({id:record.id,cwd:record.cwd}),task:async()=>null,publish:async()=>{},send:async args=>sends.push(args)};
 const run=()=>scan(['t1f',...(activeDuplicate?['t2']:[])],deps);
 return {run,sends,writes,t};
}
{
 const f=await fixture();await f.run();await f.run();
 assert.equal(f.sends.length,1,'Repeated polling must not submit duplicate resume commands');
 assert.equal(f.sends[0][0],'send');assert.ok(!f.sends[0].includes('--force'));
 assert.ok(f.sends[0][2].endsWith("'"+record.id+"'"),'Resume must not contain a new prompt');
 console.log('SAME_TERMINAL_RESUMES_ONCE_WITHOUT_NEW_TASK_OK');
 assert.equal(f.t.labels[LABEL],undefined,'An immediate normal quit clears the recovery binding');
 f.t.pid++;f.t.foreground.pid=f.t.pid;await f.run();
 assert.equal(f.sends.length,1,'A later replacement shell must not resurrect an intentionally stopped agent');
 console.log('IMMEDIATE_QUIT_STAYS_STOPPED_AFTER_ANOTHER_RECOVERY_OK');
}
for(const options of [{draft:true},{changeBeforeSend:true},{activeDuplicate:true},{activeDuplicate:true,unidentifiedLive:true}]){
 const f=await fixture(options);await f.run();assert.equal(f.sends.length,0,JSON.stringify(options));
 console.log('PASS protected concurrent state '+JSON.stringify(options));
}
console.log('SESSION_RECOVERY_REGRESSIONS_OK');
