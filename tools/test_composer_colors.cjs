const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const hud=process.env.CODEX_HUD_HOME??path.join(os.homedir(),process.platform==='win32'?'AppData/Local/CodexHudIntegration/current':'.local/share/codex-hud-integration/current');
const {Terminal}=require(path.join(hud,'node_modules/@xterm/headless'));
const {ComposerColors}=require('../src/mods/ultra-chrome/composer-colors.cjs');
const brown={name:'ultra-brown',background:'#2e1c12',foreground:'#fff1e3',ansi:Array(16).fill('#fff1e3')};
const pink={...brown,name:'ultra-pink',background:'#fffafa',foreground:'#a82f67'};
const blue={...brown,name:'ultra-blue',background:'#102b42',foreground:'#dceeff'};
const write=(t,s)=>new Promise(r=>t.write(s,r));
async function fixture(){const t=new Terminal({cols:50,rows:12,allowProposedApi:true});await write(t,'\x1b[2J\x1b[6;1H\x1b[48;2;243;239;239m\x1b[2K\r\n\x1b[2K› 입력 초안 hello\r\n\x1b[2K\x1b[0m\r\nSTATUS\x1b[7;16H');return t;}
test('Brown/Pink/Blue repaint stale light composer without changing draft or cursor',async()=>{
 const t=await fixture(),viewer=await fixture();let profile=brown;const c=new ComposerColors({getProfile:()=>profile});
 const before=t.buffer.active.getLine(6).translateToString(true),cursor=[t.buffer.active.cursorX,t.buffer.active.cursorY];
 for(const p of [brown,pink,blue,brown]){profile=p;await c.paint(t,s=>write(viewer,s),{row:8},50,12);
  const cell=viewer.buffer.active.getLine(6).getCell(2);
  assert.equal(viewer.buffer.active.getLine(6).translateToString(true),before);
  assert.deepEqual([viewer.buffer.active.cursorX,viewer.buffer.active.cursorY],cursor);
  assert.equal(t.buffer.active.getLine(6).translateToString(true),before);
  assert.equal(cell.getBgColor(),p.name==='ultra-pink'?0xd4cbd0:p.name==='ultra-brown'?0x47372e:0x2d4459);
  assert.equal(cell.getFgColor(),p.name==='ultra-pink'?0x8b2456:parseInt(p.foreground.slice(1),16));
 }
 t.dispose();viewer.dispose();
});
test('Transcript text, menus and absent footer remain untouched',async()=>{
 const t=await fixture(),c=new ComposerColors({getProfile:()=>brown});let output='';
 await c.paint(t,s=>{output+=s},null,50,12);assert.equal(output,'');
 await write(t,'\x1b[3;1H');await c.paint(t,s=>{output+=s},{row:8},50,12);assert.equal(output,'');t.dispose();
});
test('Native wrapped status line works without a HUD footer match',async()=>{
 const t=await fixture(),v=await fixture();await write(t,'\x1b[9;1H01900001-0000-7000-8000-000000000008\x1b[7;16H');
 const c=new ComposerColors({getProfile:()=>pink});assert.equal(await c.paint(t,s=>write(v,s),null,50,12),true);
 assert.equal(v.buffer.active.getLine(6).getCell(2).getBgColor(),0xd4cbd0);t.dispose();v.dispose();
});
test('Old prompt bubbles change fill while ordinary transcript stays intact',async()=>{
 const t=await fixture(),v=await fixture();const prefix='\x1b[1;1H\x1b[48;2;243;239;239m› previous prompt\x1b[0m\x1b[3;1Hordinary transcript\x1b[7;16H';await write(t,prefix);await write(v,prefix);
 const c=new ComposerColors({getProfile:()=>brown});await c.paint(t,s=>write(v,s),{row:8},50,12);
 assert.equal(v.buffer.active.getLine(0).translateToString(true),'› previous prompt');
 assert.equal(v.buffer.active.getLine(0).getCell(0).getBgColor(),0x4f4038);
 assert.equal(v.buffer.active.getLine(2).translateToString(true),'ordinary transcript');t.dispose();v.dispose();
});
test('Palette refresh reacts to theme values, not heartbeat expiry updates',()=>{
 let p={...brown,expires:100};const c=new ComposerColors({getProfile:()=>p});assert.equal(c.changed(),true);assert.equal(c.changed(),false);
 p={...p,expires:200};assert.equal(c.changed(),false);p=pink;assert.equal(c.changed(),true);
});
test('Wrapped Korean draft preserves the rightmost cell and cursor',async()=>{
 const t=new Terminal({cols:20,rows:10,allowProposedApi:true}),v=new Terminal({cols:20,rows:10,allowProposedApi:true});
 const input='\x1b[3;1H\x1b[48;2;243;239;239m› '+ '가'.repeat(9)+'\r\n둘째 줄 초안\x1b[0m\x1b[6;1HSTATUS\x1b[4;13H';
 await write(t,input);await write(v,input);const c=new ComposerColors({getProfile:()=>pink});
 await c.paint(t,s=>write(v,s),{row:5},20,10);
 for(let y=2;y<=3;y++)assert.equal(v.buffer.active.getLine(y).translateToString(true),t.buffer.active.getLine(y).translateToString(true));
 assert.deepEqual([v.buffer.active.cursorX,v.buffer.active.cursorY],[t.buffer.active.cursorX,t.buffer.active.cursorY]);t.dispose();v.dispose();
});
test('Overlay uses DEC synchronized output and guards wide characters at shrunken column boundary',async()=>{
 const t=new Terminal({cols:20,rows:10,allowProposedApi:true});
 await write(t,'\x1b[3;1H\x1b[48;2;243;239;239m› '+'가'.repeat(9)+'\x1b[0m\x1b[5;1HSTATUS\x1b[3;10H');
 let raw='';
 const c=new ComposerColors({getProfile:()=>brown});
 // Paint with narrower cols=19 where the 9th Hangul cell (cols 18..19) would overflow
 assert.equal(await c.paint(t,s=>{raw+=s;},{row:4},19,10),true);
 assert.ok(raw.startsWith('\x1b[?2026h\x1b7'),'must start with synchronized output + save cursor');
 assert.ok(raw.endsWith('\x1b[0m\x1b8\x1b[?2026l'),'must end with restore cursor + synchronized output off');
 assert.equal((raw.match(/가/g)??[]).length,8);
 t.dispose();
});
test('Remote viewer palette survives native heartbeat, and expires after disconnect',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-colors-'));
 try{
  const {publish}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  const dir=path.join(homeDir,'.config/herdr-app/.ultra-terminal-colors');await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'t1.json'),remote={...pink,v:1,terminal:'t1',remoteViewer:true,expires:Date.now()+120000};
  await fs.writeFile(file,JSON.stringify(remote));
  const held=await publish({...brown,addresses:['t1','t1','invalid']},{homeDir});
  assert.deepEqual(held,{written:0,protected:1,failed:0,skipped:1});
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),remote);
  await fs.writeFile(file,JSON.stringify({...remote,expires:Date.now()-1}));
  const expired=await publish({...brown,addresses:['t1']},{homeDir});
  assert.deepEqual(expired,{written:1,protected:0,failed:0,skipped:0});
  const restored=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(restored.name,'ultra-brown');assert.equal(restored.remoteViewer,false);
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
});
test('Nova only colors local inputs and an older remote Nova cannot hold a classic theme',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-nova-'));
 try{
  const {publish}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  const nova={name:'ultra-nova',background:'#040609',foreground:'#f0f4ff'};
  const req={...nova,addresses:['t1','sv/t1','home/t1','sv/t1']};
  const result=await publish(req,{homeDir,execRemote:async()=>assert.fail('Remote palette write')});
  assert.deepEqual(result,{written:1,protected:0,failed:0,skipped:2});
  const file=path.join(homeDir,'.config/herdr-app/.ultra-terminal-colors/t1.json');
  const local=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(local.name,nova.name);assert.equal(local.remoteViewer,false);
  assert.equal(local.background,'#10141f');
  await fs.writeFile(file,JSON.stringify({...local,remoteViewer:true}));
  await publish({...brown,addresses:['t1']},{homeDir});
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).name,brown.name);
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
});
test('Mac remote publication retries python3 only when python is missing',async()=>{
 const {publish}=await import('../src/mods/ultra-chrome/theme-state.mjs');const calls=[];
 await publish({...pink,addresses:['mac/t1']},{execRemote:async(_cmd,args)=>{
  calls.push(args[3]);if(args[3]==='python')throw Object.assign(new Error('spawn failed'),{stderr:'{"kind":"spawn_failed","message":"cannot start python: No such file or directory (os error 2)"}'});
  return {stdout:'{"written":1}'};
 }});assert.deepEqual(calls,['python','python3']);
 const failure=new Error('connection lost');let attempts=0;
 await assert.rejects(publish({...pink,addresses:['mac/t1']},{execRemote:async()=>{attempts++;throw failure;}}),e=>e===failure);assert.equal(attempts,1);
});
test('mixed local and remote publication only counts confirmed writes, preserving partial failures',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-mixed-'));
 try{
  const {publish}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  const run=require('node:util').promisify(require('node:child_process').execFile);
  const remote=path.join(homeDir,'remote');
  const execRemote=async(_cmd,args)=>{
   if(args[2]==='offline')throw new Error('offline');
   return run(process.platform==='win32'?'python':'python3',args.slice(4),{env:{...process.env,HOME:remote,USERPROFILE:remote}});
  };
  await assert.rejects(publish({...blue,addresses:['t1','sv/t1','sv/t1','offline/t2']},{homeDir,execRemote}),e=>{
   assert.deepEqual(e.summary,{written:2,protected:0,failed:1,skipped:0});return true;
  });
  const file='.config/herdr-app/.ultra-terminal-colors/t1.json';
  assert.equal(JSON.parse(await fs.readFile(path.join(homeDir,file),'utf8')).remoteViewer,false);
  assert.equal(JSON.parse(await fs.readFile(path.join(remote,file),'utf8')).remoteViewer,true);
  await assert.rejects(publish({...blue,addresses:['sv/t1']},{homeDir,execRemote:async()=>({stdout:''})}),
   e=>e.summary.failed===1 && e.summary.written===0);
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
});
