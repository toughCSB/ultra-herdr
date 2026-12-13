"""Idempotent, backed-up hook for the existing Codex HUD (no vendor edits)."""
from pathlib import Path
import json,hashlib,os,subprocess,datetime
home=Path.home()
hud=home/('AppData/Local/CodexHudIntegration/current' if os.name=='nt' else '.local/share/codex-hud-integration/current')
helper=home/'.config/herdr-app/mods/ultra-chrome/composer-colors.cjs'
assert helper.is_file(),'Install Ultra-Herdr composer-colors.cjs first'
host=hud/'hud-host.cjs';raw=host.read_bytes();source=raw.decode()
marker='// Ultra-Herdr live composer colors v1'
if marker not in source:
 anchor="const terminal=new Terminal({cols,rows:childRows,allowProposedApi:true,scrollback:1000});"
 assert source.count(anchor)==1,'Unsupported HUD terminal initialization'
 addition=marker+"\nlet composerColors=null;try{if(env.HC_TERMINAL_ID)composerColors=new (require("+json.dumps(str(helper))+ ").ComposerColors)({env});}catch{}"
 source=source.replace(anchor,anchor+'\n'+addition)
 anchor='  if(!footer){';assert source.count(anchor)==1,'Unsupported HUD footer'
 paint='await composerColors?.paint(terminal,writeOutput,footer,cols,childRows);' if 'async function compose()' in source else 'composerColors?.paint(terminal,data=>process.stdout.write(data),footer,cols,childRows).catch(()=>{});'
 source=source.replace(anchor,'  '+paint+'\n'+anchor)
 anchor='  const now=Date.now(),expired=sizeReplies.expire(now,1000);';assert source.count(anchor)==1,'Unsupported HUD timer'
 source=source.replace(anchor,'  if(composerColors?.changed())redraw();\n'+anchor)
 backup=home/'.local/state/ultra-herdr/composer-adapter'/datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
 backup.mkdir(parents=True,exist_ok=True);(backup/'hud-host.cjs').write_bytes(raw)
 manifest=hud/'bundle-manifest.json';manifest_raw=manifest.read_bytes();(backup/'bundle-manifest.json').write_bytes(manifest_raw)
 tmp=host.with_suffix('.check.cjs');tmp.write_text(source,encoding='utf-8')
 subprocess.run(['node','--check',str(tmp)],check=True)
 assert host.read_bytes()==raw,'HUD changed concurrently'
 os.replace(tmp,host)
 m=json.loads(manifest_raw);m['files']['hud-host.cjs']=hashlib.sha256(host.read_bytes()).hexdigest()
 tmp=manifest.with_suffix('.tmp');tmp.write_text(json.dumps(m,ensure_ascii=False,indent=2)+'\n');os.replace(tmp,manifest)
 print(json.dumps({'installed':True,'backup':str(backup),'sha256':m['files']['hud-host.cjs']}))
else:print(json.dumps({'installed':True,'unchanged':True,'sha256':hashlib.sha256(raw).hexdigest()}))
