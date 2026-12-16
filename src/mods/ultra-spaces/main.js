import * as herdr from "herdr";
import {projectFolder,PROJECT_PINS,pinId} from "./project-identity.js";
import { DEVICE } from "./release.js";
// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, agents, terminals, focused, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from "herdr";
import { MAP_KEY, splitIndex, splitShortcut, projectBadge, rayEnabled, novaEnabled, indicator, initial, chip, titleStrip, glyph as novaIcon, projectColor, selectedEdge, stateName, sidebarTheme, providerAppearance, STATE_ICONS, CARD_ICON, activityCard, attentionLabel } from './nova.js';
import {CHILD_H,readFolded,saveFolded,sessionsBySpace,sessionRow,disclosure} from "./session-tree.js";
import {favorites,projectPins} from "./project-favorites.js";
import {SIDEBAR_KEY} from "./sidebar-state.js";
import {favoriteSection,projectIcon,favoriteManager} from "./favorites.js";
import { workView, RANK, machineLabel, providerKey, recentWork, workPriority } from './work-roster.js';
import { ATTENTION_KEY } from './attention-state.js';


function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = root => (find(root, "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return projectFolder(s,ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd) || s.folder;
}
const NOVA_GAP = 3;
const PROJECT_H=35;
const MACHINE_COLORS={
  MAC:["#ddd4ff","#403663"], SV:["#89fff0","#0c454b"], HOME:["#ffdb9a","#57391d"]
};
// The scroll placeholders and the visible card must include the same bottom gap.
const rowHeight = ({tree,agents,git,nova}) => nova ? (agents||git?49:39)+NOVA_GAP : agents||git ? 46 : (tree?28:30);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

const machineName = m => machineLabel(m, DEVICE);
function providerEntries(list, t) {
  const keys = new Set();
  return list.filter((a) => {
    const key = providerKey(a);
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  }).map((a) => {
    const key = providerKey(a);
    return {key, ...providerAppearance(key, a.program?.name || key, t), program:a.program};
  });
}
function providerIcon(program, color) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(12).flex_none().text_color(color)
    : image(program.icon).w(12).h(12).flex_none();
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return STATE_ICONS[status ?? "unknown"] ?? "◆";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    if (herdr.props?.()?.favorites) return;
    this.scroll = ScrollHandle.new();
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.machines = [];
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    if (herdr.checking?.()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => {
      const visible = window()?.visible !== false;
      // Scrollbar drags and resize events can happen without a wheel event.
      if (this.viewport && visible) {
        const next = this.viewportForRows();
        if (next.top !== this.viewport.top || next.height !== this.viewport.height) cx.notify();
      }
      const now = Date.now();
      if (now - (this.lastCheckNew ?? 0) >= (visible ? 1000 : 3000)) {
        this.lastCheckNew = now;
        this.checkNew(cx);
      }
    });
  }

  viewportForRows() {
    // Herdr ScrollPosition is the positive distance from the start, even on macOS.
    return {top:this.scroll.offset().y,height:this.scroll.viewport_size().height};
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          const next = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
          if (JSON.stringify(next) !== JSON.stringify(this.machines)) {
            this.machines = next;
            cx.notify();
          }
        }
      } catch {}
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  menu(w) {
    const rows=this.lastRows??this.ordered();
    const index=rows.findIndex(row=>row.w.id===w.id);
    const related=[w.id];
    if(index>=0 && !rows[index].tree) {
      for(let i=index+1;i<rows.length && rows[i].tree;i++) related.push(rows[i].w.id);
    }
    openOverlay({mod:"ultra-tools",kind:"popup",width:306,height:500,
      props:{tool:"menu",tab:"space",target:{id:w.id},relatedSpaceIds:related}});
  }

  connected(m) {
    if(!m) return true;
    const found=(this.machineLayouts??machines()).find(item=>item.name===m);
    if(found) return found.layout==='ready';
    return this.machines.some(item=>item.name===m && item.state==='connected');
  }

  activity(w) {
    if(!this.connected(w.machine)) return null;
    return this.activityBySpace?.get(w.id)??null;
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = this.modelSpaces??spaces(), ps = this.modelPanes??panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null })).filter((r) => this.shown.has(r.w.id) && !this.archivedIds?.has(r.w.id));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const pinned = r => this.pinned?.has(pinId(r.w)) === true;
    const time = r => this.workTime?.space(r.w.id) ?? 0;
    const rank = r => RANK[this.activity(r.w)] ?? 0;
    const compare = (a,b)=>workPriority(b.rank)-workPriority(a.rank)||
      Number(b.pinned)-Number(a.pinned)||b.time-a.time||b.rank-a.rank;
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter(k=>k.g?.linked&&k.g.repo===r.g.repo)
        .map(k=>({row:k,pinned:pinned(k),time:time(k),rank:rank(k)})).sort(compare);
      kids.forEach(({row},n)=>out.push({...row,tree:n===kids.length-1?"└─":"├─"}));
    }
    // Sort whole project/worktree clusters. Keep their original order on ties;
    // never change the core's persisted space order.
    const clusters=[];
    for(const row of out) {
      if(!row.tree || !clusters.length) clusters.push([row]);
      else clusters.at(-1).push(row);
    }
    const ordered=clusters.map(rows=>({
      rows, pinned:rows.some(pinned),
      time:Math.max(...rows.map(time)),
      rank:Math.max(...rows.map(rank)),
    }));
    ordered.sort(compare);
    return ordered.flatMap(c=>c.rows);
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    this.lastRows=rows;
    // Preserve the full scroll range and project order. Build expensive provider rows
    // only for the viewport plus a margin, even while a theme change repaints the app.
    const viewport = this.viewport = this.scroll && (this.ray||rows.length>12) && !collapsed ? this.viewportForRows() : null;
    // Before GPUI measures the first frame, avoid building every off-screen
    // session. The scroll observer requests the measured viewport next.
    const span=viewport?.height||(this.ray&&viewport?480:0);
    const margin=this.ray?CHILD_H*2:92;
    const headHeight=this.ray&&!collapsed?33:this.nova && !collapsed ? 30 : 26;
    let y=0;
    const draw = r => {
      if(collapsed) return this.compact(r,t);
      const parts=[];
      let spacer=0;
      const renderPart=(h,create)=>{
        y+=h;
        if(span>0 && this.pressed!==r.i && (y<viewport.top-margin || y-h>viewport.top+span+margin)){
          spacer+=h;return;
        }
        if(spacer){parts.push(div().h(spacer).flex_none());spacer=0;}
        parts.push(create());
      };
      const h=this.ray?PROJECT_H:rowHeight({nova:this.nova,tree:r.tree,agents:this.agentsBySpace.get(r.w.id)?.length,git:r.g});
      renderPart(h,()=>this.row(r,t));
      if(this.ray&&!this.closedSessions.has(r.w.id)){
        const items=this.sessions.get(r.w.id)??[];
        items.forEach((item,i)=>renderPart(CHILD_H,()=>sessionRow(t,item,i===items.length-1,this.masked)));
      }
      if(spacer)parts.push(div().h(spacer).flex_none());
      return parts;
    };
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name)])].sort();
    const loading = m => {
      const layout=this.machineLayouts?.find(k=>k.name===m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || this.modelSpaces.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => div().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    const publishOrder=ids=>{this.visibleOrder=ids;};
    if (!remote.length) {
      publishOrder(rows.map(row=>row.w.id));
      return loading(null) && !rows.length ? [loadingRow(null)] : rows.flatMap(draw);
    }
    const machineStatus=m=>this.agentsByMachine.get(m)??[];
    // Keep the device bands still as activity changes beneath them.
    const machineNames=[null,...remote];
    publishOrder(machineNames.flatMap(m=>this.folded.has(m)?[]:rows.filter(r=>(r.w.machine??null)===m).map(r=>r.w.id)));
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const machine = this.machines.find(k => k.name === m);
      const connected = this.connected(m);
      const active=machineStatus(m);
      const top=collapsed?active.reduce((best,a)=>(RANK[a.status]??0)>(RANK[best]??0)?a.status:best,null):null;
      const counts={blocked:0,working:0,done:0};
      for(const a of active) if(a.status in counts) counts[a.status]++;
      const folded = this.folded.has(m);
      const band=this.ray&&!collapsed;
      const [ink,base]=MACHINE_COLORS[machineName(m).toUpperCase()]??[t.accent,t.raised];
      const head = h_flex().id(`machine-${m ?? "local"}`).h(band?headHeight-7:headHeight).flex_none().px(collapsed ? 2 : 8).gap(7).items_center().text_size(this.nova?12:11).text_color(band?ink:t.dim)
        .when(band,el=>el.mt(4).mb(3).rounded(6).bg(base).border_l(3).border_color(ink))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
        .when(!collapsed, el => el.child(div().flex_1().truncate().font_bold().child(this.nova ? machineName(m)+"   "+mine.length : machineName(m)))
          .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child(this.nova ? novaIcon("plus",t.foreground,14) : "+")))
          .when(!collapsed, el=>el.child(h_flex().gap(4).children([
            ['blocked','▲',t.blocked],['working','▶',t.working],['done','✔\uFE0E',t.done],
          ].filter(([status])=>counts[status]).map(([status,icon,color])=>
            this.ray ? h_flex().items_center().flex_none().gap(2).child(indicator(t,status))
              .child(div().text_size(11).text_color(color).child(String(counts[status]))) :
              div().flex_none().text_size(10).text_color(color).child(`${icon}${counts[status]}`)))))
          .when(top && top!=="idle", el=>el.child(indicator(t,top,13)))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
      y+=headHeight;
      if(!folded && !mine.length)y+=28;
      return [head, ...(folded ? [] : mine.length ? mine.flatMap(draw) : [loading(m) ? loadingRow(m) : empty])];
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t) {
    if(this.masked){w={...w,name:"프로젝트 "+(i+1)};g=null;}
    const on = w.active;
    if (!t.palette) t=sidebarTheme(t,layout());
    const p = t.palette;
    const status = this.activity(w) ?? "unknown";
    const [stateIcon, stateColor, stateBackground] = p[status] ?? p.unknown;
    const list = this.agentsBySpace.get(w.id)??[];
    const alert = this.nova && status==="blocked";
    const urgent=alert||this.ray&&status==="working";
    // A running sibling must not mask a new result.
    const marks = this.nova && list.length>1
      ? ["blocked","working","done"].filter(key=>list.some(a=>a.status===key))
      : this.nova && status!=="idle" ? [status] : [];
    const providers = this.ray?[]:providerEntries(list, t);
    const onDarkState = !on && Boolean(stateBackground) && (status === "blocked" || t.ultraTheme !== "pink");
    const foreground = onDarkState ? "#fff0f3" : t.foreground;
    const secondary = onDarkState ? "#f6d8e6" : t.dim;
    const colors = this.spaceColors??{};
    const color = colors[w.id] ?? "ansi6";
    const identity=this.identities?.[w.id];
    const fill = this.nova ? identity?.color || projectColor(colors,w.id) : color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const children=this.sessions?.get(w.id)??[];
    const pinned=this.pinned?.has(pinId(w));
    const favorite=this.stars?.has(pinId(w));
    const opened=this.ray&&children.length>0&&!this.closedSessions.has(w.id);
    const height = this.ray?PROJECT_H:rowHeight({tree,agents:list.length,git:g,nova:this.nova});
    const card=v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(this.ray?4:8)
      .h(this.ray?height-2:this.nova ? height-NOVA_GAP : height)
      .when(this.nova,el=>el.mb(this.ray?2:NOVA_GAP).border_1().border_color(on?(t.edge??fill):t.surface).bg(t.surface))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on && !alert, (el) => el.bg(t.selected))
      .when(urgent, el=>activityCard(el,t,status,on))
      .when(this.nova && on, el => selectedEdge(el, t.edge??fill))
      .when(this.nova, el => el.tooltip(machineName(w.machine)+" · "+w.name+(this.ray&&g?.branch?" · "+g.branch:"")+" · "+(marks.length?marks.map(stateName).join(" · "):stateName(status))+
        (pinned?" · 상단 고정됨":"")+(favorite?" · 즐겨찾기":"")+" · 우클릭으로 프로젝트 메뉴 열기"))
      .when(!on && Boolean(stateBackground), (el) => el.bg(stateBackground))
      .when(!on && !urgent, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = this.modelSpaces[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === i && from !== i) run("space.move", { id: this.modelSpaces[from].id, index: i + 1 });
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w));
    if(this.nova){
      const info=this.ray?null:h_flex().items_center().gap(5).text_size(11).text_color(t.muted)
        .when(alert,el=>el.child(attentionLabel()))
        .children(providers.slice(0,2).map(({name,program})=>h_flex().min_w(0).gap(4).items_center()
          .when(!!program?.icon,el=>el.child(providerIcon(program,t.muted)))
          .child(div().truncate().child(name))))
        .when(providers.length>2,e=>e.child("+"+(providers.length-2)))
        .when(!!g,e=>e.child(this.gitTail(g,tree,w.name,t)));
      const tab=w.tabs?.find(x=>x.active&&this.splits?.has(x.id))??w.tabs?.find(x=>this.splits?.has(x.id));
      const split=tab&&this.splits.get(tab.id);
      const body=h_flex().gap(this.ray?4:split||marks.length>1?5:9).items_center()
        .when(!!tree,e=>e.child(novaIcon("git-branch",t.dim,12)))
        .child(projectIcon(this.ray ? projectBadge(w,identity,fill,26) : initial(w.name,fill,28),this.ray?26:28,pinned,favorite))
        .child(this.ray?div().flex_1().min_w(0).font_semibold().truncate().text_size(13.5).text_color(t.foreground).child(w.name):
          v_flex().flex_1().min_w(0).gap(2)
            .child(div().font_semibold().truncate().text_size(13).text_color(t.foreground).child(w.name))
            .when(list.length>0||!!g,e=>e.child(info)))
        .when(!!split,e=>e.child(splitShortcut(t,split,split.focused,"project-"+w.id,34,21)))
        .when(this.ray?!opened&&children.length>0:list.length>0,e=>e.child(chip(String(this.ray?children.length:list.length),on?fill:t.muted,t.solid_foreground)));
      for(const mark of marks) body.child(indicator(t,mark,CARD_ICON));
      if(this.ray&&children.length&&this.connected(w.machine)){
        body.child(disclosure(t,w.id,opened,cx=>{
          if(opened)this.closedSessions.add(w.id);else this.closedSessions.delete(w.id);
          saveFolded(this.closedSessions);cx.notify();
        }));
      }
      return card.child(body);
    }
    return card.child(
        v_flex().gap(2)
          .child(h_flex().gap(5).items_center()
            .when(Boolean(tree), el => el.pl(15))
            .child(projectIcon(tree?svg("mods/workspace-chrome/branch.svg").size(12).text_color(secondary):initial(w.name,fill,17),17,pinned,favorite))
            .child(div().flex_none().text_size(10).font_bold().text_color(secondary).child(`[${machineName(w.machine)}]`))
            .child(div().flex_1().min_w(0).truncate().text_color(foreground).when(this.nova && on, el=>el.font_semibold()).child(w.name))
            .when(list.length > 0, el => el.child(div().flex_none().text_size(10).text_color(secondary).child(`${list.length} session${list.length === 1 ? "" : "s"}`)))
            .child(div().flex_none().font_bold().text_color(stateColor).child(stateIcon))
            .when(status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(stateColor).spin(900)))
          )
          .when(list.length > 0, el => el.child(h_flex().pl(tree ? 27 : 22).gap(7).items_center().text_size(10.5)
            .children(providers.slice(0, 2).map(({ key, name, color, program }) => h_flex().id(`provider-${w.id}-${key}`).gap(3).items_center().flex_none().text_color(onDarkState ? foreground : color)
              .when(onDarkState, el => el.child(div().size(9).rounded(5).flex_none().bg("#fff0f3").p(1)
                .child(div().size(7).rounded(4).bg(color))))
              .when(Boolean(program?.icon), el => el.child(providerIcon(program, onDarkState ? foreground : color))).child(name)))
            .when(providers.length > 2, el => el.child(div().flex_none().text_color(secondary).child(`+${providers.length - 2}`)))
            .child(g ? this.gitTail(g, tree, w.name, { ...t, dim: secondary }) : div().flex_1())
          ))
          .when(list.length === 0 && Boolean(g), el => el.child(h_flex().pl(22).child(this.gitTail(g, tree, w.name, { ...t, dim: secondary }))))
          .child(div().h(1).w_full().bg(p.separator)),
      );
  }

  compact({ w, i }, t) {
    if(this.masked)w={...w,name:"프로젝트 "+(i+1)};
    const key=pinId(w),pinned=this.pinned?.has(key),favorite=this.stars?.has(key);
    if (this.nova) {
      const status = this.activity(w) ?? "unknown", fill = this.identities?.[w.id]?.color||projectColor(this.spaceColors,w.id);
      const urgent=status==="blocked"||this.ray&&status==="working";
      return h_flex().id("space-"+w.id).h(32).flex_none().items_center().justify_center().rounded(6)
        .when(urgent, el=>activityCard(el,t,status,w.active))
        .when(!urgent, el=>el.when(w.active,e=>e.bg(t.selected)).hover(e=>e.bg(w.active?t.selected:t.hover)))
        .when(w.active,el=>selectedEdge(el,t.edge??fill)).cursor_pointer()
        .tooltip(machineName(w.machine)+" · "+w.name+" · "+stateName(status))
        .on_click(()=>run("space.select",{id:w.id}))
        .on_mouse_down("right",()=>this.menu(w))
        .child(projectIcon(this.ray?projectBadge(w,this.identities?.[w.id],fill,21):initial(w.name,fill,19),
          this.ray?21:19,pinned,favorite)).child(indicator(t,status,15));
    }
    if (!t.palette) t=sidebarTheme(t,layout());
    const p = t.palette;
    const [stateIcon, stateColor, stateBackground] = p[this.activity(w) ?? "unknown"] ?? p.unknown;
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active && Boolean(stateBackground), (el) => el.bg(stateBackground))
      .hover((s) => s.bg(w.active ? t.selected : t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .on_mouse_down("right",()=>this.menu(w))
      .child(projectIcon(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)),17,pinned,favorite))
      .child(div().text_color(stateColor).child(stateIcon));
  }

  render(cx) {
    const root=layout();
    const t = sidebarTheme(theme(),root);
    const props=herdr.props?.();
    if(props?.favorites)return favoriteManager(t,props.overlay,machineName);
    const collapsed=narrow(root);
    this.nova = novaEnabled(root);
    this.ray=rayEnabled(root);
    if(this.ray)this.closedSessions??=readFolded();
    this.masked=!!shared("names.hidden");
    this.identities=this.ray&&!this.masked?shared("ultra.ray.identity.v1"):null;
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp=this.modelSpaces=spaces(); // resolve archive identities before applying display aliases
    this.modelPanes=panes();
    this.splits=this.ray?splitIndex(this.modelPanes,shared(MAP_KEY)):null;
    const archive=shared('ultra.archive.v1');
    const all=terminals(),current=focused();
    const work=workView({spaces:sp,agents:agents(),terminals:all,panes:this.modelPanes,
      focus:current,archive,attention:shared(ATTENTION_KEY)});
    this.modelAgents=work.visible;
    const sidebar=shared(SIDEBAR_KEY);
    this.pinned=projectPins(sp,archive,sidebar,shared(PROJECT_PINS));
    const saved=favorites(sp,archive,sidebar);
    this.stars=new Set(saved.items);
    this.workTime=recentWork(work.openSpaces,this.modelAgents,all);
    this.machineLayouts=machines();
    this.archivedIds=work.archived;
    this.sessions=this.ray&&!collapsed?sessionsBySpace(work.openSpaces.filter(s=>this.connected(s.machine)),
      this.modelPanes,all,this.modelAgents,current,this.masked,this.workTime):null;
    const hasOpen=this.sessions&&[...this.sessions.keys()].some(id=>!this.closedSessions.has(id));
    this.agentsBySpace=new Map();
    this.agentsByMachine=new Map();
    this.activityBySpace=new Map();
    const spaceById=new Map(sp.map(s=>[s.id,s]));
    for(const agent of this.modelAgents){
      const space=spaceById.get(agent.space);
      if(!space||this.archivedIds.has(space.id)||!this.connected(space.machine))continue;
      if(!this.agentsBySpace.has(space.id))this.agentsBySpace.set(space.id,[]);
      this.agentsBySpace.get(space.id).push(agent);
      const machine=space.machine??null;
      if(!this.agentsByMachine.has(machine))this.agentsByMachine.set(machine,[]);
      this.agentsByMachine.get(machine).push(agent);
      if((RANK[agent.status]??0)>(RANK[this.activityBySpace.get(space.id)]??0))this.activityBySpace.set(space.id,agent.status);
    }
    const ids = new Set(sp.map(p => p.id));
    const existingColors=shared('space.colors')??{};
    const kept = Object.fromEntries(Object.entries(existingColors).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(existingColors).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    this.spaceColors=kept;
    const favoriteProjects=work.openSpaces.map((s,i)=>this.masked?{...s,name:"프로젝트 "+(i+1)}:s);
    const view=v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(this.ray?25:31).pl(this.ray?10:16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(!collapsed, el => el.child(this.nova ? titleStrip(t,"folder-plus","프로젝트",sp.filter(s=>!this.archivedIds.has(s.id)).length) : "Spaces"))
        .when(!!this.sessions?.size,e=>e.child(disclosure(t,"all",hasOpen,cx=>{
          for(const id of this.sessions.keys()){
            if(hasOpen)this.closedSessions.add(id);else this.closedSessions.delete(id);
          }
          saveFolded(this.closedSessions);cx.notify();
        })))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new", { machine: "" })).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(favoriteSection(t,saved,favoriteProjects,machineName,s=>this.activity(s),m=>this.connected(m),collapsed,w=>this.menu(w)))
      .child(v_flex().flex_1().min_h(0).px(collapsed && this.nova ? 2 : this.ray?6:8).pb(14).overflow_y_scrollbar().mode("always")
        .when(!!this.scroll, el=>el.track_scroll(this.scroll).on_scroll_wheel((_,cx)=>{
          if(this.viewport)cx.notify();
        }))
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(this.grouped(t, collapsed)));
    const order=this.visibleOrder??[];
    if(!this.orderQueued && JSON.stringify(shared('ultra.space.order')??[])!==JSON.stringify(order)){
      this.orderQueued=true;
      cx.timer.after(20,()=>{
        this.orderQueued=false;
        if(JSON.stringify(shared('ultra.space.order')??[])!==JSON.stringify(this.visibleOrder))setShared('ultra.space.order',this.visibleOrder);
      });
    }
    if(changed&&!this.colorQueued){
      this.colorQueued=true;
      cx.timer.after(20,()=>{this.colorQueued=false;setShared('space.colors',this.spaceColors);});
    }
    return view;
  }
}
