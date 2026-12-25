const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const hud=process.env.CODEX_HUD_HOME??path.join(os.homedir(),process.platform==='win32'?'AppData/Local/CodexHudIntegration/current':'.local/share/codex-hud-integration/current');
const {Terminal}=require(path.join(hud,'node_modules/@xterm/headless'));
const {ComposerColors,THEME_SURFACES,surface,userSurface,contrast}=require('../src/mods/ultra-chrome/composer-colors.cjs');
const {isBypassInvocation,splitSafeLineBatches,buildChildEnv,claudeBinary,claudeStatus}=require('../src/mods/ultra-chrome/agent-colors-host.cjs');

const ray={name:'ultra-ray',background:'#000000',foreground:'#edf2f4',ansi:Array(16).fill('#edf2f4')};
const brown={name:'ultra-brown',background:'#2e1c12',foreground:'#fff1e3',ansi:Array(16).fill('#fff1e3')};
const pink={...brown,name:'ultra-pink',background:'#fffafa',foreground:'#a82f67'};
const blue={...brown,name:'ultra-blue',background:'#000000',foreground:'#ffffff'};
const nova={...brown,name:'ultra-nova',background:'#10141f',foreground:'#f0f4ff'};

const hexToInt=h=>parseInt(h.slice(1),16);
const write=(t,s)=>new Promise(r=>t.write(s,r));

test('Only the unmodified npm Claude shim resolves to its actual Windows executable',async t=>{
 const fs=require('node:fs/promises'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-claude-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const exe=path.join(dir,'node_modules','@anthropic-ai','claude-code','bin','claude.exe');
 const shim=path.join(dir,'claude.cmd');
 const body='@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';
 await fs.writeFile(shim,body);
 assert.equal(claudeBinary(shim),shim);
 await fs.mkdir(path.dirname(exe),{recursive:true});
 await fs.writeFile(exe,'fixture');
 assert.equal(claudeBinary(shim),exe);
 await fs.writeFile(shim,'set CUSTOM=1\r\n'+body);
 assert.equal(claudeBinary(shim),shim);
});

test('Windows Claude reports only its own session, tracks replacements, clears on exit and yields to native reports',async t=>{
 const fs=require('node:fs/promises'),directory=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-state-'));
 const terminal=new Terminal({allowProposedApi:true});
 const opts={terminal,directory,pid:123,cwd:directory,started:100};
 const meta={pid:123,kind:'interactive',cwd:directory,startedAt:110,status:'idle'};
 const file=path.join(directory,'sessions','123.json');
 await fs.mkdir(path.dirname(file));
 t.after(async()=>{terminal.dispose();await fs.rm(directory,{recursive:true,force:true});});
 for(const change of [{pid:124},{kind:'child'},{cwd:path.dirname(directory)},{startedAt:40},{status:'unknown'}]){
  await fs.writeFile(file,JSON.stringify({...meta,...change}));
  const s=claudeStatus(opts);
  assert.equal(s.next(),'');
  assert.equal(s.close(),'');
 }
 await fs.writeFile(file,JSON.stringify(meta));
 const s=claudeStatus(opts);
 try{
  assert.equal(s.next(),'\x1b]7501;state=idle:app=claude-code\x1b\\');
  assert.equal(s.next(),'');
  for(const [status,expected] of [['busy','working'],['blocked','blocked'],['idle','idle']]){
   await fs.writeFile(file+'.new',JSON.stringify({...meta,status}));
   await fs.rename(file+'.new',file);
   for(let i=0;i<40&&!s.changed;i++)await new Promise(r=>setTimeout(r,60));
   assert.equal(s.next(),'\x1b]7501;state='+expected+':app=claude-code\x1b\\');
  }
  // Once bound to the verified sessionId, changing cwd into a subfolder/worktree continues reporting status
  const subCwd=path.join(directory,'worktree-sub');
  await fs.writeFile(file+'.new',JSON.stringify({...meta,sessionId:'sess-1',status:'idle'}));
  await fs.rename(file+'.new',file);
  for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,30));
  await fs.writeFile(file+'.new',JSON.stringify({...meta,sessionId:'sess-1',cwd:subCwd,status:'responding'}));
  await fs.rename(file+'.new',file);
  for(let i=0;i<40&&!s.changed;i++)await new Promise(r=>setTimeout(r,60));
  assert.equal(s.next(),'\x1b]7501;state=working:app=claude-code\x1b\\');
  assert.equal(s.close(),'\x1b]7501;state=clear\x1b\\');
 }finally{s.close();}
 await fs.writeFile(file,JSON.stringify(meta));
 const native=claudeStatus(opts);
 try{
  await write(terminal,'\x1b]7501;?\x07');
  assert.ok(native.next());
  await write(terminal,'\x1b]7501;state=working:app=claude-code\x07');
  assert.equal(native.next(),'');
  assert.equal(native.close(),'');
 }finally{native.close();}
});

async function fixture(){
 const t=new Terminal({cols:50,rows:12,allowProposedApi:true});
 await write(t,'\x1b[2J\x1b[6;1H\x1b[48;2;243;239;239m\x1b[2K\r\n\x1b[2K› 입력 초안 hello\r\n\x1b[2K\x1b[0m\r\nSTATUS\x1b[7;16H');
 return t;
}

test('All Ultra themes provide high-contrast inverted composer and user-message surfaces',async()=>{
 for(const p of [ray,blue,nova,brown,pink]){
  const comp=surface(p),usr=userSurface(p);
  assert.ok(contrast(comp.fg,comp.bg)>=7.0,`${p.name} composer contrast must exceed 7:1`);
  assert.ok(contrast(usr.fg,usr.bg)>=7.0,`${p.name} user card contrast must exceed 7:1`);
 }
 const t=await fixture(),viewer=await fixture();let profile=ray;
 const c=new ComposerColors({getProfile:()=>profile,allowLayoutFallback:false});
 const before=t.buffer.active.getLine(6).translateToString(true),cursor=[t.buffer.active.cursorX,t.buffer.active.cursorY];
 for(const p of [ray,brown,pink,blue,nova]){
  profile=p;
  await c.paint(t,s=>write(viewer,s),{row:8},50,12);
  const cell=viewer.buffer.active.getLine(6).getCell(2);
  const expected=THEME_SURFACES[p.name].composer;
  assert.equal(viewer.buffer.active.getLine(6).translateToString(true),before);
  assert.deepEqual([viewer.buffer.active.cursorX,viewer.buffer.active.cursorY],cursor);
  assert.equal(t.buffer.active.getLine(6).translateToString(true),before);
  assert.equal(cell.getBgColor(),hexToInt(expected.bg));
  assert.equal(cell.getFgColor(),hexToInt(expected.fg));
 }
 t.dispose();viewer.dispose();
});

test('Transcript text, menus and absent footer remain untouched',async()=>{
 const t=await fixture(),c=new ComposerColors({getProfile:()=>brown,allowLayoutFallback:false});let output='';
 await c.paint(t,s=>{output+=s},null,50,12);assert.equal(output,'');
 await write(t,'\x1b[3;1H');await c.paint(t,s=>{output+=s},{row:8},50,12);assert.equal(output,'');t.dispose();
});

test('Native wrapped status line works without a HUD footer match',async()=>{
 const t=await fixture(),v=await fixture();
 await write(t,'\x1b[9;1H01900002-0000-7000-8000-000000000004\x1b[7;16H');
 const c=new ComposerColors({getProfile:()=>pink,allowLayoutFallback:false});
 assert.equal(await c.paint(t,s=>write(v,s),null,50,12),true);
 assert.equal(v.buffer.active.getLine(6).getCell(2).getBgColor(),hexToInt(THEME_SURFACES['ultra-pink'].composer.bg));
 t.dispose();v.dispose();
});

test('Codex submitted prompts (RGB, 256-palette, and BOLD+DIM) invert as 3-row padded cards without fusing adjacent turns',async()=>{
 const t=new Terminal({cols:54,rows:20,allowProposedApi:true}),v=new Terminal({cols:54,rows:20,allowProposedApi:true});
 const screen=[
  '\x1b[2J\x1b[1;1H\x1b[48;5;236m› 첫 번째 팔레트 배경 질문\x1b[0m',
  '\x1b[3;1H\x1b[1;2m›\x1b[0m 두 번째 기본 배경 멀티라인 질문',
  '\x1b[4;1H  두 번째 줄 이어지는 사용자 질문',
  '\x1b[6;1H• 에이전트 답변 본문은 원래 배경 그대로 유지',
  '\x1b[8;1H\x1b[48;5;236m   \r\n› 네이티브 3줄 배경 질문은 4줄로 늘어나지 않음\r\n   \x1b[0m',
  '\x1b[13;1H\x1b[1;2m›\x1b[0m 단답 질문도 3줄 패딩 카드로 표시',
  '\x1b[16;1HWorking • streaming answer...',
  '\x1b[18;1HSTATUS\x1b[16;10H',
 ].join('');
 await write(t,screen);await write(v,screen);
 const c=new ComposerColors({getProfile:()=>ray,allowLayoutFallback:false});
 assert.equal(await c.paint(t,s=>write(v,s),{row:17},54,20),true);
 const userBg=hexToInt(THEME_SURFACES['ultra-ray'].user.bg);
 const userFg=hexToInt(THEME_SURFACES['ultra-ray'].user.fg);
 assert.equal(v.buffer.active.getLine(0).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(0).getCell(2).getFgColor(),userFg);
 // Single blank row 1 between two consecutive user prompts stays dark so cards do not fuse
 assert.equal(v.buffer.active.getLine(1).getCell(2).isBgRGB(),false);
 assert.equal(v.buffer.active.getLine(2).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(3).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(4).getCell(2).getBgColor(),userBg,'Bottom padding row of second user card painted');
 // Assistant row MUST NOT be painted
 assert.equal(v.buffer.active.getLine(5).getCell(2).isBgRGB(),false);
 // Native 3-row explicitBg prompt (rows 7..9) stays 3 rows (row 10 MUST remain unpainted, not inflated to 4 rows!)
 assert.equal(v.buffer.active.getLine(7).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(8).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(9).getCell(2).getBgColor(),userBg);
 assert.equal(v.buffer.active.getLine(10).getCell(2).isBgRGB(),false,'Native 3-row Codex card must not inflate to 4 rows');
 // Standalone single-line prompt at row 12 gets top padding (11) + prompt (12) + bottom padding (13) = 3 rows
 assert.equal(v.buffer.active.getLine(11).getCell(2).getBgColor(),userBg,'Standalone Codex prompt top padding row');
 assert.equal(v.buffer.active.getLine(12).getCell(2).getBgColor(),userBg,'Standalone Codex prompt text row');
 assert.equal(v.buffer.active.getLine(13).getCell(2).getBgColor(),userBg,'Standalone Codex prompt bottom padding row');
 t.dispose();v.dispose();
});

test('AGY and Claude Code user messages and bottom input boxes share matching 3+ row padded card proportions',async()=>{
 const c=new ComposerColors({getProfile:()=>ray,allowLayoutFallback:false});
 const compBg=hexToInt(THEME_SURFACES['ultra-ray'].composer.bg);
 const userBg=hexToInt(THEME_SURFACES['ultra-ray'].user.bg);

 // 1) AGY screen (Lipgloss bold #8ab4f8 multi-paragraph + attachment + direct assistant reply without Thought + 3-row composer)
 const agyT=new Terminal({cols:60,rows:24,allowProposedApi:true}),agyV=new Terminal({cols:60,rows:24,allowProposedApi:true});
 const uStyle='\x1b[1;38;2;138;180;248m',aStyle='\x1b[0;38;2;232;234;237m';
 const agyScreen=[
  '\x1b[2J\x1b[1;1H' + '─'.repeat(40),
  `\r\n${uStyle}> 내가 입력한 AGY 첫 문단 질문입니다\x1b[0m`,
  '\r\n',
  `\r\n${uStyle}  Shift+Enter로 이어진 둘째 문단입니다\x1b[0m`,
  '\r\n  ▸ 📎 1 image(s) (216 KB)  (ctrl+o to expand)',
  '\r\n\r\n○ Thought for 4s',
  `\r\n${aStyle}  사용자님, 에이전트 답변 본문입니다.\x1b[0m`,
  '\r\n\r\n' + '─'.repeat(40),
  `\r\n${uStyle}> good!\x1b[0m`,
  `\r\n\r\n${aStyle}  만족하셨다니 다행입니다! 2칸 들여쓰기 답변\x1b[0m`,
  `\r\n${aStyle}  이어지는 답변 둘째 줄입니다.\x1b[0m`,
  '\r\n' + '─'.repeat(56),
  '\r\n> 지금 입력 중인 새 질문 초안',
  '\r\n' + '─'.repeat(56),
  '\r\n╭──00000000-0000-4000-8000-000000000001────────╮\x1b[16;15H',
 ].join('');
 await write(agyT,agyScreen);await write(agyV,agyScreen);
 assert.equal(await c.paintAgent(agyT,s=>write(agyV,s),60,24,'agy'),true);
 // First user card (rows 0..5): top padding (0) + para1 (1) + blank (2) + para2 (3) + attachment (4) + bottom padding (5)
 assert.equal(agyV.buffer.active.getLine(0).getCell(2).getBgColor(),userBg,'AGY user top rule becomes clean top padding row');
 assert.equal(agyV.buffer.active.getLine(0).translateToString(true).trim(),'','AGY user top padding row suppresses half-width divider glyphs');
 for(const r of [0,1,2,3,4,5]){
  assert.equal(agyV.buffer.active.getLine(r).getCell(2).getBgColor(),userBg,`AGY multi-paragraph user card row ${r} inverted`);
  assert.equal(agyV.buffer.active.getLine(r).getCell(59).getBgColor(),userBg,`AGY user card row ${r} spans full width`);
 }
 assert.equal(agyV.buffer.active.getLine(6).getCell(2).isBgRGB(),false,'AGY Thought line untouched');
 assert.equal(agyV.buffer.active.getLine(7).getCell(2).isBgRGB(),false,'AGY assistant reply untouched');
 assert.equal(agyV.buffer.active.getLine(8).getCell(2).isBgRGB(),false,'Dark gap above second user card untouched');
 // Second user card `> good!` (rows 9..11): 3 rows tall, and row 12 (`  만족하셨다니 다행입니다!`) MUST STAY UNTOUCHED!
 assert.equal(agyV.buffer.active.getLine(9).getCell(2).getBgColor(),userBg,'Single-line AGY user card top padding');
 assert.equal(agyV.buffer.active.getLine(9).translateToString(true).trim(),'','Single-line AGY user card hides half-width top rule');
 assert.equal(agyV.buffer.active.getLine(10).getCell(2).getBgColor(),userBg,'Single-line AGY user card prompt row');
 assert.equal(agyV.buffer.active.getLine(11).getCell(2).getBgColor(),userBg,'Single-line AGY user card bottom padding');
 assert.equal(agyV.buffer.active.getLine(12).getCell(2).isBgRGB(),false,'2-space indented assistant reply without Thought MUST NOT be painted');
 assert.equal(agyV.buffer.active.getLine(13).getCell(2).isBgRGB(),false,'Assistant continuation line untouched');
 // Live composer (rows 14..16): 3 rows tall
 assert.equal(agyV.buffer.active.getLine(14).getCell(2).getBgColor(),compBg,'AGY composer top row is padded in ice-white');
 assert.equal(agyV.buffer.active.getLine(14).translateToString(true).trim(),'','AGY composer top padding row suppresses crooked divider glyphs');
 assert.equal(agyV.buffer.active.getLine(15).getCell(2).getBgColor(),compBg,'AGY live composer interior inverted');
 assert.equal(agyV.buffer.active.getLine(15).getCell(59).getBgColor(),compBg,'AGY live composer spans full terminal width (col 59)');
 assert.equal(agyV.buffer.active.getLine(16).getCell(2).getBgColor(),compBg,'AGY composer bottom row is padded in ice-white');
 assert.equal(agyV.buffer.active.getLine(16).translateToString(true).trim(),'','AGY composer bottom padding row suppresses crooked divider glyphs');

 // When composer shifts down by 2 rows, vacated old composer rows are restored cleanly without ghost stripes
 const shifted=[
  '\x1b[15;1H\x1b[2K  추가된 에이전트 답변 첫 줄',
  '\x1b[16;1H\x1b[2K  추가된 에이전트 답변 둘째 줄',
  '\x1b[17;1H' + '─'.repeat(56),
  '\x1b[18;1H> 아래로 내려간 입력창',
  '\x1b[19;1H' + '─'.repeat(56) + '\x1b[18;12H',
 ].join('');
 await write(agyT,shifted);await write(agyV,shifted);
 assert.equal(await c.paintAgent(agyT,s=>write(agyV,s),60,22,'agy'),true);
 assert.equal(agyV.buffer.active.getLine(14).getCell(2).isBgRGB(),false,'Vacated composer row 14 restored');
 assert.equal(agyV.buffer.active.getLine(15).getCell(2).isBgRGB(),false,'Vacated composer row 15 restored');
 assert.equal(agyV.buffer.active.getLine(16).getCell(2).getBgColor(),compBg,'Shifted composer top padding row 16 inverted');
 assert.equal(agyV.buffer.active.getLine(16).translateToString(true).trim(),'','Shifted composer top padding row 16 has no divider glyphs');
 assert.equal(agyV.buffer.active.getLine(17).getCell(2).getBgColor(),compBg,'Shifted composer prompt row 17 inverted');
 assert.equal(agyV.buffer.active.getLine(18).getCell(2).getBgColor(),compBg,'Shifted composer bottom padding row 18 inverted');
 agyT.dispose();agyV.dispose();

 // 2) Claude Code screen: 3-row user card (rows 0..2) matches 3-row bottom composer (rows 6..8)
 const clT=new Terminal({cols:60,rows:14,allowProposedApi:true}),clV=new Terminal({cols:60,rows:14,allowProposedApi:true});
 const clScreen=[
  '\x1b[2J\x1b[2;1H\x1b[48;2;55;55;55m❯\u00a0내일 아침 결과 확인해줘\x1b[0m',
  '\x1b[4;1H⏺ 네, 에이전트 답변은 검은 배경을 그대로 유지합니다.',
  '\x1b[7;1H' + '─'.repeat(56),
  '\x1b[8;1H❯\u00a0클로드 입력창 초안 텍스트',
  '\x1b[9;1H' + '─'.repeat(56),
  '\x1b[10;1H  ⏵⏵ auto mode on\x1b[8;12H',
 ].join('');
 await write(clT,clScreen);await write(clV,clScreen);
 assert.equal(await c.paintAgent(clT,s=>write(clV,s),60,14,'claude'),true);
 assert.equal(clV.buffer.active.getLine(0).getCell(2).getBgColor(),userBg,'Claude user top padding row inverted');
 assert.equal(clV.buffer.active.getLine(1).getCell(2).getBgColor(),userBg,'Claude user message row inverted');
 assert.equal(clV.buffer.active.getLine(2).getCell(2).getBgColor(),userBg,'Claude user bottom padding row inverted');
 assert.equal(clV.buffer.active.getLine(3).getCell(2).isBgRGB(),false,'Claude assistant reply untouched');
 assert.equal(clV.buffer.active.getLine(6).getCell(2).getBgColor(),compBg,'Claude composer top padding row inverted');
 assert.equal(clV.buffer.active.getLine(7).getCell(2).getBgColor(),compBg,'Claude live composer box inverted');
 assert.equal(clV.buffer.active.getLine(8).getCell(2).getBgColor(),compBg,'Claude composer bottom padding row inverted');
 clT.dispose();clV.dispose();
});

test('Agent color host line-batch splitter never cuts inside ANSI CSI/OSC sequences',()=>{
 const sample='line1\nline2\n\x1b[38;2;255;0;0mline3\nline4\x1b]7501;{"state":"working"}\x07\nline5\n';
 const parts=splitSafeLineBatches(sample,2);
 assert.equal(parts.join(''),sample);
 assert.ok(parts.every(p=>!p.endsWith('\x1b')&&!p.endsWith('\x1b[')));
 assert.equal(isBypassInvocation(['-p','hello']),true);
 assert.equal(isBypassInvocation(['acp']),true);
 assert.equal(isBypassInvocation(['--conversation=00000000-0000-4000-8000-000000000001']),false);
 assert.equal(isBypassInvocation(['--resume','00000000-0000-4000-8000-000000000001']),false);
});

test('Palette refresh reacts to theme values, not heartbeat expiry updates',()=>{
 let p={...brown,expires:100};const c=new ComposerColors({getProfile:()=>p});assert.equal(c.changed(),true);assert.equal(c.changed(),false);
 p={...p,expires:200};assert.equal(c.changed(),false);p=pink;assert.equal(c.changed(),true);
});

test('Wrapped Korean draft preserves the rightmost cell and cursor',async()=>{
 const t=new Terminal({cols:20,rows:10,allowProposedApi:true}),v=new Terminal({cols:20,rows:10,allowProposedApi:true});
 const input='\x1b[3;1H\x1b[48;2;243;239;239m› '+ '가'.repeat(9)+'\r\n둘째 줄 초안\x1b[0m\x1b[6;1HSTATUS\x1b[4;13H';
 await write(t,input);await write(v,input);const c=new ComposerColors({getProfile:()=>pink,allowLayoutFallback:false});
 await c.paint(t,s=>write(v,s),{row:5},20,10);
 for(let y=2;y<=3;y++)assert.equal(v.buffer.active.getLine(y).translateToString(true),t.buffer.active.getLine(y).translateToString(true));
 assert.deepEqual([v.buffer.active.cursorX,v.buffer.active.cursorY],[t.buffer.active.cursorX,t.buffer.active.cursorY]);t.dispose();v.dispose();
});

test('Overlay uses DEC synchronized output and guards wide characters at shrunken column boundary',async()=>{
 const t=new Terminal({cols:20,rows:10,allowProposedApi:true});
 await write(t,'\x1b[3;1H\x1b[48;2;243;239;239m› '+'가'.repeat(9)+'\x1b[0m\x1b[5;1HSTATUS\x1b[3;10H');
 let raw='';
 const c=new ComposerColors({getProfile:()=>brown,allowLayoutFallback:false});
 assert.equal(await c.paint(t,s=>{raw+=s;},{row:4},19,10),true);
 assert.ok(raw.startsWith('\x1b[?2026h\x1b7'),'must start with synchronized output + save cursor');
 assert.ok(raw.endsWith('\x1b[0m\x1b8\x1b[?2026l'),'must end with restore cursor + synchronized output off');
 assert.equal((raw.match(/가/g)??[]).length,8);
 t.dispose();
});

test('Installed layout fallback supplies theme on headless machines and publish syncs OmO theme',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-fallback-'));
 try{
  const appDir=path.join(homeDir,'.config/herdr-app');
  await fs.mkdir(path.join(appDir,'layouts'),{recursive:true});
  await fs.mkdir(path.join(appDir,'themes'),{recursive:true});
  await fs.writeFile(path.join(appDir,'layouts/ultra-herdr.json'),JSON.stringify({id:'root',theme:'ultra-ray'}));
  await fs.writeFile(path.join(appDir,'themes/ultra-ray.json'),JSON.stringify({background:'#000000',foreground:'#edf2f4',ansi:[]}));
  const c=new ComposerColors({env:{HC_TERMINAL_ID:'t99'},homeDir,allowLayoutFallback:true});
  assert.equal(c.readProfile()?.name,'ultra-ray');

  const omoDir=path.join(homeDir,'.omo/agent/themes');
  await fs.mkdir(omoDir,{recursive:true});
  await fs.writeFile(path.join(omoDir,'ultra-herdr.json'),JSON.stringify({name:'ultra-herdr',vars:{},colors:{}}));
  await fs.mkdir(path.join(appDir,'mods/ultra-chrome'),{recursive:true});
  await fs.writeFile(path.join(appDir,'mods/ultra-chrome/agent-colors-host.cjs'),'// stub');
  await fs.mkdir(path.join(homeDir,'.local/bin'),{recursive:true});
  await fs.writeFile(path.join(homeDir,'.local/bin/agy'),'');
  await fs.writeFile(path.join(appDir,'programs.json'),JSON.stringify({
   programs:{'custom-entry':{name:'Custom',run:['custom-cli']}},
  }));
  const {publish}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  await publish({...ray,addresses:['t99']},{homeDir});
  const omoSaved=JSON.parse(await fs.readFile(path.join(omoDir,'ultra-herdr.json'),'utf8'));
  assert.equal(omoSaved.vars.userMsgBg,'#bfe8ff');
  assert.equal(omoSaved.colors.userMessageText,'#061b2e');
  const progsSaved=JSON.parse(await fs.readFile(path.join(appDir,'programs.json'),'utf8'));
  assert.deepEqual(progsSaved.programs['custom-entry'],{name:'Custom',run:['custom-cli']},'Existing user programs.json entries must be preserved');
  assert.ok(progsSaved.programs.antigravity.run.some(part=>part.includes('agent-colors-host.cjs')),'Herdr new-menu antigravity entry must route through agent-colors-host');
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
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
  const novaReq={name:'ultra-nova',background:'#040609',foreground:'#f0f4ff'};
  const req={...novaReq,addresses:['t1','sv/t1','home/t1','sv/t1']};
  const result=await publish(req,{homeDir,execRemote:async()=>assert.fail('Remote palette write')});
  assert.deepEqual(result,{written:1,protected:0,failed:0,skipped:2});
  const file=path.join(homeDir,'.config/herdr-app/.ultra-terminal-colors/t1.json');
  const local=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(local.name,novaReq.name);assert.equal(local.remoteViewer,false);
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

test('Windows resolveExecutable skips extensionless npm shim and syncLocalProgramsJson preserves custom programs',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-progs-'));
 try{
  const {resolveExecutable}=require('../src/mods/ultra-chrome/agent-colors-host.cjs');
  const {syncLocalProgramsJson,portableColorHostRun}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  const npmDir=path.join(homeDir,'AppData','Roaming','npm');
  const agyDir=path.join(homeDir,'AppData','Local','agy','bin');
  const hostDir=path.join(homeDir,'.config','herdr-app','mods','ultra-chrome');
  await fs.mkdir(npmDir,{recursive:true});
  await fs.mkdir(agyDir,{recursive:true});
  await fs.mkdir(hostDir,{recursive:true});
  await fs.writeFile(path.join(npmDir,'claude'),'#!/bin/sh\n');
  await fs.writeFile(path.join(npmDir,'claude.cmd'),'@echo off\r\n');
  await fs.writeFile(path.join(agyDir,'agy.exe'),'MZ');
  await fs.writeFile(path.join(hostDir,'agent-colors-host.cjs'),'// host\n');
  const env={PATH:'',APPDATA:path.join(homeDir,'AppData','Roaming'),LOCALAPPDATA:path.join(homeDir,'AppData','Local')};
  assert.equal(resolveExecutable('claude',env,homeDir,'win32'),path.join(npmDir,'claude.cmd'));
  assert.equal(resolveExecutable('agy',env,homeDir,'win32'),path.join(agyDir,'agy.exe'));

  const progFile=path.join(homeDir,'.config','herdr-app','programs.json');
  await fs.writeFile(progFile,JSON.stringify({programs:{'ultra-hermes-sv':{name:'Hermes',run:['python','hermes.py']}}},null,2));
  await syncLocalProgramsJson(homeDir,env,'win32');
  const saved=JSON.parse(await fs.readFile(progFile,'utf8'));
  assert.deepEqual(saved.programs['ultra-hermes-sv'],{name:'Hermes',run:['python','hermes.py']});
  assert.deepEqual(saved.programs.antigravity.run,portableColorHostRun('agy','agy'));
  assert.deepEqual(saved.programs.claude.run,portableColorHostRun('claude','claude'));
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
});

test('External terminals without HC_TERMINAL_ID receive inverted palette fallback and shims never self-recurse',async()=>{
 const fs=require('node:fs/promises'),homeDir=await fs.mkdtemp(path.join(os.tmpdir(),'ultra-ext-'));
 try{
  const {resolveExecutable}=require('../src/mods/ultra-chrome/agent-colors-host.cjs');
  const {syncLocalColorShims}=await import('../src/mods/ultra-chrome/theme-state.mjs');
  const appDir=path.join(homeDir,'.config','herdr-app');
  const hostDir=path.join(appDir,'mods','ultra-chrome');
  const shimDir=path.join(appDir,'bin');
  const realBinDir=path.join(homeDir,'.local','bin');
  await fs.mkdir(hostDir,{recursive:true});
  await fs.mkdir(realBinDir,{recursive:true});
  await fs.writeFile(path.join(hostDir,'agent-colors-host.cjs'),'// host\n');
  // Real binary (>8KB or non-shim content)
  await fs.writeFile(path.join(realBinDir,'agy'),'REAL_NATIVE_AGY_BINARY_PAYLOAD',{mode:0o755});
  await fs.writeFile(path.join(realBinDir,'claude'),'REAL_NATIVE_CLAUDE_BINARY_PAYLOAD',{mode:0o755});

  const envWithShimFirst={PATH:[shimDir,realBinDir].join(path.delimiter)};
  await syncLocalColorShims(homeDir,envWithShimFirst,'darwin');
  const shimBody=await fs.readFile(path.join(shimDir,'agy'),'utf8');
  assert.ok(shimBody.includes('agent-colors-host.cjs'),'POSIX agy shim must delegate to agent-colors-host.cjs');
  // Even with shimDir FIRST in PATH, resolveExecutable must skip shimDir and resolve real binary
  assert.equal(resolveExecutable('agy',envWithShimFirst,homeDir,'darwin'),path.join(realBinDir,'agy'));
  assert.equal(resolveExecutable('claude',envWithShimFirst,homeDir,'darwin'),path.join(realBinDir,'claude'));

  // External terminal (no HC_TERMINAL_ID) still gets ultra-ray default or installed layout fallback
  const extColors=new ComposerColors({env:{},homeDir});
  assert.equal(extColors.readProfile()?.name,'ultra-ray');
  await fs.mkdir(path.join(appDir,'layouts'),{recursive:true});
  await fs.writeFile(path.join(appDir,'layouts','ultra-herdr.json'),JSON.stringify({theme:'ultra-blue'}));
  extColors.nextRead=0;extColors.nextFallbackRead=0;
  assert.equal(extColors.readProfile()?.name,'ultra-blue');

  // Windows agy.cmd shim and buildChildEnv enable native AGY OSC 7501 inside Herdr terminals
  await fs.writeFile(path.join(realBinDir,'agy.exe'),'MZ');
  await syncLocalColorShims(homeDir,envWithShimFirst,'win32');
  const winAgyShim=await fs.readFile(path.join(shimDir,'agy.cmd'),'utf8');
  assert.ok(winAgyShim.includes('AGY_CLI_OSC7501=on'),'Windows agy.cmd shim must force AGY_CLI_OSC7501=on inside Herdr');
  assert.equal(buildChildEnv('agy',{HC_TERMINAL_ID:'t79d'}).AGY_CLI_OSC7501,'on');
  assert.equal(buildChildEnv('agy',{HC_TERMINAL_ID:'t79d',AGY_CLI_OSC7501:'off'}).AGY_CLI_OSC7501,'off');
  assert.equal(buildChildEnv('agy',{HC_TERMINAL_ID:'t79d'},false).AGY_CLI_OSC7501,undefined);
  assert.equal(buildChildEnv('agy',{}).AGY_CLI_OSC7501,undefined);
 }finally{await fs.rm(homeDir,{recursive:true,force:true});}
});

test('Legacy Windows AGY session without native OSC 7501 synthesizes working/idle status and yields to native OSC 7501',async()=>{
 const c=new ComposerColors({
  getProfile:()=>ray,
  allowLayoutFallback:false,
  windowsAgyStatusFallback:true,
  idleDebounceMs:40,
 });
 const t=new Terminal({cols:64,rows:16,allowProposedApi:true});
 try{
  let out='';
  await write(t,[
   '\x1b[2J\x1b[1;1H● Edited 2 files',
   '\r\n⡿ 2/4 steps · Running verification suite... 5s',
   '\r\n  ⎿  ✓ 점검 완료',
   '\r\n     ● 수정 검증 중',
   '\r\n' + '─'.repeat(58),
   '\r\n>',
   '\r\n' + '─'.repeat(58),
  ].join(''));
  await c.paintAgent(t,s=>{out+=s;},64,16,'agy');
  assert.ok(out.includes('\x1b]7501;state=working:app=antigravity\x1b\\'),'Must immediately emit working OSC 7501 when Braille spinner is active');

  // Remove spinner (turn finishes -> idle after debounce)
  out='';
  await write(t,[
   '\x1b[2J\x1b[1;1H  사용자님, 검증을 마쳤습니다.',
   '\r\n' + '─'.repeat(58),
   '\r\n>',
   '\r\n' + '─'.repeat(58),
  ].join(''));
  await c.paintAgent(t,s=>{out+=s;},64,16,'agy');
  assert.ok(!out.includes('state=idle'),'Must debounce working->idle transition');
  await new Promise(r=>setTimeout(r,55));
  assert.equal(c.changed(),true,'changed() must wake timer when idle debounce expires');
  await c.paintAgent(t,s=>{out+=s;},64,16,'agy');
  assert.ok(out.includes('\x1b]7501;state=idle:app=antigravity\x1b\\'),'Must emit idle OSC 7501 once debounce expires');

  // Once native OSC 7501 arrives, fallback yields permanently
  out='';
  await write(t,'\x1b]7501;state=working:app=antigravity:title=NativeTitle\x07');
  await c.paintAgent(t,s=>{out+=s;},64,16,'agy');
  assert.ok(!out.includes('7501;'),'Fallback must not emit duplicate OSC 7501 after native report arrives');
 }finally{
  t.dispose();
 }
});
