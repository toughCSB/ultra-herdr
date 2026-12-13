import {currentTheme, novaEnabled, actionStyle, chip, dialogBody, dialogHeading} from "./nova.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { keys, settings, layout, updates, closeOverlay, props, theme, shared } from "herdr";
import { DEVICE, VERSION } from "./release.js";
import { InspectionPanels, inspectorButton } from "./inspection-panels.js";

const ultraActions = {
  "ultra-archive.open": "보관함 열기",
  "ultra-archive.new-tab": "새 탭 열기",
  "ultra-archive.close-tab": "탭 닫기",
  "ultra-archive.close-pane": "페인 닫기",
  "ultra-chrome.switcher": "최근 에이전트 전환",
  "ultra-archive.split-right": "오른쪽으로 페인 분할",
  "ultra-archive.split-down": "아래로 페인 분할",
  "ultra-archive.zoom-pane": "페인 확대 전환",
  "ultra-archive.prev-space": "이전 스페이스",
  "ultra-archive.next-space": "다음 스페이스",
  "mod.open:ultra-picker": "스페이스·탭·에이전트 검색",
};

function describe(action) {
  if (action.startsWith("send:")) return "터미널에 텍스트 입력";
  const number = /^ultra-archive\.space-(\d+)$/.exec(action);
  if (number) return `${number[1]}번 스페이스로 이동`;
  return ultraActions[action] ?? action;
}

const searchable = value => value.toLowerCase().replaceAll("+", "-").trim();

function settingRows() {
  const s = settings();
  const name = currentTheme(layout());
  const report = shared("ultra.colors.last");
  return [
    ["테마", name], ["화면 모드", s.dark ? "어두움" : "밝음"],
    ["최근 테마 전달", report && !report.unconfirmed && report.name === name
      ? `기록 ${report.written} · 원격 보호 ${report.protected} · 실패 ${report.failed} · 제외 ${report.skipped}`
      : "아직 확인되지 않음"],
    ["터미널 글꼴", s.font], ["터미널 글자 크기", s.font_size],
    ["화면 글꼴", s.ui_font], ["화면 확대", typeof s.zoom === "number" ? Math.round(s.zoom * 100) + "%" : null],
    ["줄 간격", s.terminal_line_height], ["글자 폭", s.terminal_cell_width],
    ["스크롤 속도", s.terminal_scroll_speed], ["최소 글자 대비", s.minimum_contrast],
    ["Herdr 버전", updates()?.app?.version], ["Ultra-Herdr 버전", VERSION],
  ];
}

function displayValue(value) {
  if (typeof value === "number") return String(Number(value.toFixed(3)));
  return String(value ?? "기본값");
}

export class SettingsInspector {
  constructor(cx) {
    this.tab = "keys";
    this.panels = new InspectionPanels();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "키 또는 동작 검색  ·  예: 페인, tab.new" });
    this.input.on("change", (_event, cx) => cx.notify());
    this.input.focus();
  }

  show(tab, cx) {
    this.tab = tab;
    if (tab === "keys") this.input.focus();
    else {
      this.input.blur();
      this.handle.focus();
    }
    if (tab === "devices" || tab === "contrast") this.panels.load(tab, cx);
    cx.notify();
  }

  shortcuts(t) {
    const query = searchable(this.input.value());
    const groups = new Map();
    for (const binding of keys()) {
      const { section, action } = binding;
      if (section.startsWith("layout:") && section !== "layout:ultra-herdr") continue;
      const label = describe(action);
      const command = action.startsWith("send:") ? "send:" : action;
      if (query && !searchable([binding.keys, label, command, section].join(" ")).includes(query)) continue;
      if (!groups.has(section)) groups.set(section, []);
      groups.get(section).push({ chord: binding.keys, label, command });
    }
    const rows = [];
    const names = { "layout:ultra-herdr": "Ultra-Herdr", global: "전역", terminal: "터미널" };
    const sections = [...groups.keys()].sort((a, b) => Number(b === "layout:ultra-herdr") - Number(a === "layout:ultra-herdr"));
    for (const section of sections) {
      rows.push(div().pt(10).pb(4).text_size(12).font_semibold().text_color(t.accent).child(names[section] ?? section));
      for (const { chord, label, command } of groups.get(section)) {
        const info = v_flex().flex_1().min_w(0).child(div().child(label))
          .when(label !== command && command !== "send:", el => el.child(div().text_size(11).text_color(t.muted).child(command)));
        rows.push(h_flex().min_h(30).px(8).py(4).gap(12).items_center().border_b(1).border_color(t.border)
          .child(div().w(155).flex_none().font_semibold().child(chord)).child(info));
      }
    }
    if (!rows.length) rows.push(div().p(12).text_color(t.muted).child("일치하는 단축키가 없습니다."));
    return v_flex().flex_1().min_h(0).gap(6)
      .child(Input.new(this.input).h(34).flex_none().px(9).border_1().border_color(t.border).rounded(6).bg(novaEnabled()?t.solid_foreground:t.background))
      .child(v_flex().id("inspect-keys").flex_1().min_h(0).overflow_y_scrollbar().children(rows));
  }

  render() {
    const t = theme();
    const nova=novaEnabled();
    const button = (id, text, active, click) => inspectorButton(id,text,active,click,t)
      .when(nova,el=>actionStyle(el.h(30).px(10).text_size(12),t,active));
    const close = () => closeOverlay(props().overlay);
    const tabs = h_flex().gap(6)
      .child(button("inspect-shortcuts", "단축키", this.tab === "keys", (_e, cx) => this.show("keys", cx)))
      .child(button("inspect-values", "현재 설정", this.tab === "settings", (_e, cx) => this.show("settings", cx)))
      .child(button("inspect-devices", "기기 상태", this.tab === "devices", (_e, cx) => this.show("devices", cx)))
      .child(button("inspect-contrast", "테마 가독성", this.tab === "contrast", (_e, cx) => this.show("contrast", cx)));
    return v_flex().id("ultra-settings-inspector").track_focus(this.handle).size_full().min_h(0).p(16).gap(10)
      .bg(t.popover).text_color(t.foreground).text_size(13)
      .when(nova,el=>dialogBody(el,t))
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } })
      .child(h_flex().items_center().gap(8)
        .when(nova,el=>el.child(dialogHeading(t,"settings","설정 조회")).child(chip(DEVICE,t.muted,t.raised)).child(div().flex_1()))
        .when(!nova,el=>el.child(div().flex_1().text_size(16).font_semibold().child(`설정 조회 · ${DEVICE}`)))
        .child(button("inspect-close", "닫기", false, close)))
      .child(tabs)
      .child(this.tab === "devices" || this.tab === "contrast" ? this.panels.render(this.tab, t, describe) :
        this.tab === "keys" ? this.shortcuts(t) :
        v_flex().id("inspect-settings").flex_1().min_h(0).overflow_y_scrollbar()
          .children(settingRows().map(([name, value]) => h_flex().px(8).py(7).gap(12).border_b(1).border_color(t.border)
            .child(div().w(155).flex_none().text_color(t.muted).child(name))
            .child(div().flex_1().min_w(0).child(displayValue(value))))));
  }
}
