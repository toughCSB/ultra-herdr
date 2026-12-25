import * as herdr from "herdr";
import {machineLabel as formatMachine} from "./work-roster.js";
import {novaEnabled, dialogBody, glyph, chip, emblem, actionStyle, selectedEdge, sidebarColors} from "./nova.js";
import { DEVICE } from "./release.js";
// Ultra-herdr archive: a view of running projects, never a terminal lifecycle action.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { spaces, panes, exec, run, theme, props, closeOverlay, openOverlay, nextCommand, layout } from "herdr";
import {
  archiveEntries, archiveSpaces, restoreSpace, saveNote, resolveConflict,
  archiveStats, syncStatus, openArchive, ackAttention, isArchived, startArchiveService, navigateVisibleSpace, runVisibleCommand,
} from "./store.js";

const machineLabel = name => formatMachine(name, DEVICE);
const safeText = (value) => typeof value === "string" ? value : "";
const hasAttention = (entry) => (entry.attention?.blocked ?? 0) + (entry.attention?.done ?? 0) > 0;

export default class UltraArchive extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.mode = p.mode ?? "browser";
    this.git = null;
    if (this.mode === "actions") {
      const space = spaces().find(item => item.id === p.spaceId);
      const tabs = new Set((space?.tabs ?? []).map(tab => tab.id));
      const folder = panes().find(pane => tabs.has(pane.tab) && pane.cwd)?.cwd || space?.folder;
      if (folder) cx.spawn(async (cx) => {
        try {
          const top = await exec("git", ["rev-parse", "--show-toplevel"], {cwd: folder, on: space.machine});
          const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {cwd: folder, on: space.machine});
          if (top.code === 0 && common.code === 0) this.git = common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
        } catch { this.git = null; }
        cx.notify();
      });
    }
    this.machine = "all";
    this.needsYou = p.needsYou === true;
    this.selected = new Set();
    this.selectedKey = safeText(p.selectedKey);
    this.query = safeText(p.query).trim().toLowerCase();
    this.error = "";
    this.searchFocused = false;
    this.search = InputState.new({ value: safeText(p.query), placeholder: this.mode === "manage" ? "보관할 프로젝트 검색" : "프로젝트 · 기기 · 메모 검색" });
    this.search.on("change", (_event, cx) => { this.query = this.search.value().trim().toLowerCase(); this.selectedKey = ""; cx.notify(); });
    this.search.on("focus", () => { this.searchFocused = true; });
    this.search.on("blur", () => { this.searchFocused = false; });
    if (this.mode === "browser") this.search.on("submit", (_event, cx) => this.restoreSelected(cx));
    if (this.mode === "browser" || this.mode === "manage") {
      this.search.focus();
      if (!herdr.checking?.()) cx.timer.after(300, () => this.search.focus());
    }
    if (this.mode === "note") {
      const entry = archiveEntries().find((item) => item.key === p.key);
      this.note = TextareaState.new({ value: safeText(entry?.note), rows: 7 });
      this.note.on("change", (_event, cx) => cx.notify());
      this.note.focus();
      if (!herdr.checking?.()) cx.timer.after(300, () => this.note.focus());
    }
    this.handle = cx.focus_handle();
    if (this.mode === "empty") this.handle.focus();
    if (this.mode === "footer" && !herdr.checking?.()) {
      startArchiveService(cx);
      cx.spawn(async (cx) => {
        for (;;) {
          let command;
          try { command = await nextCommand(); }
          catch { return; }
          this.command(command);
          cx.notify();
        }
      });
    }
  }

  command(command) {
    command = safeText(command).split(/[.:]/).at(-1);
    if (runVisibleCommand(command)) return;
    if (command === "open") return openArchive();
    if (command === "manage") return openArchive({ mode: "manage" });
    if (command === "next-space" || command === "prev-space" || /^space-[1-9]$/.test(command))
      navigateVisibleSpace(command);
  }

  filteredArchives(entries = archiveEntries()) {
    return entries.filter((entry) => entry.archived
      && (this.machine === "all" || machineLabel(entry.machine) === this.machine)
      && (!this.needsYou || hasAttention(entry))
      && (!this.query || [entry.name, entry.machine, entry.folder, entry.note]
        .some((part) => safeText(part).toLowerCase().includes(this.query))));
  }

  chosen(entries = this.filteredArchives()) {
    if (!entries.length) { this.selectedKey = ""; return null; }
    if (!entries.some((item) => item.key === this.selectedKey)) this.selectedKey = entries[0].key;
    return entries.find((item) => item.key === this.selectedKey);
  }

  moveSelection(delta, cx) {
    const entries = this.filteredArchives();
    if (!entries.length) return;
    const index = entries.findIndex((item) => item.key === this.selectedKey);
    this.selectedKey = entries[Math.max(0, Math.min(entries.length - 1, (index < 0 ? 0 : index) + delta))].key;
    cx.notify();
  }

  restoreSelected(cx) {
    if (this.dismissed) return;
    const entry = this.chosen();
    if (!entry) return;
    if (!entry.available) { this.error = entry.unavailableReason || "실행 머신에 다시 연결된 뒤 복원할 수 있습니다."; cx?.notify(); return; }
    if (!restoreSpace(entry.key, { focus: true })) { this.error = "복원 요청을 저장하지 못했습니다."; cx?.notify(); return; }
    ackAttention(entry.key);
    this.dismissed = true;
    this.dismiss();
  }

  dismiss() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  replace(next) {
    this.dismiss();
    openArchive(next);
  }

  control(id, label, action, primary = false, disabled = false) {
    const t = theme();
    return h_flex().id(id).h(32).px(11).flex_none().items_center().justify_center()
      .rounded(7).border_1().border_color(primary && !disabled ? t.solid : t.border)
      .bg(primary && !disabled ? t.solid : t.raised)
      .text_color(disabled ? t.muted : primary ? t.solid_foreground : t.foreground)
      .text_size(12).font_medium()
      .when(this.nova && !disabled,el=>actionStyle(el,t,primary))
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.83)).on_click(action))
      .child(label);
  }

  header(title, subtitle) {
    const t = theme();
    return h_flex().h(46).flex_none().items_center().gap(12).border_b(1).border_color(t.border)
      .when(this.nova,e=>e.child(emblem(t,"archive")))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(16).font_semibold().text_color(t.foreground).child(this.nova?title.replace(/^▣ /,""):title))
        .when(Boolean(subtitle), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(subtitle))))
      .child(this.control("archive-close", "닫기", () => this.dismiss()));
  }

  searchBox() {
    const t = theme();
    return h_flex().h(38).flex_none().px(10).items_center().rounded(8).border_1().border_color(t.input).bg(this.nova?t.solid_foreground:t.background)
      .when(this.nova,e=>e.gap(8).border_color(t.border).child(glyph("search",t.dim)))
      .child(Input.new(this.search).flex_1().h_full().text_size(12.5).text_color(t.foreground));
  }

  selectedMachine(entries) {
    const options = ["all", ...new Set(entries.map((e) => machineLabel(e.machine)))];
    if (!options.includes(this.machine)) this.machine = "all";
    const t = theme();
    return h_flex().h(31).flex_none().gap(5).items_center().children(options.map((name) =>
      div().id(`archive-machine-${name}`).px(9).h(25).flex_none().flex().items_center().rounded(6)
        .bg(this.machine === name ? t.selected : t.raised).text_color(t.foreground).text_size(11.5)
        .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.machine = name; cx.notify(); })
        .child(name === "all" ? "전체 기기" : name)));
  }

  syncBanner() {
    const t = theme();
    const state = syncStatus();
    const messages = [];
    if (!state.ready) messages.push("보관 기록을 불러오는 중");
    if (state.pending > 0) messages.push(`동기화 대기 ${state.pending}`);
    if (state.errors?.length) {
      const first = state.errors[0];
      messages.push(`연결 확인 필요 ${state.errors.length}: ${machineLabel(first?.on)} ${safeText(first?.message).slice(0, 110)}`);
    }
    if (state.conflicts?.length) messages.push(`변경 충돌 ${state.conflicts.length}`);
    return messages.length ? div().id("archive-sync").flex_none().rounded(7).px(9).py(6).text_size(11.5)
      .bg(t.raised).text_color(t.foreground).child(messages.join(" · ")) : null;
  }

  conflicts() {
    const t = theme();
    const conflicts = syncStatus().conflicts ?? [];
    const describe = (field, value) => field === "archived" ? value ? "보관" : "복원" : safeText(value).replace(/\s+/g, " ").slice(0, 48) || "(빈 메모)";
    return conflicts.map((conflict) =>
      h_flex().id(`archive-conflict-${conflict.id}`).flex_none().gap(6).items_center().p(7)
        .rounded(7).border_1().border_color(t.blocked).bg(t.raised)
        .child(v_flex().flex_1().min_w(0).gap(2).text_size(11.5).text_color(t.foreground)
          .child(div().font_semibold().truncate().child(`${safeText(conflict.operation?.name) || safeText(conflict.operation?.spaceId)} · ${conflict.kind === "identity" ? "프로젝트 저장 경로가 달라 확인 필요" : "동기화 충돌"}`))
          .child(div().truncate().text_color(t.dim).child(`내 변경: ${describe(conflict.operation?.field, conflict.operation?.value)} · 서버 기록: ${describe(conflict.operation?.field, conflict.remoteValue)}`)))
        .child(this.control(`archive-conflict-remote-${conflict.id}`, "서버 변경 유지", () => resolveConflict(conflict.id, "remote")))
        .when(conflict.kind !== "identity", (el) => el.child(this.control(`archive-conflict-local-${conflict.id}`, "내 변경 다시 적용", () => resolveConflict(conflict.id, "local")))));
  }

  archiveRows(entries) {
    const t = theme();
    if (!entries.length) return [div().id("archive-none").py(24).text_color(t.dim).text_size(12).child("조건에 맞는 보관 프로젝트가 없습니다.")];
    return entries.map((entry) => {
      const blocked = entry.attention?.blocked ?? 0;
      const done = entry.attention?.done ?? 0;
      const note = safeText(entry.note);
      return v_flex().id(`archive-row-${entry.key}`).flex_none().gap(5).px(10).py(8)
        .rounded(8).border_1().border_color(t.border).bg(entry.key === this.selectedKey ? t.selected : t.surface)
        .when(this.nova,el=>el.rounded(10).px(12).py(9)
          .when(entry.key===this.selectedKey,e=>selectedEdge(e.border_color(t.solid),t.solid))
          .when(entry.key!==this.selectedKey,e=>e.hover(s=>s.bg(t.hover))))
        .cursor_pointer().on_click((_e, cx) => { this.selectedKey = entry.key; cx.notify(); })
        .child(h_flex().gap(7).items_center()
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(entry.name || "이름 없는 프로젝트"))
          .child(this.nova ? chip(machineLabel(entry.machine),t.accent,t.solid_foreground) : div().flex_none().text_size(11).text_color(t.dim).child(`[${machineLabel(entry.machine)}]`))
          .when(blocked > 0, (el) => el.child(div().flex_none().text_color(t.blocked).child(`▲${blocked}`)))
          .when(done > 0, (el) => el.child(div().flex_none().text_color(t.done).child(`✔${done}`)))
          .when(Boolean(entry.pending), (el) => el.child(div().flex_none().text_color(t.working).child("동기화 대기")))
          .when(!entry.available, (el) => el.child(div().flex_none().text_color(t.dim).child(entry.unavailableReason || "연결 확인 필요"))))
        .when(Boolean(note), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(note)))
        .child(h_flex().gap(7).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(entry.folder || "저장 경로 확인 필요"))
          .child(this.control(`archive-note-${entry.key}`, "메모", () => this.replace({ mode: "note", key: entry.key })))
          .child(this.control(`archive-restore-${entry.key}`, entry.available ? "다시 꺼내기" : "연결 후 복원", (_e, cx) => {
            if (!restoreSpace(entry.key, { focus: entry.available })) { this.error = "복원 요청을 저장하지 못했습니다."; cx.notify(); return; }
            ackAttention(entry.key);
            this.dismiss();
          }, true, !entry.available)));
    });
  }

  browser() {
    const t = theme();
    const entries = archiveEntries().filter((entry) => entry.archived);
    const filtered = this.filteredArchives(entries);
    const chosen = this.chosen(filtered);
    const stats = archiveStats(entries);
    return v_flex().id("archive-browser").track_focus(this.handle).on_key_down((event, cx) => {
        const key = safeText(event.key).toLowerCase();
        if (key === "escape") this.dismiss();
        else if (key === "down") this.moveSelection(1, cx);
        else if (key === "up") this.moveSelection(-1, cx);
        else if (key === "pagedown") this.moveSelection(5, cx);
        else if (key === "pageup") this.moveSelection(-5, cx);
        else if (key === "enter" && !this.searchFocused) this.restoreSelected(cx);
        else return;
        cx.stop_propagation();
      }).size_full().min_h(0).p(14).gap(10).bg(t.popover).text_color(t.foreground)
      .when(this.nova,e=>dialogBody(e,t))
      .child(this.header(`▣ 보관함 ${stats.total}`, "프로젝트와 실행 중인 세션은 그대로 유지됩니다"))
      .child(this.searchBox())
      .child(h_flex().gap(10).items_center()
        .child(this.selectedMachine(entries))
        .child(div().flex_1())
        .child(this.control("archive-attention-only", this.needsYou ? "확인 필요만 ✓" : "확인 필요만", (_e, cx) => { this.needsYou = !this.needsYou; cx.notify(); })))
      .when(Boolean(this.syncBanner()), (el) => el.child(this.syncBanner()))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .when(Boolean(chosen), (el) => el.child(h_flex().id("archive-selection").h(35).flex_none().gap(8).px(9).items_center().rounded(6).bg(t.raised)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(`선택: ${chosen.name} · ${machineLabel(chosen.machine)}`))
        .child(this.control("archive-selection-restore", chosen.available ? "Enter · 다시 꺼내기" : "연결 후 복원", (_e, cx) => this.restoreSelected(cx), false, !chosen.available))))
      .child(v_flex().id("archive-list").flex_1().min_h(0).gap(7).overflow_y_scrollbar().mode("always")
        .children([...this.conflicts(), ...this.archiveRows(filtered)]))
      .child(h_flex().h(38).flex_none().gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11).text_color(t.dim).child(`${filtered.length}개 표시 · 보관해도 작업은 계속 실행됩니다`))
        .child(this.control("archive-manage", "프로젝트 선택 보관", () => this.replace({ mode: "manage" }))));
  }

  manageRows(entries) {
    const t = theme();
    if (!entries.length) return [div().id("archive-manage-none").py(20).text_color(t.dim).child("보관할 프로젝트가 없습니다.")];
    return entries.map((entry) => h_flex().id(`archive-manage-${entry.spaceId}`).h(47).flex_none().gap(10).px(10).items_center()
      .rounded(7).bg(this.selected.has(entry.spaceId) ? t.selected : t.surface)
      .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => {
        this.selected.has(entry.spaceId) ? this.selected.delete(entry.spaceId) : this.selected.add(entry.spaceId);
        cx.notify();
      })
      .child(div().w(20).flex_none().text_color(t.accent).child(this.selected.has(entry.spaceId) ? "☑" : "□"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(entry.name || "이름 없는 프로젝트"))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(machineLabel(entry.machine)))
      .when(!entry.available, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("동기화 대기"))));
  }

  manage() {
    const t = theme();
    const live = new Set(spaces().map((space) => space.id));
    const entries = archiveEntries().filter((entry) => !entry.archived && live.has(entry.spaceId));
    const filtered = entries.filter((entry) => !this.query || [entry.name, entry.machine, entry.folder].some((part) => safeText(part).toLowerCase().includes(this.query)));
    return v_flex().id("archive-manage-view").size_full().min_h(0).p(14).gap(10).bg(t.popover).text_color(t.foreground)
      .when(this.nova,e=>dialogBody(e,t))
      .child(this.header("프로젝트 선택 보관", "선택한 프로젝트는 목록에서만 숨겨집니다"))
      .child(this.searchBox())
      .when(Boolean(this.syncBanner()), (el) => el.child(this.syncBanner()))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(v_flex().flex_1().min_h(0).gap(4).overflow_y_scrollbar().mode("always").children(this.manageRows(filtered)))
      .child(h_flex().h(40).flex_none().gap(8).items_center().border_t(1).border_color(t.border)
        .child(this.control("archive-back", "← 보관함", () => this.replace()))
        .child(div().flex_1().text_color(t.dim).text_size(11).child(`${this.selected.size}개 선택 · 실행 중인 세션은 유지`))
        .child(this.control("archive-bulk-save", `선택 ${this.selected.size}개 보관`, (_e, cx) => {
          if (!archiveSpaces([...this.selected])) { this.error = "보관 요청을 저장하지 못했습니다."; cx.notify(); return; }
          this.replace();
        }, true, this.selected.size === 0)));
  }

  actions() {
    const t = theme();
    const p = props() ?? {};
    const space = spaces().find((item) => item.id === p.spaceId);
    if (!space) return this.empty("프로젝트를 찾을 수 없습니다.");
    const entry = archiveEntries().find((item) => item.spaceId === space.id);
    const native = (command, args) => { this.dismiss(); run(command, args); };
    const worktree = (action) => {
      this.dismiss();
      if (action === "new") {
        openOverlay({mod: "ultra-tools", kind: "dialog", width: 560, height: 240, props: {tool: "worktree", space: space.id}});
        return;
      }
      openOverlay({mod: "worktree", kind: "dialog", ...(action === "open" ? {width: 560, height: 480} : {width: 440, height: 260}), props: {space: space.id, action}});
    };
    return v_flex().id("archive-actions").w_full().p(10).gap(7).bg(t.popover).text_color(t.foreground)
      .when(this.nova,e=>dialogBody(e,t))
      .child(this.header(space.name, `[${entry?.machine ?? machineLabel(space.machine)}] 프로젝트`))
      .child(this.control("archive-action-rename", "이름 변경 (Rename)", () => native("space.rename", {id: space.id})))
      .when(Boolean(this.git), el => el
        .child(this.control("archive-action-worktree-new", "새 Worktree", () => worktree("new")))
        .child(this.control("archive-action-worktree-open", "Worktree 열기", () => worktree("open"))))
      .when(this.git === "linked", el => el.child(this.control("archive-action-worktree-remove", "Worktree 제거", () => worktree("remove"))))
      .child(this.control("archive-action-close", "프로젝트 닫기", () => native("space.close", {id: space.id})))
      .child(div().h(1).my(2).bg(t.border))
      .child(this.control("archive-action-archive", Array.isArray(p.relatedSpaceIds) && p.relatedSpaceIds.length > 1 ? `▣ 함께 잠시 보관 (${p.relatedSpaceIds.length}개)` : "▣ 잠시 보관", (_e, cx) => {
        const linked = Array.isArray(p.relatedSpaceIds) ? p.relatedSpaceIds.filter((id) => spaces().some((item) => item.id === id)) : [space.id];
        if (!archiveSpaces(linked.includes(space.id) ? linked : [space.id])) { this.error = "보관 요청을 저장하지 못했습니다."; cx.notify(); return; }
        this.dismiss();
      }, true, isArchived(space)))
      .child(this.control("archive-action-note", "메모 편집", () => this.replace({ mode: "note", key: entry?.key }), false, !entry?.key))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)));
  }

  saveNote(cx) {
    const p = props() ?? {};
    const value = this.note.value();
    if (value.length > 2000) { this.error = "메모는 2,000자까지 저장할 수 있습니다."; cx?.notify(); return; }
    if (!saveNote(p.key, value)) { this.error = "메모를 저장하지 못했습니다."; cx?.notify(); return; }
    this.replace();
  }

  noteEditor() {
    const t = theme();
    const p = props() ?? {};
    const entry = archiveEntries().find((item) => item.key === p.key);
    if (!entry) return this.empty("메모를 편집할 프로젝트를 찾을 수 없습니다.");
    const length = this.note.value().length;
    return v_flex().id("archive-note-editor").size_full().min_h(0).p(16).gap(12).bg(t.popover).text_color(t.foreground)
      .when(this.nova,e=>dialogBody(e,t))
      .child(this.header("메모 편집", `${machineLabel(entry.machine)} · ${entry.name}`))
      .child(div().text_size(11.5).text_color(t.dim).child("다음에 할 일을 적어 두세요. 여러 줄 입력과 붙여넣기를 사용할 수 있습니다."))
      .child(Textarea.new(this.note).h(155).w_full().p(10).rounded(8).border_1().border_color(t.input).bg(this.nova?t.solid_foreground:t.background).text_size(12.5).text_color(t.foreground))
      .child(div().text_size(11).text_color(length > 2000 ? t.blocked : t.dim).child(`${length} / 2,000자`))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_1().justify_end().items_end().gap(8)
        .child(this.control("archive-note-cancel", "취소", () => this.replace()))
        .child(this.control("archive-note-save", "메모 저장", (_e, cx) => this.saveNote(cx), true, length > 2000)));
  }

  empty(message = "모든 프로젝트가 보관되어 있습니다.") {
    const t = theme();
    return v_flex().id("archive-empty").track_focus(this.handle).on_key_down((e, cx) => {
        if (e.key === "enter") openArchive();
        cx.stop_propagation();
      }).size_full().items_center().justify_center().gap(12).bg(t.canvas).text_color(t.foreground)
      .child(div().text_size(16).font_semibold().child(message))
      .child(div().text_size(12).text_color(t.dim).child("보관함에서 프로젝트를 다시 꺼내면 이어서 작업할 수 있습니다."))
      .child(this.control("archive-empty-open", "▣ 보관함 열기", () => openArchive(), true));
  }

  footer() {
    const state = layout();
    const t = sidebarColors(theme(),state);
    const stats = archiveStats();
    const s = syncStatus();
    const sidebar = state?.children?.find((node) => node.id === "sidebar");
    const narrow = (sidebar?.size?.px ?? 350) < 160;
    return h_flex().id("archive-footer").size_full().px(narrow ? 2 : 8).gap(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .child(h_flex().id("archive-open").flex_1().min_w(0).h(35).px(narrow ? 3 : 10).gap(narrow ? 2 : 8).items_center()
        .rounded(7).border_1().border_color(t.border).bg(t.raised)
        .cursor_pointer().hover((el) => el.bg(t.hover)).on_click(() => openArchive())
        .when(this.nova && !narrow, el=>el.child(glyph("archive",t.solid)).child(div().font_medium().text_color(t.foreground).child("보관함")).child(chip(String(stats.total),t.solid,t.solid_foreground)))
        .when(!this.nova || narrow,el=>el.child(div().text_size(narrow ? 11 : 13).font_semibold().text_color(t.foreground).child(narrow ? `▣${stats.total}` : `▣ 보관함 ${stats.total}`)))
        .when(!narrow && stats.blocked > 0, (el) => el.child(div().id("archive-blocked-badge").flex_none().font_bold().text_color(t.blocked).cursor_pointer()
          .on_click((_e, cx) => { cx.stop_propagation(); openArchive({ needsYou: true }); }).child(`▲${stats.blocked}`)))
        .when(!narrow && stats.done > 0, (el) => el.child(div().id("archive-done-badge").flex_none().font_bold().text_color(t.done).cursor_pointer()
          .on_click((_e, cx) => { cx.stop_propagation(); openArchive({ needsYou: true }); }).child(`✔${stats.done}`)))
        .when(!narrow && s.pending > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.working)
          .tooltip("보관·복원·메모 변경을 서버에 저장하는 중입니다. 세션의 작업 상태와는 별개입니다.")
          .child(`저장 대기 ${s.pending}건`))))
      .when(!narrow, (el) => el.child(this.control("archive-select", "선택", () => openArchive({ mode: "manage" }))));
  }

  render() {
    this.nova=novaEnabled();
    const mode = this.mode;
    if (mode === "footer") return this.footer();
    if (mode === "manage") return this.manage();
    if (mode === "actions") return this.actions();
    if (mode === "note") return this.noteEditor();
    if (mode === "empty") return this.empty();
    return this.browser();
  }
}
