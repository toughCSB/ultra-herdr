import * as herdr from "herdr";
import {projectFolder,PROJECT_PINS,pinId,canonicalProjectFolder,sameProjectFolder} from "./project-identity.js";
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
const PROJECT_H = 35;
const WORKTREE_H = 30;
const AT_ONCE = 6;
const MACHINE_COLORS={
  MAC:["#ddd4ff","#403663"], SV:["#89fff0","#0c454b"], HOME:["#ffdb9a","#57391d"]
};
// The scroll placeholders and the visible card must include the same bottom gap.
const rowHeight = ({tree,agents,git,nova}) => nova ? (tree ? 36 : (agents||git?49:39))+NOVA_GAP : tree ? (agents?42:28) : (agents||git ? 46 : 30);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const repoName = (common) => {
  const norm = common.replace(/\\/g, "/");
  if (norm.endsWith("/.git")) return base(norm.slice(0, -5));
  const own = base(norm);
  return own === ".bare" ? base(norm.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}
function spaceBranch(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.branch)?.branch || s.branch || null;
}
function worktreeBranch(g, w) {
  const raw = String(g?.branch || w?.branch || "").trim();
  if (!raw || raw === "HEAD" || raw === "(detached)" || raw === "detached") return "";
  return raw.toLowerCase() === String(w?.name ?? "").trim().toLowerCase() ? "" : raw;
}
function canonicalRepoKey(machine, repo) {
  if (!repo) return null;
  try {
    const [on, raw] = JSON.parse(repo);
    return JSON.stringify([machine ?? on ?? null, canonicalProjectFolder(raw) ?? raw]);
  } catch {
    return JSON.stringify([machine ?? null, repo]);
  }
}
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

  // Bounded parallel git checks, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const batch = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, batch.length) }, async () => {
          while (next < batch.length) await this.check(batch[next++], cx);
        }));
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo, and whether it is a linked worktree.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      const top = r.stdout.replace(/\r?\n$/, ""), repo = common.stdout.replace(/\r?\n$/, "");
      const [branchRes, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(n => Number(n) || 0) : [0, 0];
      const branch = branchRes.code === 0 ? branchRes.stdout.trim().replace(/^refs\/heads\//, "") : null;
      const linked = !sameProjectFolder(repo, `${top.replace(/[\\/]+$/, "")}/.git`);
      this.git[key] = { name, branch, ahead, behind, repo: JSON.stringify([on, repo]), linked };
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
    const current=rows.find(row=>row.w.id===w.id);
    const repo=canonicalRepoKey(current?.w.machine, current?.g?.repo);
    const related=[w.id];
    if(repo && !current.g?.linked) {
      for(const r of rows) if(r.w.id!==w.id && r.g?.linked && canonicalRepoKey(r.w.machine, r.g.repo)===repo) related.push(r.w.id);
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

  resolvedGit(sp, ps) {
    const entries = sp.map((w, i) => {
      const cwd = place(w, ps);
      const key = JSON.stringify([w.machine ?? null, cwd]);
      const branch = spaceBranch(w, ps);
      const known = key in this.git;
      const g = known ? this.git[key] : undefined;
      return { w, i, cwd, key, branch, known, g: g ? { ...g, branch: g.branch ?? branch } : null };
    });
    // Before remote git calls complete, attach `<project>/.herdr/worktrees/<branch>`
    // spaces to their open parent checkout on the same machine without flashing.
    for (const entry of entries) {
      if (entry.g || (entry.known && entry.g === null) || !entry.cwd) continue;
      const wt = /^(.+?)[\\/]\.herdr[\\/]worktrees[\\/]([^\\/]+)(?:[\\/].*)?$/.exec(entry.cwd);
      if (!wt) continue;
      const [, parentRoot, wtDir] = wt;
      const parent = entries.find(p =>
        p !== entry &&
        (p.w.machine ?? null) === (entry.w.machine ?? null) &&
        p.w.name !== "~" &&
        !(p.known && p.g === null) &&
        !p.g?.linked &&
        p.cwd &&
        sameProjectFolder(p.cwd, parentRoot)
      );
      if (!parent) continue;
      const repo = parent.g?.repo ?? JSON.stringify([entry.w.machine ?? null, `${parentRoot.replace(/[\\/]+$/, "")}/.git`]);
      if (!parent.g) {
        parent.g = { name: parent.w.name || base(parentRoot), branch: parent.branch, ahead: 0, behind: 0, repo, linked: false };
      }
      entry.g = { name: parent.g.name, branch: entry.branch || wtDir, ahead: 0, behind: 0, repo, linked: true };
    }
    // Also handle the case where the linked worktree finished git check before its main checkout.
    for (const entry of entries) {
      if (!entry.g?.linked) continue;
      let rawRepo = null;
      try { [, rawRepo] = JSON.parse(entry.g.repo); } catch {}
      if (!rawRepo || !/[\\/]\.git$/i.test(rawRepo)) continue;
      const mainRoot = rawRepo.replace(/[\\/]\.git$/i, "");
      const parent = entries.find(p =>
        p !== entry &&
        !p.g &&
        !(p.known && p.g === null) &&
        (p.w.machine ?? null) === (entry.w.machine ?? null) &&
        p.w.name !== "~" &&
        p.cwd &&
        sameProjectFolder(p.cwd, mainRoot)
      );
      if (parent) {
        parent.g = { name: entry.g.name, branch: parent.branch, ahead: 0, behind: 0, repo: entry.g.repo, linked: false };
      }
    }
    return entries;
  }

  // Project clusters ordered across devices by urgency (blocked > working > unread done)
  // and most recent work timestamp, keeping linked sub-worktrees indented right under their parent project.
  ordered() {
    const sp = this.modelSpaces??spaces(), ps = this.modelPanes??panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = this.resolvedGit(sp, ps)
      .map(({ w, i, g }) => ({ w, i, g }))
      .filter((r) => this.shown.has(r.w.id) && !this.archivedIds?.has(r.w.id));
    const repoOf = r => canonicalRepoKey(r.w.machine, r.g?.repo);
    const mains = new Set(list.filter(r => r.g && !r.g.linked).map(repoOf).filter(Boolean));
    const nested = r => Boolean(r.g?.linked && mains.has(repoOf(r)));
    const pinned = r => this.pinned?.has(pinId(r.w)) === true;
    const time = r => this.workTime?.space(r.w.id) ?? 0;
    const rank = r => RANK[this.activity(r.w)] ?? 0;
    const statusBucket = r => r >= RANK.done ? r : 1;
    const compare = (a, b) =>
      statusBucket(b.rank) - statusBucket(a.rank) ||
      b.time - a.time ||
      Number(b.pinned) - Number(a.pinned) ||
      b.rank - a.rank ||
      a.order - b.order;
    const placed = new Set();
    const clusters = [];
    for (const r of list) {
      if (nested(r)) continue;
      const key = !r.g?.linked ? repoOf(r) : null;
      let kids = [];
      if (key && !placed.has(key)) {
        placed.add(key);
        kids = list
          .filter(k => nested(k) && repoOf(k) === key)
          .map(k => ({ row: k, pinned: pinned(k), time: time(k), rank: rank(k), order: k.i }))
          .sort(compare);
      }
      const members = [
        {
          row: { ...r, tree: null, worktreeCount: kids.length },
          pinned: pinned(r),
          time: time(r),
          rank: rank(r),
          order: r.i,
        },
        ...kids.map((k, n) => ({
          ...k,
          row: { ...k.row, tree: n === kids.length - 1 ? "└─" : "├─", worktreeCount: 0 },
        })),
      ];
      clusters.push({
        rows: members.map(m => m.row),
        pinned: members.some(m => m.pinned),
        time: Math.max(...members.map(m => m.time)),
        rank: Math.max(...members.map(m => m.rank)),
        order: r.i,
      });
    }
    clusters.sort(compare);
    return clusters.flatMap(c => c.rows);
  }

  // Unified chronological project list across all connected devices, with a
  // compact 1-row device filter/new-project strip when multiple machines exist.
  grouped(t, collapsed) {
    const rows = this.ordered();
    this.lastRows=rows;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...(this.machines ?? []).map(m => m.name)])].sort();
    this.hasRemoteMachines = remote.length > 0;
    // Preserve the full scroll range and project order. Build expensive provider rows
    // only for the viewport plus a margin, even while a theme change repaints the app.
    const viewport = this.viewport = this.scroll && (this.ray||rows.length>12) && !collapsed ? this.viewportForRows() : null;
    // Before GPUI measures the first frame, avoid building every off-screen
    // session. The scroll observer requests the measured viewport next.
    const span=viewport?.height||(this.ray&&viewport?480:0);
    const margin=this.ray?CHILD_H*2:92;
    const headHeight=this.ray&&!collapsed?26:this.nova && !collapsed ? 26 : 24;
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
      const h=this.ray?(r.tree?WORKTREE_H:PROJECT_H):rowHeight({nova:this.nova,tree:r.tree,agents:this.agentsBySpace.get(r.w.id)?.length,git:r.g});
      renderPart(h,()=>this.row(r,t));
      if(this.ray&&!this.closedSessions.has(r.w.id)){
        const items=this.sessions.get(r.w.id)??[];
        items.forEach((item,idx)=>renderPart(CHILD_H,()=>sessionRow(t,item,
          idx===items.length-1&&(Boolean(r.tree)||!r.worktreeCount),this.masked,r.tree)));
      }
      if(spacer)parts.push(div().h(spacer).flex_none());
      return parts;
    };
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
    const machineNames=[null,...remote];
    const visibleRows=rows.filter(r=>!this.folded.has(r.w.machine??null));
    publishOrder(visibleRows.map(r=>r.w.id));
    const machineControls=machineNames.map(m=>{
      const mine=rows.filter(r=>(r.w.machine??null)===m);
      const connected=this.connected(m);
      const active=machineStatus(m);
      const top=active.reduce((best,a)=>(RANK[a.status]??0)>(RANK[best]??0)?a.status:best,null);
      const folded=this.folded.has(m);
      const label=machineName(m);
      const [ink,base]=MACHINE_COLORS[label.toUpperCase()]??[t.accent,t.raised];
      return h_flex().id(`machine-${m ?? "local"}`).flex_1().min_w(0).h(collapsed?22:headHeight).px(collapsed?2:6).gap(4).items_center().justify_center()
        .rounded(6).bg(folded?t.surface:base).border_1().border_color(folded?t.border:ink+"66")
        .text_size(11).text_color(folded?t.dim:ink)
        .when(folded,el=>el.opacity(0.6))
        .cursor_pointer().hover(s=>s.bg(t.hover))
        .tooltip(`${label} (${mine.length}) · 클릭해 표시 전환`)
        .on_click((_e,cx)=>{
          folded?this.folded.delete(m):this.folded.add(m);
          localStorage.setItem("machines.folded",JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(collapsed,el=>el.child(svg(`mods/workspace-chrome/${m?"server":"monitor"}.svg`).size(12).flex_none()))
        .when(!collapsed,el=>el
          .child(div().size(6).rounded(3).flex_none().bg(connected?t.ansi2:t.dim))
          .child(div().truncate().font_bold().child(`${label} ${mine.length}`))
          .when(top&&top!=="idle",e=>e.child(indicator(t,top,12)))
          .when(connected,e=>e.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(3).rounded(4)
            .hover(s=>s.bg(t.hover).text_color(t.foreground))
            .tooltip(`${label}에 새 프로젝트`)
            .on_click((_e,cx)=>{cx.stop_propagation();run("space.new",{machine:m??""});})
            .child(this.nova?novaIcon("plus",t.foreground,12):"+"))));
    });
    const strip = collapsed
      ? v_flex().id("machine-strip").gap(2).my(2).flex_none().children(machineControls)
      : h_flex().id("machine-strip").h(headHeight+4).my(2).gap(4).flex_none().items_center().children(machineControls);
    y += collapsed ? machineNames.length * 24 + 4 : headHeight + 8;
    const emptyRows = machineNames.flatMap(m => {
      if (this.folded.has(m)) return [];
      const mine = rows.filter(r => (r.w.machine ?? null) === m);
      if (mine.length) return [];
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child(`${machineName(m)} · 새 프로젝트`));
      y += 28;
      return [loading(m) ? loadingRow(m) : empty];
    });
    return [strip, ...emptyRows, ...visibleRows.flatMap(draw)];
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
    if(this.masked){w={...w,name:(tree?"워크트리 ":"프로젝트 ")+(i+1)};g=null;}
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
    const height = this.ray?(tree?WORKTREE_H:PROJECT_H):rowHeight({tree,agents:list.length,git:g,nova:this.nova});
    const gap = this.ray ? 2 : this.nova ? NOVA_GAP : 0;
    const wtBranch = tree ? worktreeBranch(g, w) : "";
    const subSurface = this.ray ? "#192c46" : t.chrome;
    const card=v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(this.ray?(tree?5:4):8)
      .h(height-gap)
      .when(this.nova,el=>el.mb(gap).border_1()
        .border_color(on?(t.edge??fill):tree?t.border+"88":t.surface)
        .bg(tree?subSurface:t.surface))
      .flex_none()
      .justify_center()
      .rounded(tree?7:8)
      .when(on && !alert, (el) => el.bg(t.selected))
      .when(urgent, el=>activityCard(el,t,status,on))
      .when(this.nova && on, el => selectedEdge(el, t.edge??fill))
      .when(this.nova, el => el.tooltip(machineName(w.machine)+" · "+(tree?"하위 워크트리 · ":"")+w.name+((g?.branch||w.branch)?" · "+(g?.branch||w.branch):"")+" · "+(marks.length?marks.map(stateName).join(" · "):stateName(status))+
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
    const wrapTree = (inner) => {
      if (!tree) return inner;
      const mid = Math.floor((height - gap) / 2);
      const armColor = on ? (t.edge ?? fill) : urgent ? (t[status] ?? t.border) : t.border;
      const guide = div().relative().w(22).h(height).flex_none()
        .child(div().absolute().left(12).top(0).h(tree === "└─" ? mid + 1 : height).w(1).bg(t.border))
        .child(div().absolute().left(12).top(mid).w(9).h(on || urgent ? 2 : 1).bg(armColor));
      return h_flex().h(height).flex_none().items_start().child(guide).child(inner.flex_1().min_w(0));
    };
    if(this.nova){
      const tab=w.tabs?.find(x=>x.active&&this.splits?.has(x.id))??w.tabs?.find(x=>this.splits?.has(x.id));
      const split=tab&&this.splits.get(tab.id);
      if (tree) {
        const wtBadge = h_flex().size(18).rounded(5).flex_none().items_center().justify_center()
          .bg(on ? fill + "38" : fill + "22").border_1().border_color(on ? (t.edge ?? fill) : fill + "66")
          .child(novaIcon("git-branch", on ? (t.edge ?? fill) : fill, 11));
        const subBody = h_flex().gap(5).items_center()
          .child(projectIcon(wtBadge, 18, pinned, favorite))
          .child(div().flex_1().min_w(0).font_semibold().truncate().text_size(12.5)
            .text_color(on || urgent ? t.foreground : t.muted).child(w.name))
          .when(Boolean(wtBranch), e => e.child(div().max_w(104).truncate().text_size(11)
            .text_color(on || urgent ? t.accent : t.dim).child(wtBranch)))
          .when((g?.ahead ?? 0) > 0, e => e.child(div().flex_none().text_size(10.5).text_color(t.ansi2).child(`\u2191${g.ahead}`)))
          .when((g?.behind ?? 0) > 0, e => e.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`\u2193${g.behind}`)))
          .when(!!split, e => e.child(splitShortcut(t, split, split.focused, "project-" + w.id, 30, 19)))
          .when(this.ray ? !opened && children.length > 0 : list.length > 0,
            e => e.child(chip(String(this.ray ? children.length : list.length), on ? fill : t.muted, t.solid_foreground, 10).h(16).px(5)));
        for (const mark of marks) subBody.child(indicator(t, mark, this.ray ? CARD_ICON : 17));
        if (this.ray && children.length && this.connected(w.machine)) {
          subBody.child(disclosure(t, w.id, opened, cx => {
            if (opened) this.closedSessions.add(w.id); else this.closedSessions.delete(w.id);
            saveFolded(this.closedSessions); cx.notify();
          }));
        }
        return wrapTree(card.child(subBody));
      }
      const info=this.ray?null:h_flex().items_center().gap(5).text_size(11).text_color(t.muted)
        .when(alert,el=>el.child(attentionLabel()))
        .children(providers.slice(0,2).map(({name,program})=>h_flex().min_w(0).gap(4).items_center()
          .when(!!program?.icon,el=>el.child(providerIcon(program,t.muted)))
          .child(div().truncate().child(name))))
        .when(providers.length>2,e=>e.child("+"+(providers.length-2)))
        .when(!!g,e=>e.child(this.gitTail(g,tree,w.name,t)));
      const devLabel=machineName(w.machine);
      const [devInk,devBase]=MACHINE_COLORS[devLabel.toUpperCase()]??[t.muted,t.raised];
      const body=h_flex().gap(this.ray?4:split||marks.length>1?5:9).items_center()
        .when(Boolean(g?.linked),e=>e.child(novaIcon("git-branch",t.dim,12)))
        .child(projectIcon(this.ray ? projectBadge(w,identity,fill,26) : initial(w.name,fill,28),this.ray?26:28,pinned,favorite))
        .child(this.ray?div().flex_1().min_w(0).font_semibold().truncate().text_size(13.5).text_color(t.foreground).child(w.name):
          v_flex().flex_1().min_w(0).gap(2)
            .child(div().font_semibold().truncate().text_size(13).text_color(t.foreground).child(w.name))
            .when(list.length>0||!!g,e=>e.child(info)))
        .when(!!this.hasRemoteMachines,e=>e.child(chip(devLabel,devInk,devBase,9.5).h(16).px(5)))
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
    return wrapTree(card.child(
        v_flex().gap(2)
          .child(h_flex().gap(5).items_center()
            .child(projectIcon(tree?svg("mods/workspace-chrome/branch.svg").size(12).text_color(secondary):initial(w.name,fill,17),17,pinned,favorite))
            .when(!tree, el => el.child(div().flex_none().text_size(10).font_bold().text_color(secondary).child(`[${machineName(w.machine)}]`)))
            .child(div().flex_1().min_w(0).truncate().text_color(foreground).child(w.name))
            .when(Boolean(wtBranch) && list.length === 0, el => el.child(div().max_w(104).truncate().text_size(10.5).text_color(secondary).child(wtBranch)))
            .when(list.length > 0, el => el.child(div().flex_none().text_size(10).text_color(secondary).child(`${list.length} session${list.length === 1 ? "" : "s"}`)))
            .child(div().flex_none().font_bold().text_color(stateColor).child(stateIcon))
            .when(status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(stateColor).spin(900)))
          )
          .when(list.length > 0, el => el.child(h_flex().pl(22).gap(7).items_center().text_size(10.5)
            .children(providers.slice(0, 2).map(({ key, name, color, program }) => h_flex().id(`provider-${w.id}-${key}`).gap(3).items_center().flex_none().text_color(onDarkState ? foreground : color)
              .when(onDarkState, el => el.child(div().size(9).rounded(5).flex_none().bg("#fff0f3").p(1)
                .child(div().size(7).rounded(4).bg(color))))
              .when(Boolean(program?.icon), el => el.child(providerIcon(program, onDarkState ? foreground : color))).child(name)))
            .when(providers.length > 2, el => el.child(div().flex_none().text_color(secondary).child(`+${providers.length - 2}`)))
            .child(g ? this.gitTail(g, tree, w.name, { ...t, dim: secondary }) : div().flex_1())
          ))
          .when(!tree && list.length === 0 && Boolean(g), el => el.child(h_flex().pl(22).child(this.gitTail(g, tree, w.name, { ...t, dim: secondary }))))
          .child(div().h(1).w_full().bg(p.separator)),
      ));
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
    this.workTime=recentWork(work.openSpaces,this.modelAgents,all,this.modelPanes);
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
