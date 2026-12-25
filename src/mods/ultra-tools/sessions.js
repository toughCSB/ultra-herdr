import {div} from 'gpui-kit';
import {agents, checking, exec, machines, panes, run, shared, spaces, terminals, theme} from 'herdr';
import {DEVICE} from './release.js';
import {resolveArchive} from './archive-state.js';
import {button, device, input, label, line, list, note, row} from './ui.js';
import {liveMatch, targetPlan, sameFolder} from './sessions-model.mjs';

const reader = "import os,runpy,pathlib; runpy.run_path(str(pathlib.Path(os.environ.get('HERDR_APP_HOME') or pathlib.Path.home()/'.config/herdr-app')/'mods/ultra-tools/sessions.py'),run_name='__main__')";
const pageSize=12;
const localName=on=>device(on,DEVICE);
const machineKey=on=>on??'@local';
const readableDate=ms=>ms?new Date(ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';

function targets() {
  const all=machines().filter(m=>m.layout==='ready');
  return all.length?all:[{name:null,layout:'ready'}];
}

function claudeHints(on) {
  return terminals().filter(t => (on==null?!String(t.address).includes('/'):String(t.address).startsWith(on+'/')) &&
    String(t.status?.app || t.report?.app || t.program?.key || '').toLowerCase().includes('claude'))
    .map(t=>({address:t.address.split('/').pop(),pid:t.foreground?.pid,cwd:t.foreground?.cwd||t.cwd}))
    .filter(t=>Number.isInteger(t.pid)&&typeof t.cwd==='string');
}

async function request(on,payload) {
  const onMac=localName(on)==='Mac';
  const r=await exec(onMac?'python3':'python',
    ['-I','-B','-X','utf8','-c',reader,JSON.stringify({...payload,live:claudeHints(on)})],
    {on,timeout:22000});
  if(r.code!==0 && !r.stdout) throw Error(localName(on)+' 기록 조회가 실패했습니다.');
  let data;
  try {data=JSON.parse(r.stdout);} catch {throw Error(localName(on)+' 기록 응답을 읽을 수 없습니다.');}
  if(data.error) throw Error(localName(on)+' '+data.error);
  return data;
}

function selectedLive(row,proofs) {
  const raw=proofs[machineKey(row.on)]??{};
  const prefix=row.on==null?'':row.on+'/';
  const bound=Object.fromEntries(Object.entries(raw).map(([id,sid])=>[prefix+id,sid]));
  return liveMatch(row,terminals(),panes(),bound);
}

export class Sessions {
  constructor(host) {
    this.host=host;
    this.entries=[];
    this.proofs={};
    this.issues=[];
    this.scope=host.space?.folder?'project':'all';
    this.machine='all';
    this.agent='all';
    this.page=0;
    this.selected=null;
    this.loaded=false;
    this.loading=false;
  }

  start(cx) {
    if(!checking()) this.load(cx);
  }

  close() {
    this.selected=null;
  }

  load(cx) {
    if(this.loading || this.host.busy || this.host.closed) return;
    this.loading=true;
    this.host.job(cx,async()=>{
      const all=[],issues=[],proofs={};
      try {
        await Promise.all(targets().map(async m=>{
          try {
            const result=await request(m.name,{action:'list',limit:120});
            if(!Array.isArray(result.rows)) throw Error('목록 형식이 올바르지 않습니다.');
            for(const item of result.rows) {
              if(!['Codex','Claude','AGY','Grok'].includes(item.agent) || typeof item.cwd!=='string' ||
                  typeof item.id!=='string') continue;
              all.push({...item,on:m.name,windows:localName(m.name)!=='Mac'});
            }
            proofs[machineKey(m.name)]=result.live??{};
            for(const issue of result.issues??[]) issues.push(localName(m.name)+' · '+issue);
          } catch(error) {issues.push(localName(m.name)+' · '+String(error.message||error).slice(0,180));}
        }));
        if(this.host.closed)return;
        this.entries=all.sort((a,b)=>b.at-a.at);
        this.proofs=proofs;
        this.issues=issues;
        this.loaded=true;
        this.page=0;
        this.selected=null;
      } finally {this.loading=false;}
    });
  }

  activeOnly() {
    const index=new Map(spaces().map(s=>[s.id,s]));
    return agents().filter(a=>/(?:antigravity|\bagy\b|grok)/i.test(a.app??''))
      .map(a=>{
        const space=index.get(a.space),pane=panes().find(p=>p.pane===a.pane&&p.terminal===a.address);
        if(!space||!pane)return null;
        return {liveOnly:true,id:a.address,on:space.machine??null,cwd:pane.cwd||space.folder,
          title:a.pane_name||a.tab_name||a.title||'실행 중인 세션',
          agent:/grok/i.test(a.app)?'Grok':'AGY',at:a.since??0,pane:a.pane,windows:localName(space.machine)!=='Mac'};
      }).filter(Boolean);
  }

  filtered() {
    const text=this.host.field.value().trim().toLowerCase();
    const current=this.host.space;
    return [...this.activeOnly(),...this.entries].filter(item=>
      (this.machine==='all'||machineKey(item.on)===this.machine) &&
      (this.agent==='all'||item.agent===this.agent) &&
      (this.scope!=='project'||(current&&item.on===current.machine&&sameFolder(item.cwd,current.folder,item.windows))) &&
      (!text||[item.id,item.title,item.cwd,item.agent,localName(item.on)].join(' ').toLowerCase().includes(text)));
  }

  choose(item,cx) {
    this.restartTarget=null;
    this.selected=item;
    this.host.field.blur();
    this.host.handle.focus();
    cx.notify();
  }

  back(cx) {
    this.selected=null;
    this.host.error='';
    this.host.handle.focus();
    cx.notify();
  }

  focus(pane) {
    if(!panes().some(p=>p.pane===pane)) throw Error('현재 페인을 다시 확인해 주세요.');
    run('pane.focus',{pane});
    this.host.dismiss();
  }

  open(cx) {
    const item=this.selected;
    if(!item || this.host.busy || this.loading)return;
    if(item.liveOnly) {
      try {this.focus(item.pane);} catch(error) {this.host.error=String(error.message||error);cx.notify();}
      return;
    }
    this.host.job(cx,async()=>{
      if(!this.entries.some(x=>x.id===item.id&&x.agent===item.agent&&x.on===item.on&&x.cwd===item.cwd))
        throw Error('목록이 바뀌었습니다. 새로고침하세요.');
      if(!targets().some(m=>m.name===item.on)) throw Error('대상 기기가 연결되지 않았습니다.');
      let live=selectedLive(item,this.proofs);
      if(live.kind==='open'){this.focus(live.pane);return;}
      if(live.kind==='uncertain') throw Error(live.reason);
      const checked=await request(item.on,{action:'verify',agent:item.agent,id:item.id,cwd:item.cwd});
      if(!checked.ok) throw Error(checked.error||'기록을 확인할 수 없습니다.');
      this.proofs[machineKey(item.on)]=checked.live??{};
      if(this.host.closed)return;
      live=selectedLive(item,this.proofs);
      if(live.kind==='open'){this.focus(live.pane);return;}
      if(live.kind==='uncertain') throw Error(live.reason);
      const archive=resolveArchive(spaces(),shared('ultra.archive.v1')).bySpace;
      const archived=new Set([...archive].filter(([,v])=>v?.archived).map(([id])=>id));
      const [command,args]=targetPlan(item,spaces(),archived,{colorHost:true});
      run(command,args);
      this.host.dismiss();
    });
  }

  restart(item,live,cx) {
    const terminal=terminals().find(t=>t.address===live.address);
    if(!terminal?.created_ms || live.kind!=='open' || this.host.busy)return;
    if(this.restartTarget!==terminal.created_ms){
      this.restartTarget=terminal.created_ms;cx.notify();return;
    }
    this.restartTarget=null;
    this.host.job(cx,async()=>{
      const result=await request(item.on,{action:'restart',agent:item.agent,id:item.id,cwd:item.cwd,
        address:live.address.split('/').pop(),created:terminal.created_ms});
      if(!this.host.closed&&result.requested)this.host.message='같은 페인에 재시작을 요청했습니다. 페인에서 결과를 확인하세요.';
    });
  }

  render(cx) {
    if(shared('names.hidden')) return [note('이름 가리기를 해제한 뒤 다시 열어 주세요.')];
    const t=theme(),v=this.host;
    if(this.selected) {
      const item=this.selected,live=item.liveOnly?{kind:'open',pane:item.pane}:selectedLive(item,this.proofs);
      return [line().child(button('session-back','‹  목록',(_,context)=>this.back(context)))
        .child(label(item.agent+'  ·  '+localName(item.on)))
        .child(button('session-refresh','새로고침',(_,context)=>this.load(context),false,!v.busy&&!this.loading)),
      line().child(div().font_semibold().text_size(16).child(item.title)),
      note('대화 ID  '+item.id),note('작업 폴더  '+item.cwd),
      note(item.liveOnly?'이 에이전트는 현재 실행 중인 화면으로 이동할 수 있습니다.':
        live.kind==='open'?'같은 대화가 열려 있습니다. 기존 페인으로 이동합니다.':
        live.kind==='uncertain'?live.reason:'이 기기의 기록과 폴더를 다시 확인한 뒤 새 탭에서 이어 엽니다.'),
      line().child(button('session-open',item.liveOnly||live.kind==='open'?'기존 페인으로 이동':'이어서 열기',
        (_,context)=>this.open(context),true,!v.busy&&!this.loading&&live.kind!=='uncertain'))
        .when(!item.liveOnly&&live.kind==='open'&&['Codex','Claude'].includes(item.agent),e=>
          e.child(button('session-restart',this.restartTarget?'현재 대화 종료 후 재시작 확인':'대기 세션 재시작',
            (_,context)=>this.restart(item,live,context),false,!v.busy))),
      ...(this.restartTarget?[note('입력창이 비어 있는지 확인하세요. 선택한 대화만 /exit 후 같은 셸에서 다시 시작합니다.')]:[]),
      note('작업 중인 에이전트와 입력 초안은 건드리지 않습니다. 명시적으로 선택한 대화만 이어 엽니다.')];
    }
    const filtered=this.filtered(),pages=Math.max(1,Math.ceil(filtered.length/pageSize));
    this.page=Math.min(this.page,pages-1);
    const first=this.page*pageSize;
    return [line().children([['all','모든 프로젝트'],['project','이 프로젝트']].map(([key,title])=>
      button('session-scope-'+key,title,(_,context)=>{this.scope=key;this.page=0;context.notify();},
        this.scope===key,key!=='project'||!!v.space)))
      .child(div().flex_1()).child(note(this.loading?'기록 조회 중…':this.loaded?filtered.length+'개 대화':'기록 조회 전'))
      .child(button('session-reload','새로고침',(_,context)=>this.load(context),false,!v.busy&&!this.loading)),
    line().children([['all','모든 기기'],...targets().map(m=>[machineKey(m.name),localName(m.name)])].map(([key,title])=>
      button('session-machine-'+key,title,(_,context)=>{this.machine=key;this.page=0;context.notify();},this.machine===key))),
    line().children(['all','Codex','Claude','AGY','Grok'].map(key=>
      button('session-agent-'+key,key==='all'?'모든 에이전트':key,(_,context)=>{this.agent=key;this.page=0;context.notify();},this.agent===key)))
      .child(input(v.field)),
    list('session-list').children(filtered.slice(first,first+pageSize).map((item,i)=>
      row('session-row-'+i).h(46).cursor_pointer().on_click((_,context)=>this.choose(item,context))
        .child(div().w(75).flex_none().text_color(t.accent).font_medium().child(item.agent))
        .child(label(item.title))
        .child(note(localName(item.on)).w(46))
        .child(note(item.liveOnly?'실행 중':readableDate(item.at)).w(108))))
      .when(!filtered.length,el=>el.child(note(this.loading?'대화 기록을 불러오고 있습니다.':
        '확인된 대화가 없습니다. 기기나 프로젝트 필터를 바꿔 보세요.'))),
    line().child(note(this.issues.slice(0,2).join('  ·  ')||
      '기기·작업 폴더·대화 ID를 확인하고, 이미 열린 대화는 그 자리로 이동합니다.'))
      .child(div().flex_1())
      .child(button('session-prev','이전',(_,context)=>{this.page--;context.notify();},false,this.page>0))
      .child(button('session-next','다음',(_,context)=>{this.page++;context.notify();},false,this.page+1<pages))];
  }
}
