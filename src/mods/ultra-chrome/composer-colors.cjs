'use strict';
// Presentation only. Never sends keys, changes a draft, or restarts Codex.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const rgb=h=>/^#[0-9a-f]{6}$/i.test(h??'')?[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)):null;
const unpack=n=>[(n>>>16)&255,(n>>>8)&255,n&255];
const luminance=c=>c.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4).reduce((v,x,i)=>v+x*[0.2126,0.7152,0.0722][i],0);
const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+0.05)/(Math.min(luminance(a),luminance(b))+0.05);
function surface(p){
 const bg=rgb(p?.background),fg=rgb(p?.foreground);if(!bg||!fg)return null;
 if(p.name==='ultra-pink')return {bg:rgb('#d4cbd0'),fg:rgb('#8b2456')};
 const light=0.299*bg[0]+0.587*bg[1]+0.114*bg[2]>128;
 return {bg:bg.map(v=>Math.round(light?v*0.96:v*0.88+255*0.12)),fg};
}
class ComposerColors {
 constructor({env=process.env,getProfile}={}){
  this.env=env;this.getProfile=getProfile;this.nextRead=0;this.profile=null;
 }
 readProfile(){
  if(this.getProfile)return this.getProfile();
  const id=this.env.HC_TERMINAL_ID;if(!/^t[0-9a-z]+$/.test(id??''))return null;
  const now=Date.now();if(now<this.nextRead)return this.profile&&this.profile.expires>now?this.profile:null;
  this.nextRead=now+200;
  try{const p=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/herdr-app/.ultra-terminal-colors',id+'.json'),'utf8'));
   this.profile=p.v===1&&p.terminal===id&&p.expires>now?p:null;
  }catch{this.profile=null;}
  return this.profile;
 }
 changed(){const p=this.readProfile(),stamp=p?JSON.stringify([p.name,p.background,p.foreground]):'';if(stamp===this.stamp)return false;this.stamp=stamp;return true;}
 async paint(terminal,write,footer,cols,childRows){
  const p=this.readProfile(),s=surface(p);if(!s)return false;
  const b=terminal.buffer.active;
  if(!footer){
   for(let y=b.cursorY+1;y<Math.min(childRows,b.cursorY+9);y++){
    const text=b.getLine(b.viewportY+y)?.translateToString(true)??'';
    if(/^\s*[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i.test(text)){footer={row:y};break;}
   }
  }
  if(!footer||!Number.isInteger(footer.row))return false;
  const status=footer.row;
  if(status<1||status>childRows)return false;
  let prompt=-1;
  for(let y=status-1;y>=Math.max(0,status-32);y--){
   if(/^\s?› /.test(b.getLine(b.viewportY+y)?.translateToString(true)??'')){prompt=y;break;}
  }
  // Dialogs and transcript browsing may contain an old prompt. Only paint the
  // live input holding Codex's cursor immediately above its verified footer.
  if(prompt<0||b.cursorY<prompt||b.cursorY>=status)return false;
  let start=prompt;
  if(prompt>0&&!(b.getLine(b.viewportY+prompt-1)?.translateToString(true)??'').trim())start--;
  let out='\x1b7';
  const regions=[];
  // Previously submitted prompts also retain their startup fill. Repaint only
  // prompt blocks, never arbitrary transcript/code rows or their syntax colors.
  for(let y=0;y<start;y++){
   const line=b.getLine(b.viewportY+y),text=line?.translateToString(true)??'';
   if(!/^\s?› /.test(text))continue;
   const cell=line.getCell(text.indexOf('›'));if(!cell?.isBgRGB())continue;
   const color=cell.getBgColor(),old=unpack(color);if(Math.max(...old)-Math.min(...old)>60)continue;
   const bg=rgb(p.background),light=luminance(bg)>0.35;
   const fill=bg.map(v=>Math.round(light?v*0.98:v*0.84+255*0.16));
   regions.push({y,bg:fill,fg:rgb(p.foreground)});
   while(y+1<start){const next=b.getLine(b.viewportY+y+1)?.getCell(0);if(!next?.isBgRGB()||next.getBgColor()!==color)break;regions.push({y:++y,bg:fill,fg:rgb(p.foreground)});}
  }
  for(let y=start;y<status;y++)regions.push({y,...s});
  for(const region of regions){
   const {y}=region,base=`\x1b[0;38;2;${region.fg.join(';')};48;2;${region.bg.join(';')}m`;
   const line=b.getLine(b.viewportY+y);out+=`\x1b[${y+1};1H${base}\x1b[2K`;
   if(!line)continue;
   let end=Math.min(cols,line.length);
   while(end>0&&!(line.getCell(end-1)?.getChars()??'').trim())end--;
   let last=base;
   for(let x=0;x<end;x++){
    const c=line.getCell(x);if(!c||c.getWidth()===0)continue;
    let fg=region.fg;
    if(c.isFgRGB()){const custom=unpack(c.getFgColor());if(contrast(custom,region.bg)>=4.5)fg=custom;}
    else if(c.isFgPalette()){const custom=rgb(p.ansi?.[c.getFgColor()]);if(custom&&contrast(custom,region.bg)>=4.5)fg=custom;}
    const attrs=['0'];if(c.isBold())attrs.push('1');if(c.isItalic())attrs.push('3');if(c.isUnderline())attrs.push('4');
    const style=`\x1b[${attrs.join(';')};38;2;${fg.join(';')};48;2;${region.bg.join(';')}m`;
    if(style!==last){out+=style;last=style;}out+=c.getChars()||' ';
   }
  }
  await write(out+'\x1b[0m\x1b8');return true;
 }
}
module.exports={ComposerColors,surface,contrast};
