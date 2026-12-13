import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';

// Cache the module itself, not a partially linked dependency tree. Node links
// siblings concurrently and owns recursion, including shared imports.
export function linker(home,context,mocks={}){
  const cache=new Map(Object.entries(mocks));
  return name=>{
    if(!cache.has(name)){
      if(!name.startsWith('./'))throw Error('No mock for '+name);
      const source=readFileSync(join(home,name),'utf8');
      cache.set(name,new vm.SourceTextModule(source,{context,identifier:join(home,name)}));
    }
    return cache.get(name);
  };
}
