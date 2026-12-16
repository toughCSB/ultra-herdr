// Stable across renames, including two checkouts with the same display name.
export const PROJECT_PINS = "ultra.project.pins.v1";
export const pinId = space => JSON.stringify([space.machine ?? null, space.id]);
export const pinnedProjects = saved => new Set(Array.isArray(saved) ? saved : []);

// Preserve POSIX spelling and case. Windows drive and UNC paths use one
// spelling for ordinary and extended (\\?\) forms.
export function canonicalProjectFolder(path){
  if(typeof path!=='string'||!path)return null;
  const slashed=path.replaceAll('\\','/');
  let windows=slashed;
  if(windows.startsWith('//?/')){
    windows=windows.slice(4);
    if(/^unc\//i.test(windows))windows='//'+windows.slice(4);
    else if(!/^[a-z]:\//i.test(windows))return null;
  }
  if(/^[a-z]:\//i.test(windows)){
    const drive=windows[0].toLowerCase();
    const rest=windows.slice(2).replace(/\/+/g,'/').replace(/\/+$/,'');
    return `win:drive:${drive}:${rest.toLowerCase()||'/'}`;
  }
  if(windows.startsWith('//')){
    const parts=windows.slice(2).split('/').filter(Boolean);
    if(parts.length<2||windows.startsWith('///'))return null;
    return 'win:unc:'+parts.join('/').toLowerCase();
  }
  return 'posix:'+((path.replace(/\/+$/,'')||'/'));
}

export function sameProjectFolder(a,b){
  const first=canonicalProjectFolder(a);
  return first!==null&&first===canonicalProjectFolder(b);
}

// A running agent keeps its launch directory when its space is rebound.
// Only repair the Ultra desktop checkout's original Mac home. Never follow a
// display name, another machine, or override a real cd into a different folder.
export function projectFolder(space,cwd,on=space?.machine){
  const root=space?.folder;
  if((space?.machine??null)!==(on??null))return cwd;
  if(typeof root!=="string"||!/^\/Users\/[^/]+\/Ultra-herdr\/?$/.test(root))return cwd;
  const home=root.replace(/\/Ultra-herdr\/?$/,"");
  return !cwd||sameProjectFolder(home,cwd)?root:cwd;
}

export function launchFolder(space,cwd){
  const folder=projectFolder(space,cwd);
  return folder && folder!==cwd ? {folder} : {};
}
