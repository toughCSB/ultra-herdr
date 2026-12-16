// Only the selected theme can opt into Nova. Never infer it from a user's custom color.
import * as herdr from "herdr";
import * as kit from "gpui-kit";
import {h_flex} from "gpui-base";

export const THEME_IDS = Object.freeze(["blue", "pink", "brown", "nova", "ray"]);
export function currentTheme(root = herdr.layout?.()) {
  const choice = root?.theme ?? herdr.settings?.()?.theme;
  if (typeof choice === "string") return choice;
  if (!choice) return undefined;
  if (choice.dark === choice.light) return choice.dark;
  return choice[herdr.settings?.()?.dark ? "dark" : "light"];
}
// An explicit layout/settings choice is the only source of Ultra theme identity.
export function themeId(root) {
  const name = currentTheme(root);
  const id = typeof name === "string" && name.startsWith("ultra-") ? name.slice(6) : null;
  return THEME_IDS.includes(id) ? id : null;
}

// The three Power Tools views can also be used by other layouts.
export function novaWorkspace(root) {
  return root?.children?.some(c => c.id === "sidebar" &&
    c.children?.some(b => b.id === "brand" && b.content?.mod === "ultra-chrome")) && novaEnabled(root);
}
export function glyph(name, color, size=15) {
  return kit.svg("mods/ultra-chrome/"+name+".svg").size(size).flex_none().text_color(color);
}
export function emblem(t, name, size=28) {
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(8)
    .bg(t.solid+"1a").child(glyph(name,t.solid,Math.round(size*.56)));
}
export function chip(text, ink, base, size=11) {
  return h_flex().flex_none().h(19).px(6).rounded(6).items_center().justify_center()
    .text_size(size).font_medium().text_color(ink).bg(base).child(text);
}
export function meter(t,pct,color,height=5) {
  const width = Math.max(0,Math.min(pct,100));
  return kit.div().relative().h(height).w_full().rounded(height/2).bg(t.border)
    .when(width>0, el=>el.child(kit.div().absolute().left(0).top(0).h_full().w(width+"%").rounded(height/2).bg(color)));
}
export function dialogHeading(t,icon,title) {
  return h_flex().gap(9).flex_none().items_center().child(emblem(t,icon))
    .child(kit.div().text_color(t.foreground).text_size(16).font_semibold().child(title));
}
export function dialogBody(el,t) {
  return el.p(16).gap(10).rounded(11).bg(t.popover).border_1().border_color(t.border);
}
export function actionStyle(el,t,active=false) {
  return el.rounded(8).font_medium().bg(active?t.solid:t.raised)
    .text_color(active?t.solid_foreground:t.foreground)
    .hover(s=>s.bg(active?t.ansi6:t.hover).text_color(active?t.solid_foreground:t.foreground));
}
export function titleStrip(t,icon,title,count) {
  return h_flex().flex_1().min_w(0).gap(7).items_center()
    .child(glyph(icon,t.solid,14)).child(kit.div().font_semibold().text_size(13).text_color(t.foreground).child(title))
    .child(chip(String(count),t.muted,t.raised,10));
}
// Both opt-in layouts use compact cards. Ray customizations never affect Nova.
export const rayEnabled = root => currentTheme(root) === "ultra-ray";
export const novaEnabled = root => ["ultra-nova","ultra-ray"].includes(currentTheme(root));

// Ray's navigation palette stays local to the sidebar. The terminal and the
// editor use the original theme, including their text selection colors.
const RAY_SIDEBAR = Object.freeze({
  chrome:"#142338", surface:"#203551", raised:"#2b4262", hover:"#314c70",
  border:"#425e80", foreground:"#f6faff", muted:"#d0e1f7", dim:"#adc5e3",
  selected:"#09589d", edge:"#78e6ff", accent:"#80dfff",
  blocked:"#ff4242", working:"#ffe000", done:"#00f16a", alertText:"#ffadb0",
});
export const sidebarColors = (t,root) => rayEnabled(root) ? {...t,...RAY_SIDEBAR} : t;

// Keep Herdr's saved project assignments. Pair light initials with dark ink.
const marks = {ansi6:"#7addd2",ansi3:"#ffbc86",ansi4:"#92bbff",ansi5:"#bcacff",ansi2:"#92dcaa",ansi1:"#ff9dbb"};
export function projectColor(colors, space) {
  const key = colors?.[space];
  return /^#[0-9a-f]{6}$/i.test(key) ? key : marks[key] ?? marks.ansi6;
}
export function initial(name, color, size=18, custom=false) {
  const rgb = [1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
  const [r,g,b] = rgb.map(x=>x/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return h_flex().size(size).rounded(5).flex_none().bg(color).items_center().justify_center()
    .font_bold().text_size(size*(custom&&[...name].length>1 ? .4 : .59)).text_color(0.2126*r+0.7152*g+0.0722*b>0.18?"#090f19":"#ffffff")
    .child(custom ? name : [...(name??"")][0]?.toUpperCase() ?? "?");
}
// Static Lucide assets, shared by the picker and the cards (ui-license.json).
export const projectIcons=[
  ["briefcase-business","업무"],["network","조직도"],["chart-pie","분석"],["lightbulb","아이디어"],["presentation","발표"],["chart-no-axes-combined","성장"],["users-round","팀"],["target","목표"],
  ["layout-dashboard","대시보드"],["calendar-check","일정"],["clipboard-list","클립보드"],["list-checks","체크리스트"],["globe","웹"],["shield-check","안전"],["messages-square","대화"],["mail","메일"],
  ["file-chart-column","보고서"],["factory","생산"],["house","홈"],["monitor-cog","PC 관리"],["terminal","터미널"],["code-xml","개발"],["database","데이터"],["server","서버"],
  ["bot","에이전트"],["panels-top-left","작업 공간"],["mic","음성"],["audio-lines","오디오"],["rocket","출시"],["app-window","앱"],["workflow","자동화"],["book-open","학습"],
  ["folder-kanban","프로젝트"],["zap","번개"],["sparkles","반짝임"],["wrench","도구"],["paperclip","첨부"],["clover","클로버"],["building","회사"],["coffee","커피"],
];
// Read former presets without rewriting user data. Explicit text remains text.
const presets=new Map([["⚡","zap"],["✦","sparkles"],["🛠","wrench"],["🎙","mic"],["🦺","shield-check"],["📎","paperclip"],
  ["🤖","bot"],["🚀","rocket"],["🍀","clover"],["💬","messages-square"],["🏢","building"],["☕","coffee"]]);
export function legacyProjectIcon(item){
  if(item?.symbol!=null||item?.photo||!item?.logo)return "";
  return presets.get(String(item.logo).replace(/\ufe0f/g,""))??"";
}
const typeRules=[
  [/safety|안전|security|보안/,"shield-check"],[/clipboard|클립보드/,"clipboard-list"],
  [/\bstt\b|_stt|음성|녹음/,"mic"],[/vps|서버|server/i,"server"],[/bot|dori|봇|agentdeck/,"bot"],
  [/kakao|카카오|채널|chat|메신저/,"messages-square"],[/herdr|허더|workspace/,"panels-top-left"],
  [/memory|메모리|데이터/,"database"],[/dashboard|monitor|moniter|hud|statusbar|현황/,"layout-dashboard"],
  [/consult|사업|컨설팅/,"briefcase-business"],[/mac|윈도우|local|장치/,"monitor-cog"],
  [/class|test-bank|교재|학습|교육/,"book-open"],[/home|가족|family/,"house"],
  [/deploy|release|배포/,"rocket"],[/auto|연동|자동화/,"workflow"],[/agent|에이전트/,"network"],
  [/web|사이트/,"globe"],[/app|앱/,"app-window"],[/code|개발/,"code-xml"]
];
export function projectSymbol(space,identity){
  if(identity?.symbol==="initial" || identity?.photo)return null;
  if(identity?.logo)return legacyProjectIcon(identity)||null;
  if(projectIcons.some(([key])=>key===identity?.symbol)) return identity.symbol;
  const name=(space?.name??"").toLowerCase();
  return typeRules.find(([pattern])=>pattern.test(name))?.[1]??"folder-kanban";
}
export function projectBadge(space,identity,fill,size=35){
  if(identity?.photo)return kit.image(identity.photo).size(size).rounded(8).flex_none();
  const symbol=projectSymbol(space,identity);
  if(!symbol)return initial(identity?.logo||space.name,fill,size,!!identity?.logo);
  return h_flex().size(size).rounded(Math.round(size*.25)).flex_none().items_center().justify_center()
    .bg(fill).child(glyph("ui-"+symbol,"#101721",Math.round(size*.72)));
}

export function selectedEdge(el, color) {
  return el.relative().child(kit.div().absolute().left(0).top(5).bottom(5).w(3).rounded(2).bg(color));
}
// The tack sits on the avatar, never in the text column. Keep its keyline
// separate from custom project colors and the active row's outline.
export function pinnedIcon(icon,size,pinned,button=null) {
  if(!pinned)return icon;
  const badge=size>=22?15:13;
  const mark=(button??h_flex()).absolute().top(size>=22?-3:-5).right(size>=22?-3:-5)
    .size(badge).items_center().justify_center().rounded_full()
    .border_1().border_color("#0c192c").bg("#83eaff")
    .child(glyph("marker-pin","#07172d",badge-4));
  return h_flex().relative().size(size).flex_none().items_center().justify_center()
    .child(icon).child(mark);
}
export const MAP_KEY="ultra.ray.splits.v2";
export function splitIndex(panes,views){
  const tabs=new Map();
  for(const p of panes){
    if(!p.tab)continue;
    if(!tabs.has(p.tab))tabs.set(p.tab,[]);
    tabs.get(p.tab).push(p);
  }
  const result=new Map();
  for(const [tab,items] of tabs){
    if(items.length<2)continue;
    const cells=views?.[tab];
    // A resized, closed or reconnected pane can arrive before the Core layout.
    const ids=new Set(items.map(p=>p.terminal||p.pane));
    const match=Array.isArray(cells)&&cells.length===items.length&&ids.size===items.length&&
      cells.every(c=>Array.isArray(c)&&ids.delete(c[0])&&
      c.length===5 && c.slice(1).every(n=>Number.isFinite(n)&&n>=0&&n<=1));
    const active=items.find(p=>p.focused);
    result.set(tab,{tab,items,cells:match?cells:null,focused:active?.terminal||active?.pane});
  }
  return result;
}
export function splitGraphic(t,group,selected,w=42,h=25){
  const {cells,items}=group;
  if(!cells)return h_flex().h(h).gap(3).flex_none().items_center().text_size(11)
    .child(glyph("ui-columns-2",t.solid,16)).child(String(items.length));
  const box=kit.div().relative().w(w).h(h).flex_none().rounded(4).bg(t.solid_foreground);
  for(const [id,x,y,dx,dy] of cells){
    const left=Math.round(x*(w-2)),top=Math.round(y*(h-2));
    box.child(kit.div().absolute().left(2+left).top(2+top)
      .w(Math.max(1,Math.round((x+dx)*(w-2))-left-2))
      .h(Math.max(1,Math.round((y+dy)*(h-2))-top-2))
      .rounded(2).bg(id===selected?t.solid:t.accent));
  }
  return box;
}
export function splitShortcut(t,group,selected,key,w,h){
  return splitGraphic(t,group,selected,w,h).id("map-"+key).cursor_pointer()
    .accessibility_label("분할 미니맵 열기").tooltip("분할 미니맵 · "+group.items.length+"개 페인 · 클릭해서 이동")
    .on_mouse_down("left",(_,cx)=>cx.stop_propagation())
    .on_mouse_up("left",(_,cx)=>cx.stop_propagation())
    .on_click((_,cx)=>{
      cx.stop_propagation();
      herdr.openOverlay({mod:"ultra-tools",kind:"dialog",width:700,height:548,props:{tool:"splits",tabId:group.tab}});
    });
}

const states = {working:"작업 중",blocked:"확인 필요",done:"완료",idle:"대기",unknown:"상태 미확인"};
export const stateName = status => states[status] ?? states.unknown;
export const CARD_ICON = 20;
export const RAY_STATUS_SIZE = 14;
// Separate selection (blue) from urgency. The status glyph remains on the selected row.
export function rayActivity(status) {
  return status==="blocked"?{bg:"#4d1d2c",hover:"#602334",edge:"#ff4242",label:"#ffb7c3"}:
    status==="working"?{bg:"#3b3017",hover:"#51401a",edge:"#ae8426",label:"#ffe078"}:null;
}
export function activityCard(el,t,status,selected) {
  if(t.ultraTheme==="ray"){
    const tone=rayActivity(status);
    if(!tone)return el;
    return el.border_1().border_color(selected?t.edge:tone.edge)
      .bg(selected?t.selected:tone.bg).hover(s=>s.bg(selected?t.selected:tone.hover));
  }
  if(status!=="blocked")return el;
  return el.border_1().border_color(selected?"#ffd3de":t.blocked)
    .bg(selected?"#672642":"#471e34")
    .hover(s=>s.bg(selected?"#712d4c":"#57233c"));
}
export function attentionLabel(t) {
  return kit.div().flex_none().font_semibold().text_size(11).text_color(t?.alertText??"#ffb5c6").child(states.blocked);
}
export function indicator(t, status, size=13) {
  const color = t[status] ?? t.dim;
  if(t.ultraTheme==="ray"){
    const ink="#061322";
    const mark=h_flex().size(RAY_STATUS_SIZE).flex_none().items_center().justify_center().rounded_full();
    if(status==="working")return mark.bg(color).child(glyph("spinner",ink,12).spin(900));
    if(status==="done")return mark.bg(color).child(glyph("check",ink,12));
    if(status==="blocked")return mark.bg(color).text_color(ink).font_bold().text_size(11).child("!");
    return status==="idle"?mark:mark.child(kit.div().size(6).border_1().rounded_full().border_color(color));
  }
  const box = h_flex().size(size).flex_none().items_center().justify_center().text_color(color);
  if (status === "idle") return box;
  if (status === "working") return box.child(kit.svg("mods/workspace-chrome/spinner.svg").size(size).text_color(color).spin(900));
  if (status === "done" && size>=15) return box.rounded_full().bg(color)
    .child(glyph("check",t.solid_foreground,Math.round(size*0.84)));
  if (status === "done") return box.child(kit.svg("mods/workspace-chrome/check.svg").size(size));
  if (status === "blocked") return box.rounded_full().bg(color).text_color(t.solid_foreground)
    .font_bold().text_size(Math.max(10, Math.round(size*0.74))).child("!");
  return box.child(kit.div().size(6).border_1().rounded_full().border_color(color));
}
export function programIcon(t, program, fallback, size=16) {
  if (!program?.icon) return initial(fallback, t.accent, size);
  return program.tint ? kit.svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : kit.image(program.icon).w(size).h(size).flex_none();
}

// State colors belong to the explicitly selected Ultra theme.
const STATES = {
  brown: {
    idle: ["●", "#00ff66"], working: ["▶", "#ffff00", "#665014"],
    blocked: ["▲", "#ff3030", "#1e1009"], done: ["✔\uFE0E", "#00ff66", "#126042"],
    unknown: ["◆", "#b8cce0"], separator: "#9a6b4a",
  },
  blue: {
    idle: ["●", "#00ff66"], working: ["▶", "#ffff00", "#665014"],
    blocked: ["▲", "#ff3030", "#08134f"], done: ["✔\uFE0E", "#00ff66", "#126042"],
    unknown: ["◆", "#b8cce0"], separator: "#6f97b8",
  },
  pink: {
    idle: ["●", "#168a45"], working: ["▶", "#d65a00", "#fff3c2"],
    blocked: ["▲", "#ff3030", "#69002f"], done: ["✔\uFE0E", "#168a45", "#d4f5de"],
    unknown: ["◆", "#705d67"], separator: "#ef87be",
  },
};
export const STATE_ICONS = { idle: "●", working: "▶", blocked: "▲", done: "✔\uFE0E", unknown: "◆" };
const PROVIDERS = {
  claude: ["Claude", "#ff9a64", "#d97757"], codex: ["Codex", "#ffffff", "#16161c"],
  opencode: ["OpenCode", "#ffffff", "#16161c"], omp: ["OMP", "#9db5ff"],
  cline: ["Cline", "#b9cdda", "#586876"], mastracode: ["Mastra", "#ffffff"],
  kimi: ["Kimi", "#75b6ff", "#1783ff"], kilo: ["Kilo", "#e4ce79", "#9a9808"],
  maki: ["Maki", "#ffffff"], pi: ["Pi", "#6cdaff"], omo: ["OmO", "#6cdaff"],
  hermes: ["Hermes", "#e7bd94"], cursor: ["Cursor", "#ffffff"],
  copilot: ["Copilot", "#b9c4ff"], deepseek: ["DeepSeek", "#99b4ff", "#4d6bfe"],
  gemini: ["Gemini", "#7fb4ff", "#4285f4"], gpt: ["GPT", "#ffffff"],
  qwen: ["Qwen", "#b5a6ff", "#615ced"], grok: ["Grok", "#e1b4ff"],
  agy: ["Antigravity", "#ffffff"], kiro: ["Kiro", "#c09aff", "#9046ff"],
  amp: ["Amp", "#ffffff"], devin: ["Devin", "#ffffff"],
  qodercli: ["Qoder", "#ffffff"], glm: ["GLM", "#96d6ff"],
};

const blockedText={brown:"#fff1e3",pink:"#fff0f3",blue:"#ffffff"};
export function sidebarTheme(t,root) {
  const id=themeId(root);
  if(id==="ray")t={...t,...RAY_SIDEBAR};
  const palette=STATES[id]??{native:true,separator:t.border,
    ...Object.fromEntries(Object.entries(STATE_ICONS).map(([key,icon])=>[key,[icon,t[key]??t.dim]]))};
  return {...t,ultraTheme:id,blockedText:blockedText[id]??t.foreground,palette};
}
export function providerAppearance(key,fallback,t) {
  const [name,dark,light]=PROVIDERS[key]??[fallback,t.foreground];
  const color=t.palette?.native||!t.palette?t.foreground:t.ultraTheme==="pink"?(light??"#16161c"):dark;
  return {name,color};
}
