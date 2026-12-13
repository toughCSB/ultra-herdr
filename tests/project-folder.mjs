import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

// Exercise the installed-panel folder resolvers with the same two panes before and
// after the Mac project is rebound, from both local and remote clients.
const mods=path.dirname(process.env.SPACES_HOME);
const code=async mod=>readFile(path.join(mods,mod,"main.js"),"utf8");
const home="/Users/example",root=home+"/Ultra-herdr";
const api={space:null,focus:null,panels:[]};
const ctx=vm.createContext({spaces:()=>[api.space],panes:()=>api.panels,focused:()=>api.focus,
  shared:()=>null,EDITOR:"file-editor"});
const identity=new vm.SourceTextModule(await readFile(path.join(mods,"git-panel/project-identity.js"),"utf8"),{context:ctx});
await identity.link(()=>{});await identity.evaluate();
ctx.projectFolder=identity.namespace.projectFolder;
const readers=[];
for(const name of ["git-panel","file-explorer"]){
  const source=await code(name);
  const functions=["location","terminalFolder"].map(id=>{
    const start=source.indexOf("function "+id+"(");
    assert.ok(start>0);
    return source.slice(start,source.indexOf("\n}",start)+2);
  });
  readers.push(vm.runInContext("(()=>{const held=new Map();"+functions.join("\n")+";return location;})()",ctx));
}
for(const [mod,method] of [["project-search","location"],["go-to-file","where"]]){
  const source=await code(mod);
  const start=source.indexOf("  "+method+"() {");
  assert.ok(start>0);
  const body=source.slice(start,source.indexOf("\n  }",start)+4);
  const panel=vm.runInContext("({held:new Map(),"+body+"})",ctx);
  readers.push(()=>panel[method]());
}
for(const on of [null,"mac"]){
  const terminal=on?"mac/t7":"t7";
  api.space={id:"target",active:true,folder:root,machine:on,tabs:[{id:"tab",active:true}]};
  for(const [cwd,expected] of [[home,root],[root,root],[root+"/src",root+"/src"],[home+"/another",home+"/another"]]){
    api.panels=[{pane:"left",tab:"tab",terminal,cwd},{pane:"right",tab:"tab",terminal:"t8",cwd:home}];
    api.focus={tab:"tab",pane:"left",terminal,cwd,space:"target"};
    for(const reader of readers){
      const result=reader();
      assert.equal(result.on,on);
      assert.equal(result.cwd,expected);
    }
  }
  api.space.folder=home+"/other";
  api.panels[0].cwd=api.focus.cwd=home;
  for(const reader of readers)assert.equal(reader().cwd,home);
}
assert.equal(ctx.projectFolder({folder:root,machine:"mac"},home,"sv"),home);
console.log("Project folders: Git, Files, Search, Go to File use the correct machine and live subfolders");
