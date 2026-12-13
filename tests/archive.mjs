import {linker} from './helpers/linker.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const home=process.env.ARCHIVE_HOME;
if (!home) throw new Error('ARCHIVE_HOME must point to the built test bundle');
const source=await readFile(home+'/store.js','utf8');
const backendContext=vm.createContext({structuredClone});
const backend=new vm.SourceTextModule(await readFile(home+'/backend.mjs','utf8'),{context:backendContext});
await backend.link(async name=>new vm.SourceTextModule(await readFile(home+'/'+name.slice(2),'utf8'),{context:backendContext}));
await backend.evaluate();
async function setup({records,spaces,connected=true,coreId='core-A'}) {
  let data={schema:1,machines:{'@local':{coreId,connected}},records,pending:[],conflicts:[],attention:{},sync:{ready:true,inflight:[]}};
  const calls=[];
  const api={shared:()=>data,setShared:(_key,value)=>data=value,spaces:()=>spaces,agents:()=>[],terminals:()=>[],panes:()=>[],focused:()=>({}),
    run:(...args)=>calls.push(args),openOverlay:()=>{},notify:()=>{},exec:()=>{},appHome:()=>'',layout:()=>({})};
  const context=vm.createContext({Date,Math,Set,Map,console});
  const mock=new vm.SyntheticModule(Object.keys(api),function(){for(const [key,value] of Object.entries(api))this.setExport(key,value);},{context});
  const mod=new vm.SourceTextModule(source,{context});
  const link=linker(home,context,{herdr:mock});
  await mod.link(link);await mod.evaluate();
  return {api:mod.namespace,calls,state:()=>data};
}
const rec=(id,archived=true,at=1,folder='/project',name='Project')=>({coreId:'core-A',on:null,spaceId:id,name,folder,
  archived:{value:archived,rev:'rev-'+id,at},note:{value:'preserved '+id,rev:'note-'+id,at:1}});
const space=(id,folder='/project',name='Project')=>({id,name,folder,machine:null});
let checks=0;
async function check(name,fn){try{await fn();checks++;console.log('PASS '+name);}catch(e){console.error('FAIL '+name);throw e;}}
await check('updated project ID restores original archive and preserves notes',async()=>{
  const t=await setup({records:{'core-A:old':rec('old')},spaces:[space('new')]});
  assert.equal(t.api.archiveEntries().find(e=>e.key==='core-A:old').available,true);
  assert.equal(t.api.isArchived('new'),true);
  assert.equal(t.api.restoreSpace('core-A:old'),true);
  assert.equal(t.api.isArchived('new'),false);
  assert.equal(t.calls.at(-1)[1].id,'new');
  assert.equal(t.state().pending[0].spaceId,'old');
  assert.equal(t.state().records['core-A:old'].note.value,'preserved old');
});
await check('a stored key cannot restore another ID from the same machine',async()=>{
  const t=await setup({records:{'core-A:same':rec('other')},spaces:[space('same')]});
  assert.equal(t.api.isArchived('same'),false);
  assert.equal(t.api.restoreSpace('core-A:same'),false);
  assert.equal(t.state().pending.length,0);
  assert.equal(t.calls.length,0);
});
await check('a new conflicting folder or disconnected machine invalidates a previous lookup',async()=>{
  const list=[space('new')];
  const t=await setup({records:{'core-A:old':rec('old')},spaces:list});
  assert.equal(t.api.isArchived('new'),true);
  list.push(space('other'));
  assert.equal(t.api.restoreSpace('core-A:old'),false);
  list.pop();
  t.state().machines['@local'].connected=false;
  assert.equal(t.api.restoreSpace('core-A:old'),false);
  assert.equal(t.state().pending.length,0);
  assert.equal(t.calls.length,0);
  assert.equal(t.state().records['core-A:old'].note.value,'preserved old');
});
await check('pending notes and restores keep the original ID and per-field revisions',async()=>{
  const t=await setup({records:{'core-A:old':rec('old')},spaces:[space('new')]});
  assert.ok(t.api.saveNote('core-A:old','pending memo'));
  assert.ok(t.api.restoreSpace('core-A:old'));
  const e=t.api.archiveEntries().find(e=>e.spaceId==='new');
  assert.equal(e.note,'pending memo');
  assert.equal(e.archived,false);
  assert.equal(e.pending,true);
  assert.equal(t.state().pending[0].baseRev,'note-old');
  assert.equal(t.state().pending[1].baseRev,'rev-old');
  assert.ok(t.state().pending.every(op=>op.spaceId==='old'));
});
await check('older duplicate cannot re-hide a restored project',async()=>{
  const t=await setup({records:{'core-A:older':rec('older',true,1),'core-A:newer':rec('newer',true,2)},spaces:[space('newer')]});
  assert.equal(t.api.restoreSpace('core-A:older'),true);
  assert.equal(t.api.isArchived('newer'),false);
  assert.equal(JSON.stringify(t.state().pending.map(o=>o.spaceId).sort()),JSON.stringify(['newer','older']));
});
await check('old archive alias does not hide a currently visible exact project',async()=>{
  const t=await setup({records:{'core-A:old':rec('old'),'core-A:new':rec('new',false,2)},spaces:[space('new')]});
  assert.equal(t.api.isArchived('new'),false);
  assert.equal(t.api.restoreSpace('core-A:old'),true);
  assert.equal(t.api.isArchived('new'),false);
});
for(const [name,extra] of [
  ['offline machine',{connected:false}],['changed core identity',{coreId:'core-B'}],
  ['ambiguous same-name projects',{spaces:[space('one'),space('two')]}],
  ['different project folder',{spaces:[space('new','/other')]}],
  ['reused ID with a different folder',{spaces:[space('old','/other')]}],
  ['missing project layout',{spaces:[]}],
]) await check(name+' stays protected',async()=>{
  const t=await setup({records:{'core-A:old':rec('old')},spaces:[space('new')],...extra});
  assert.equal(t.api.restoreSpace('core-A:old'),false);
  assert.equal(t.state().pending.length,0);
  assert.equal(t.state().records['core-A:old'].archived.value,true);
});
await check('Windows path spelling resolves safely within the same machine',async()=>{
  const t=await setup({records:{'core-A:old':rec('old',true,1,'D:\\Project\\Demo\\')},spaces:[space('new','d:/project/demo')]});
  assert.equal(t.api.restoreSpace('core-A:old'),true);
});
for(const [name,stored,live,allowed] of [
  ['extended Windows drive','\\\\?\\D:\\Project\\Demo\\','d:/project/demo',true],
  ['UNC share','\\\\Server\\Share\\Demo\\','//server/share/demo',true],
  ['extended UNC share','\\\\?\\UNC\\Server\\Share\\Demo\\','//server/share/demo',true],
  ['foreign Windows drive','D:\\Project\\Demo','E:/Project/Demo',false],
  ['foreign UNC share','\\\\Server\\Share\\Demo','//server/other/demo',false],
  ['case-sensitive POSIX path','/Projects/Demo','/projects/demo',false],
  ['Windows path versus POSIX path','D:\\Project\\Demo','/d/Project/Demo',false],
]) await check(name+' has the same UI restore and backend write decision',async()=>{
  const t=await setup({records:{'core-A:old':rec('old',true,1,stored)},spaces:[space('new',live)]});
  assert.equal(t.api.restoreSpace('core-A:old'),allowed);
  assert.equal(t.state().pending.length,allowed?1:0);
  assert.equal(t.state().records['core-A:old'].note.value,'preserved old');
  const operation={id:'op-'+checks,coreId:'core-AAAA',on:null,spaceId:'new',name:'Project',folder:live,
    field:'archived',value:false,baseRev:'rev-new',at:2};
  const result=backend.namespace.applyOperations({schema:1,records:{new:rec('new',true,1,stored)}},[operation]);
  assert.equal(result.acknowledged.includes(operation.id),allowed);
  assert.equal(result.conflicts.some(c=>c.kind==='identity'),!allowed);
  assert.equal(result.value.records.new.archived.value,allowed?false:true);
});
await check('normalized duplicate projects remain ambiguous',async()=>{
  const t=await setup({records:{'core-A:old':rec('old',true,1,'\\\\?\\UNC\\Server\\Share\\Demo')},
    spaces:[space('first','//server/share/demo'),space('second','\\\\SERVER\\SHARE\\DEMO')]});
  assert.equal(t.api.restoreSpace('core-A:old'),false);
  assert.equal(t.state().pending.length,0);
});
await check('exact session ID uses normalized folder while keeping its note and pending identity',async()=>{
  const t=await setup({records:{'core-A:same':rec('same',true,1,'\\\\?\\D:\\Project\\Demo')},
    spaces:[space('same','d:/project/demo')]});
  assert.equal(t.api.restoreSpace('core-A:same'),true);
  assert.equal(t.state().pending[0].spaceId,'same');
  assert.equal(t.state().records['core-A:same'].note.value,'preserved same');
});
await check('persisted record with a different Core identity cannot bind an exact session ID',async()=>{
  const t=await setup({records:{'core-A:same':{...rec('same'),coreId:'core-B'}},spaces:[space('same')]});
  assert.equal(t.api.restoreSpace('core-A:same'),false);
  assert.equal(t.state().pending.length,0);
});
console.log(`${checks} ARCHIVE_REGRESSIONS_OK`);
