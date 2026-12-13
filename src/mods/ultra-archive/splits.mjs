// Use the app document on each Core, independent of the OS and its state directories.
export function splitRects(node, box=[0,0,1,1], out=[], depth=0){
  if(!node || depth>24||out.length>=48)return out;
  const children=node.children;
  if(!Array.isArray(children)||!children.length){
    const id=node.content?.terminal || (node.content?.mod && node.id);
    if(id)out.push([id,...box]);
    return out;
  }
  const axis=node.type==='column'?1:0;
  const weights=children.map(x=>Number.isFinite(x.size?.weight)&&x.size.weight>0?x.size.weight:1);
  const total=weights.reduce((a,b)=>a+b,0);
  let cursor=box[axis];
  for(const [i,child] of children.entries()){
    const next=box.slice();
    next[axis]=cursor;
    next[axis+2]*=weights[i]/total;
    cursor+=next[axis+2];
    splitRects(child,next,out,depth+1);
  }
  return out;
}

export async function splitViews(targets,rpc){
  await rpc.request('hello',{generation:1});
  const result={};
  await Promise.all(targets.map(async({on,tabs})=>{
    try {
      const data=await rpc.request('doc.get',{name:'herdr-app',...(on?{on}:{})});
      for(const project of data.value?.spaces??[])for(const tab of project.tabs??[]){
        if(!tabs.includes(tab.id))continue;
        const cells=splitRects(tab.root);
        if(cells.length>1) result[(on?on+'/':'')+tab.id]=cells.map(([id,...rect])=>[(on?on+'/':'')+id,...rect]);
      }
    } catch { /* Missing remote layout: omit the drawing rather than guess. */ }
  }));
  return result;
}
