import {open,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isAbsolute,join} from 'node:path';
const source=process.argv[2]?.replace(/^"(.+)"$/,'$1');
if(!source||!isAbsolute(source)||!source.toLowerCase().endsWith('.png'))throw Error('Select a PNG');
const file=await open(source,'r');
let buf;
try {
  const info=await file.stat();
  if(!info.isFile()||info.size>1048576||info.size<32)throw Error('Invalid size');
  buf=Buffer.alloc(info.size);
  if((await file.read(buf)).bytesRead!==info.size||buf.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'
    ||buf.toString('ascii',12,16)!=='IHDR'||[16,20].some(i=>buf.readUInt32BE(i)>2048||!buf.readUInt32BE(i)))throw Error('Invalid image');
} finally {await file.close();}
const dir=fileURLToPath(new URL('../../data/ultra-tools/',import.meta.url));
const name=createHash('sha256').update(buf).digest('hex')+'.png';
await mkdir(dir,{recursive:true});
await writeFile(join(dir,name),buf,{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e;});
process.stdout.write('data/ultra-tools/'+name);
