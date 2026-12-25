import { DEVICE } from "./release.js";
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// Done is reserved for a new, unread work turn.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout } from "herdr";
import * as herdr from "herdr";
import { readFooter } from "./hud.js";
import {nextAlerts,deliver} from "./alerts.js";
import { Maps } from "./splits.js";
import { MAP_KEY, splitIndex, splitShortcut, rayEnabled, novaEnabled, titleStrip, chip, meter, indicator, selectedEdge, projectColor, programIcon, pinnedIcon, stateName, sidebarTheme, providerAppearance, STATE_ICONS, CARD_ICON, activityCard, rayActivity, attentionLabel } from "./nova.js";
import { RANK, machineLabel, providerKey, recentWork, workPriority } from './work-roster.js';
import { AttentionService } from './attention.js';
import { AgentPinService } from './pins.js';

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = (root=layout()) => (find(root, "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // Keep the first agent, otherwise the focused terminal or first terminal.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) {
      leads.set(p.tab, p);
    }
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}
// Child rows are existing terminal panes; status-less shells aren't agents.
// A child's done is reported by its owner, and doesn't create a second alert.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
// Priority + recent-work chronological ordering is the default; an existing choice still wins.
const sortOf = (id = shared("agents.sort")) => SORTS.find((s) => s.id === id) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Working", 2: "Done", 1: "Idle", 0: "Unknown" };
const SECTION_STATUS = { 4: "blocked", 3: "working", 2: "done", 0: "unknown" };
const ROW = 28, SMALL_ROW = 26, NOVA_GAP = 3, NOVA_ROW = 49 + NOVA_GAP;

// Keep full metadata in the tooltip, even when the card is narrow.
function agentInfo(report) {
  const text = [report?.model, report?.effort].filter(v => typeof v === "string" && v.trim());
  const pct = report?.context_percent;
  if (Number.isFinite(pct) && pct >= 0 && pct <= 100) text.push("컨텍스트 "+Math.round(pct)+"%");
  return text.join(" · ");
}

const stateColor = (t, status) => t.palette?.[status]?.[1] ?? t[status] ?? t.dim;
const stateBackground = (t, status) => t.palette?.[status]?.[2] ?? null;
const stateText = (t, status, selected) => status === "blocked" && !selected ? t.blockedText : t.foreground;
const machineOf = address => machineLabel(address?.includes("/") ? address.split("/")[0] : null, DEVICE);
const provider = (a,t) => providerAppearance(providerKey(a), a.program?.name ?? a.app ?? "Agent", t);

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.attention=new AttentionService();
    this.attention.start(cx);
    this.maps=new Maps();
    this.maps.watch(cx);
    this.scroll = ScrollHandle.new();
    if(!herdr.checking?.() && herdr.terminalRows) cx.timer.every(3500,cx=>{
      if(!this.hudTarget || !window()?.visible || shared("names.hidden"))return;
      const hud=readFooter(herdr.terminalRows,this.hudTarget);
      if(JSON.stringify(hud)===JSON.stringify(this.hud))return;
      this.hud=hud;
      cx.notify();
    });
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    this.pinService = new AgentPinService();
    if (!herdr.checking?.()) cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); });
  }

  // Virtual lists disallow per-row pin, fold and hover handlers. Keep the
  // native scrollbar and reserve the exact height of rows outside its viewport.
  // A thumb drag, a wheel event and a resize all change the same handle.
  rowWindow(cx, count) {
    // A Nova card is twice the height of a classic row. Bound the initial
    // layout too, before a scrollbar notification has had a chance to run.
    this.longList = count > (this.nova ? 10 : 32);
    if (!this.longList) {
      this.viewport = null;
      return (_height, build) => build();
    }
    if (!this.measuring) {
      this.measuring = true;
      const measure = cx => {
        if (!this.longList) { this.measuring = false; return; }
        const visible = window()?.visible !== false;
        if (visible) {
          const top = this.scroll.offset().y, height = this.scroll.viewport_size().height;
          if (height > 0 && (height !== this.viewport?.height || Math.abs(top - this.viewport.top) >= ROW)) {
            this.viewport = { top, height };
            cx.notify();
          }
        }
        cx.timer.after(visible ? 90 : 500, measure);
      };
      cx.timer.after(16, measure);
    }
    const top=this.scroll.offset().y, height=this.scroll.viewport_size().height || ROW*(this.nova?12:16);
    this.viewport={top,height};
    const margin=this.nova ? NOVA_ROW+SMALL_ROW : ROW*4;
    let y = 0;
    return (h, build) => {
      y += h;
      return y < top - margin || y - h > top + height + margin
        ? div().h(h).flex_none() : build();
    };
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  setPins(pins) {
    this.pins = pins;
    localStorage.setItem("pins", JSON.stringify(pins));
  }

  // Syncs agent pins with Core labels and drops pins of agents that ended.
  prunePins(cx, all) {
    const kept = this.pinService ? this.pinService.sync(cx, all, this.pins) : this.pins;
    if (JSON.stringify(kept) !== JSON.stringify(this.pins)) this.setPins(kept);
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  showSubTerminal(addr) {
    if (!terminals().some(item => item.address === addr && item.state === "live")) return;
    const existing = panes().find(item => item.terminal === addr && item.pane);
    if (existing) run("pane.focus", { pane: existing.pane });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const urgent=(this.nova && st==="blocked") || (t.ultraTheme==="ray" && st==="working");
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(this.nova ? 25 : 39)
      .pr(8)
      .rounded(8)
      .h(SMALL_ROW)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(!on && Boolean(stateBackground(t, st)), (el) => el.bg(stateBackground(t, st)))
      .when(on && !urgent, (el) => el.bg(t.selected))
      .when(urgent,el=>activityCard(el,t,st,on))
      .when(this.nova && on, el=>selectedEdge(el,t.edge??t.accent))
      .when(!urgent,el=>el.hover(s=>s.bg(on ? t.selected : t.hover)))
      .on_click(() => this.showSubTerminal(k.address))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(this.nova ? t.dim : t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(stateText(t, st, on)).child(this.masked ? k.program?.name||"터미널" : k.name || k.template || k.program?.name || k.address))
      .when(Boolean(st), el => el.child(this.status(t, { status: st }, compact)));
  }

  // Native status glyphs from Ultra-herdr; the spinner runs only for real Working.
  status(t, a, compact = false) {
    const status = STATE_ICONS[a.status] ? a.status : "unknown";
    if (this.nova) return indicator(t,status,18);
    const color = stateColor(t, status);
    return h_flex().flex_none().gap(4).items_center()
      .child(div().text_size(13).font_bold().text_color(color).child(STATE_ICONS[status]))
      .when(!compact, (el) => el.child(div().text_size(10.5).text_color(color).child(status)))
      .when(status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(color).spin(900)));
  }

  render(cx) {
    const root=layout();
    const t = sidebarTheme(theme(),root);
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed=narrow(root);
    const sort = sortOf();
    const archive=shared('ultra.archive.v1');
    // Each call across the app bridge copies the whole list. Keep indexes
    // local to this render so changes on either machine show up immediately.
    const projects = spaces();
    const all = terminals();
    const ps = panes(), leads = leadPanes(ps);
    const focus = focused();
    const roster = this.attention.read(cx,{spaces:projects,agents:agents(),terminals:all,panes:ps,focus,archive});
    let list = roster.visible;
    const choice=shared("ultra.alerts.v1");
    if(choice?.enabled && !herdr.checking?.()){
      this.alerts=nextAlerts(this.alerts,choice,list,all);
      const pending=this.alerts.pending;
      if(pending.length)cx.spawn(async()=>{
        try{
          if(shared("ultra.alerts.v1")?.generation!==choice.generation)return;
          await deliver(choice.topic,pending,DEVICE,fetch);
          setShared("ultra.alerts.result",{at:Date.now(),ok:true});
        }catch{setShared("ultra.alerts.result",{at:Date.now(),ok:false});}
      });
    }else this.alerts=null;
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const nova = this.nova = novaEnabled(root);
    const ray=rayEnabled(root);
    const masked=this.masked=!!shared("names.hidden");
    if(masked){
      const aliases=new Map(projects.map((s,i)=>[s.id,"프로젝트 "+(i+1)]));
      list=list.map(a=>({...a,space_name:aliases.get(a.space)||"프로젝트",pane_name:"",tab_name:"",title:""}));
    }
    const identities=ray&&!masked?shared("ultra.ray.identity.v1"):null;
    const created=ray?new Map(all.map(x=>[x.address,x.created_ms])):null;
    // The badge counts exactly the tabs available in the split picker.
    const visibleProjects=ray?roster.openSpaces:[];
    const visibleTabs=new Set(visibleProjects.flatMap(s=>(s.tabs??[]).map(tab=>tab.id)));
    const visiblePanes=ray?ps.filter(p=>visibleTabs.has(p.tab)):[];
    this.maps?.update(visiblePanes,visibleProjects,cx);
    const splitTabs=ray?splitIndex(visiblePanes,shared(MAP_KEY)):null;
    const shown = nova ? focus?.terminal : focus?.agent;
    const colors = nova ? shared("space.colors") : null;
    const reports = nova ? new Map(all.map(term => [term.address,term.report])) : null;
    const rowHeight = nova ? NOVA_ROW : ROW;
    const target=nova && !collapsed && list.some(a=>a.address===shown &&
      (a.app==="codex" || a.program?.key==="codex")) ? shown : null;
    if(target!==this.hudTarget){
      this.hudTarget=target;
      this.hud=null;
    }
    if(target && this.hud){
      const report=reports.get(target);
      reports.set(target,{...this.hud,...report});
    }
    const now = Date.now();
    this.track(list, now);
    const byPriority = sort.id === "priority";
    const branches = new Map(), urgency = new Map();
    for (const a of list) {
      const branch = roster.branch(a.address);
      branches.set(a.address, branch);
      urgency.set(a.address, branch.reduce((rank, s) => Math.max(rank, RANK[kidStatus(s.t, this.listed)] ?? 0), this.rank(a)));
    }
    const rankOf = (a) => urgency.get(a.address);
    const time = recentWork(projects, list, all, ps);
    const newest = (a,b) => time.agent(b.address)-time.agent(a.address);
    this.prunePins(cx, all);
    const pinOrder=new Map(this.pins.map((p,i)=>[p,i]));
    const pinIndex=a=>pinOrder.get(a.address)??pinOrder.size;
    const priority=a=>workPriority(rankOf(a));
    const pinSection=a=>byPriority&&rankOf(a)<=RANK.idle&&pinOrder.has(a.address);
    if (byPriority) {
      // Needs you (blocked) > Working > Unread Done > Pinned idle > Idle,
      // each ordered strictly by most recent work across all devices.
      const bucket = a => {
        const r = rankOf(a) ?? RANK.unknown;
        if (r >= RANK.done) return r + 1;
        if (pinSection(a)) return 2;
        return r;
      };
      list=[...list].sort((a,b)=>
        bucket(b)-bucket(a)||newest(a,b)||pinIndex(a)-pinIndex(b)||time.deviceOrder(a.space,b.space)
      );
    } else {
      const projectsById=new Map();
      for(const a of list){
        if(!projectsById.has(a.space))projectsById.set(a.space,[]);
        projectsById.get(a.space).push(a);
      }
      const groupRank=spaceId=>Math.max(...(projectsById.get(spaceId)??[]).map(rankOf));
      const groupBucket=spaceId=>{
        const r=groupRank(spaceId);
        return r>=RANK.done?r:1;
      };
      const compare=(a,b)=>priority(b)-priority(a)||rankOf(b)-rankOf(a)||newest(a,b)||pinIndex(a)-pinIndex(b);
      list=[...projectsById.values()]
        .map(members=>members.sort(compare))
        .sort(([a],[b])=>groupBucket(b.space)-groupBucket(a.space)||time.space(b.space)-time.space(a.space)||
          groupRank(b.space)-groupRank(a.space)||pinIndex(a)-pinIndex(b)||time.deviceOrder(a.space,b.space))
        .flat();
    }
    setAgentOrder(list.map((a) => a.address));

    const draw = this.rowWindow(cx, list.length + [...branches.values()].reduce((n, subs) => n + subs.length, 0));
    const withKids = (a, i) => {
      const subs = collapsed ? [] : branches.get(a.address);
      const r = draw(collapsed ? SMALL_ROW : rowHeight, () => row(a, i, subs));
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => draw(SMALL_ROW, () => this.subRow(t, s, shown, byPriority)))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    const tabs = new Map(projects.flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(), detail = new Map();
    for (const a of list) {
      const tab = tabs.get(a.tab);
      const text = masked ? "세션 "+(a.tab_index??a.address.split("/").pop())
        : tab ? title(tab, leads.get(a.tab)) : a.title || a.program?.name || "";
      labels.set(a.address, text);
      detail.set(a.address, /^\d+$/.test(text) ? null : text);
    }
    const label = (a) => labels.get(a.address);
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    // Publish the same roster the user sees, including the archive filter and
    // this window's unread completions. AgentDeck reads Herdr's local shared state.
    if (!herdr.checking?.()) {
      const byAddress = new Map(all.map(t => [t.address, t]));
      const rows = list.flatMap(a => {
        const t = byAddress.get(a.address);
        if (t?.state !== "live") return [];
        const raw = typeof t.status === "string" ? t.status : t.status?.state ?? t.report?.state ?? null;
        const name = [a.space_name, detail.get(a.address)].filter(Boolean).join(" · ") || label(a);
        return [{ address: a.address, created: t.created_ms, turn: Number(t.turn) || 0, raw, status: a.status, name: name.slice(0, 600) }];
      });
      const signature = JSON.stringify(rows);
      if (signature !== this.deckSidebarSignature || now - this.deckSidebarAt >= 25000) {
        setShared("ultra.agentdeck.sidebar.v1", { at: now, rows });
        this.deckSidebarSignature = signature;
        this.deckSidebarAt = now;
      }
    }

    const row = (a, i, subs = []) => {
      const on = a.address === shown;
      const isPinned = this.pins.includes(a.address);
      const alert=nova && a.status==="blocked";
      const urgent=alert||ray&&a.status==="working";
      const custom=identities?.[a.space];
      const mark=custom?.agents?.[a.address+"@"+created?.get(a.address)];
      const tint = nova ? mark||custom?.color||projectColor(colors,a.space) : null;
      const summary = nova ? [machineOf(a.address), a.space_name, detail.get(a.address), provider(a,t).name,
        agentInfo(reports.get(a.address)), stateName(a.status)].filter(Boolean).join(" · ") : "";
      if (nova && collapsed) {
        return h_flex().id("ag-"+a.address).h(SMALL_ROW).flex_none().items_center().justify_center().gap(2)
          .when(urgent,el=>activityCard(el,t,a.status,on))
          .when(!urgent,el=>el.when(on,e=>e.bg(t.selected)).hover(e=>e.bg(on?t.selected:t.hover)))
          .when(on,el=>selectedEdge(el,t.edge??tint))
          .cursor_pointer().tooltip(summary).on_click(()=>run("pane.focus",{pane:a.pane}))
          .child(pinnedIcon(programIcon(t,a.program,a.app),16,isPinned)).child(indicator(t,a.status,15));
      }
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(SMALL_ROW)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .when(!a.focused && Boolean(stateBackground(t, a.status)), (el) => el.bg(stateBackground(t, a.status)))
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((el) => el.bg(a.focused ? t.selected : t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(20).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const agentProvider = provider(a, t);
      const pic = icon(a.program, 16, agentProvider.color) ?? (nova ? programIcon(t,a.program,a.app) : null);
      const more = detail.get(a.address);
      const machine = machineOf(a.address);
      const when = time.agent(a.address) || this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const pinkBlocked = t.ultraTheme === "pink" && a.status === "blocked" && !a.focused;
      const togglePin=(_e,cx)=>{
        cx.stop_propagation();
        const next = this.pinService
          ? this.pinService.toggle(cx, a.address, all, this.pins)
          : (isPinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
        this.setPins(next);
        // The row moves away from under the pointer, and no hover-out comes.
        this.hovered = null;
        cx.notify();
      };
      const hint=isPinned?"에이전트 고정 해제":"에이전트 고정";
      const attached=Boolean(pic) && isPinned;
      const badge=attached?h_flex().id("unpin-"+a.address).cursor_pointer()
        .tooltip(hint).accessibility_label(hint).on_click(togglePin):null;
      const pin = !attached && this.hovered === a.address && div()
        .id(`pin-${a.address}`)
        .flex_none().p(2).rounded(4).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(hint).accessibility_label(hint)
        .on_click(togglePin)
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const heading = full && more && more !== name ? more : name;
      const report = reports?.get(a.address), pct = report?.context_percent;
      const measured = Number.isFinite(pct) && pct>=0 && pct<=100;
      const model = [report?.model,report?.effort].filter(x=>typeof x==="string" && x.trim()).join(" · ");
      const info = model || [full && heading !== name ? name : "",agentProvider.name].filter(Boolean).join(" · ");
      const base = h_flex()
        .id(`ag-${a.address}`)
        .on_mouse_down("right",(_e,cx)=>{cx.stop_propagation();
          openOverlay({mod:"ultra-tools",kind:"popup",width:322,height:492,props:{tool:"menu",tab:"pane",target:{pane:a.pane,terminal:a.address}}});})
        .px(8)
        .h(nova ? rowHeight-NOVA_GAP : rowHeight)
        .when(nova,el=>el.mb(NOVA_GAP).bg(t.surface).border_1().border_color(on?(t.edge??tint):t.surface))
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(6)
        .when(!a.focused && Boolean(stateBackground(t, a.status)), (el) => el.bg(stateBackground(t, a.status)))
        .when(nova ? on && !urgent : a.focused, el => el.bg(t.selected))
        .when(urgent,el=>activityCard(el,t,a.status,on))
        .when(nova && on, el => selectedEdge(el,t.edge??tint))
        .when(nova, el => el.tooltip(summary))
        .cursor_pointer()
        .when(!urgent,el=>el.hover(s=>s.bg((nova ? on : a.focused) ? t.selected : t.hover)))
        .on_hover((on, cx) => {
          if (on === (this.hovered === a.address)) return;
          this.hovered = on ? a.address : null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pinnedIcon(pic,16,attached,badge))));
      const split=splitTabs?.get(a.tab);
      const map=split?splitShortcut(t,split,a.address,"agent-"+a.address,41,26):null;
      if (nova) return base
        .when(!!mark,e=>e.child(div().w(3).h(21).rounded(2).bg(mark)))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().font_semibold().text_color(t.foreground).child(heading || agentProvider.name))
          .child(h_flex().items_center().gap(6)
            .when(alert,e=>e.child(attentionLabel(t)))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(info))
            .when(measured,e=>e.child(div().text_size(10).font_semibold().text_color(pct>=85?t.working:t.solid).child(Math.round(pct)+"%"))))
          .when(measured,e=>e.child(meter(t,pct,pct>=85?t.working:t.solid,3))))
        .when(!!map,el=>el.child(map))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .child(v_flex().flex_none().items_center().gap(2)
          .child(chip(machine,tint,t.solid_foreground,10))
          .when(Boolean(pin),el=>el.child(pin))
          .when(!pin && Boolean(when),el=>el.child(div().text_size(10.5).text_color(t.dim).child(duration(now-when)))))
        .when(a.status!=="idle",e=>e.child(indicator(t,a.status,CARD_ICON)));
      return base.child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(idle ? t.muted : stateText(t, a.status, a.focused)).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(stateText(t, a.status, a.focused)).child(`\u00b7 ${more}`))))
        .when(pinkBlocked, (el) => el.child(div().size(8).flex_none().rounded(4).bg(agentProvider.color).border(1).border_color("#fff0f3")))
        .child(div().flex_none().text_size(10).font_bold().text_color(pinkBlocked ? "#fff0f3" : agentProvider.color).child(agentProvider.name))
        .when(byPriority || isPinned, el => el.child(div().text_size(10).text_color(stateText(t, a.status, a.focused)).child(`[${machine}]`)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(Boolean(pin), el => el.child(pin))
        .when(!pin && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(pinkBlocked ? "#fff0f3" : t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = [];
    for (const a of list) {
      const r = rankOf(a) ?? RANK.unknown;
      const id = pinSection(a)?"pinned":byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else if(id==="pinned")groups.push({id,label:"Pinned",status:null,members:[a]});
      else groups.push({ id, label: byPriority ? SECTION[r] : `[${machineOf(a.address)}] · ${a.space_name || ""}`, status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = SECTION_STATUS[Math.max(...g.members.map(rankOf))];
      const tint=ray&&rayActivity(g.status??top);
      const ink=tint?.label??(g.status==="blocked"&&t.alertText?t.alertText:t[g.status]??t.dim);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(ray?0:5)
        .h(SMALL_ROW)
        .flex_none()
        .gap(6)
        .border_b(1)
        .border_color(t.border)
        .when(!!tint,el=>el.rounded(5).bg(tint.bg).border_color(tint.edge))
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .when(!!tint,el=>el.child(div().w(3).h(12).rounded(2).bg(t[top])))
        .child(div().truncate().text_color(ink).when(!!tint,el=>el.font_semibold())
          .child(nova && byPriority ? ({"Needs you":"확인 필요",Working:"작업 중",Done:"완료",Idle:"대기",Unknown:"기타",Pinned:"고정"})[g.label]??g.label : g.label))
        .child(div().text_color(tint?ink:t.dim).child(String(g.members.length)))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.map((g) => v_flex().id(`group-${g.id}`).w_full().flex_none()
        .child(draw(SMALL_ROW, () => header(g)))
        .children(this.folded.has(g.id) ? [] : g.members.flatMap(withKids)));

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(nova ? 36 : 41)
            .pt(nova ? 9 : 14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(nova ? titleStrip(t,"layers","에이전트",list.length) : div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .when(ray && splitTabs?.size>0,e=>e.child(h_flex().id("split-index").h(22).px(7).mr(7).gap(4).items_center().rounded(6)
              .text_color(t.solid).bg(t.raised).text_size(11).font_semibold().cursor_pointer().hover(s=>s.bg(t.hover))
              .on_click(()=>openOverlay({mod:"ultra-tools",kind:"dialog",width:700,height:548,props:{tool:"splits"}}))
              .child(svg("mods/ultra-chrome/ui-columns-2.svg").size(14)).child("분할 "+splitTabs.size)))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "ultra-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .when(nova && this.longList,el=>el.on_scroll_wheel((_,cx)=>cx.notify())).children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
