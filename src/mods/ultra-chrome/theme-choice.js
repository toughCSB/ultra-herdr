import {appHome, readTextFile, writeTextFile, notify} from "herdr";
import {THEME_IDS} from "./nova.js";

export const themes = [...THEME_IDS.map(id => [id, id[0].toUpperCase()+id.slice(1)]), ["default","Default"]];

// app.theme only sets *one* appearance. layout.set would bake window-specific
// clicks into the release. Change just the root theme, using Herdr's atomic CAS.
export function withTheme(raw,key) {
  if (!themes.some(([id])=>id===key)) throw Error("알 수 없는 테마");
  const name = "ultra-"+key;
  const next = key==="default" ? {light:"paper",dark:"graphite"} : {light:name,dark:name};
  const saved = JSON.parse(raw);
  const slot = /^  "theme": (\{[^{}]*\}|"[^"\n]*"),$/gm;
  const found = [...raw.matchAll(slot)];
  if (saved.id!=="root" || found.length!==1 || JSON.stringify(JSON.parse(found[0][1]))!==JSON.stringify(saved.theme))
    throw Error("Ultra 레이아웃의 테마 위치를 확인하세요.");
  let value = JSON.stringify(next,null,2).replace(/\n/g,"\n  ");
  // A native theme-picker click can override an identical on-disk choice.
  if (value===found[0][1] && key!=="default") value=JSON.stringify(name);
  const updated = raw.replace(slot,'  "theme": '+value+',');
  const parsed = JSON.parse(updated);
  if (JSON.stringify({...parsed,theme:saved.theme})!==JSON.stringify(saved)) throw Error("레이아웃이 변경되었습니다.");
  // Only manage the main pane's own veil. Other user settings survive the round trip.
  const anchor = /^( +)"lone": true$/gm;
  const base=updated.replace(/^( +)"veil": 0\.28,\n(?=\1"lone": true$)/gm,"");
  return key==="ray" ? base.replace(anchor,'$1"veil": 0.28,\n$1"lone": true') : base;
}

export async function chooseTheme(key) {
  const path = appHome()+"/layouts/ultra-herdr.json";
  try {
    const raw = await readTextFile(path);
    await writeTextFile(path,withTheme(raw,key),raw);
  } catch (e) {
    notify({title:"테마 전환 실패",body:String(e.message??e),level:"warning"});
  }
}
