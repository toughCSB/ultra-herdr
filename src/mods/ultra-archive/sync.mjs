import {splitViews} from './splits.mjs';
import {spawn} from 'node:child_process';
import {syncArchive} from './backend.mjs';
import {syncSidebar} from './sidebar.mjs';
import {syncTodos} from './todos.mjs';

class Rpc {
  constructor() {
    this.child = spawn(process.platform === 'win32' ? 'hc.exe' : 'hc', ['connect'],
      {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    this.pending = new Map();
    this.sequence = 0;
    this.buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => this.read(chunk));
    this.child.stdout.on('error', error => this.fail(error));
    this.child.stdin.on('error', error => this.fail(error));
    this.child.stderr.on('data', () => {});
    this.child.on('error', error => this.fail(error));
    this.child.on('exit', code => this.fail(new Error(`Core connection exited (${code})`)));
  }
  read(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > 10_000_000) return this.fail(new Error('Core reply too large'));
    for (;;) {
      const end = this.buffer.indexOf('\n');
      if (end < 0) break;
      const line = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end + 1);
      if (!line) continue;
      let reply;
      try { reply = JSON.parse(line); } catch { return this.fail(new Error('Invalid Core reply')); }
      const wait = this.pending.get(reply.id);
      if (!wait) continue;
      this.pending.delete(reply.id);
      clearTimeout(wait.timer);
      if (reply.error) {
        const error = new Error(reply.error.message ?? 'Core request failed');
        error.kind = reply.error.data?.kind;
        wait.reject(error);
      } else wait.resolve(reply.result);
    }
  }
  fail(error) {
    for (const wait of this.pending.values()) {clearTimeout(wait.timer); wait.reject(error);}
    this.pending.clear();
  }
  request(method, params) {
    const id = ++this.sequence;
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {this.pending.delete(id); reject(new Error('Core request timed out'));}, 5500);
      this.pending.set(id,{resolve,reject,timer});
      try {this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');}
      catch(error) {clearTimeout(timer); this.pending.delete(id); reject(error);}
    });
  }
  close() {this.child.stdin.end(); this.child.kill();}
}

const rpc = new Rpc();
const lifetime = setTimeout(() => {rpc.close();}, 19_000);
try {
  const request = JSON.parse(process.argv[2] ?? '{}');
  let result;
  if (request.splitViews) result = await splitViews(request.splitViews, rpc);
  else if (request.todo) result = await syncTodos(request.todo, rpc);
  else {
    const archive = await syncArchive(request, rpc);
    const known = archive.machines.map(({on, coreId, name}) => ({on, coreId, name}));
    let sidebar;
    try {
      sidebar = await syncSidebar({
        operations: Array.isArray(request.sidebarOperations) ? request.sidebarOperations : [],
        docName: request.sidebarDocName,
      }, rpc, known);
    } catch (error) {
      sidebar = {machines: [], acknowledged: [], errors: [{on: null, message: String(error?.message ?? error)}]};
    }
    result = {...archive, sidebar};
  }
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stdout.write(JSON.stringify({machines:[], acknowledged:[], conflicts:[],
    errors:[{on:null,message:String(error?.message ?? error)}]}));
  process.exitCode = 1;
} finally {
  clearTimeout(lifetime);
  rpc.close();
}
