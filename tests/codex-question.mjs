import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const root=process.env.MOD_HOME;
if(!root)throw new Error('MOD_HOME must point to the built test bundle');
const {attentionAgents}=await import(pathToFileURL(root+'/attention-state.js'));
const terminal=(status,task,app='codex')=>({address:'t1',state:'live',created_ms:100,pid:10,foreground:{pid:11},turn:3,
 status:{app,state:status},labels:task?{'ultra.codex-task':JSON.stringify({v:1,session:'s',created:100,rootPid:10,agentPid:11,turnId:'turn',startedAt:1,completedAt:null,...task})}:{}});
const agent={address:'t1',status:'working',program:{key:'codex'}};
const project=t=>attentionAgents([agent],[t],null,null,null)[0].status;
assert.equal(project(terminal('working',{status:'inProgress',question:true})),'blocked','An async question needs the person');
assert.equal(project(terminal('working',{status:'inProgress'})),'working');
assert.equal(project(terminal('working',{status:'completed',question:true})),'working','Only a running turn can wait on a question');
assert.equal(project(terminal('working',{status:'inProgress',question:true},'claude-code')),'working','Only Codex task evidence is trusted');
console.log('PASS async Codex questions project as blocked while the turn runs');
