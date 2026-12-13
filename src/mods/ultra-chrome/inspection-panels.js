import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec, settings, themes, window } from "herdr";
import { VERSION } from "./release.js";

export function inspectorButton(id, text, active, click, t) {
  return div().id(id).px(10).py(5).rounded(6).cursor_pointer()
    .bg(active ? t.selected : t.surface).hover(s => s.bg(t.hover)).on_click(click).child(text);
}

async function loadPanel(tab, check) {
  const dir = appHome() + "/mods/ultra-chrome/";
  let result;
  if (tab === "devices") {
    const python = window()?.platform === "windows" ? "python" : "python3";
    result = await exec(python, ["-B", dir + "fleet_status.py", ...(check ? ["--check"] : [])], {timeout: check ? 75000 : 50000});
  } else {
    const presets = [["Blue","ultra-blue"], ["Pink","ultra-pink"],
      ["Brown","ultra-brown"], ["Nova","ultra-nova"], ["Ray","ultra-ray"], ["Default",settings().dark ? "graphite" : "paper"]];
    const available = themes();
    const inputs = presets.map(([label, name]) => {
      const colors = available.find(entry => entry.name === name)?.colors ?? {};
      return {name, label, colors: {foreground: colors.foreground, background: colors.background,
        chrome: colors.chrome, muted: colors.muted, selected: colors.selected}};
    });
    result = await exec("node", [dir + "readability.mjs", JSON.stringify(inputs)], {timeout: 8000});
  }
  if (result.code !== 0) throw new Error(tab === "devices" ? "기기 상태 조회에 실패했습니다." : "테마 미리보기를 불러오지 못했습니다.");
  return JSON.parse(result.stdout);
}

const fileStates = {
  APPLIED: "일치", DRIFT: "배포본과 다름", UNMANAGED: "미등록 · 차이 있음", UNREGISTERED: "설치 기록 불일치",
  UNREACHABLE: "연결 확인 불가", HOME_MISMATCH: "설정 폴더 불일치", CHECK_FAILED: "검사 실패",
};
const appStates = {active: "실행 중", inactive: "다른 레이아웃", error: "오류", unavailable: "앱 확인 불가"};
const loadingStates = {passed: "로딩 통과", failed: "로딩 실패", unchecked: "로딩 미검사"};

export class InspectionPanels {
  constructor() {
    this.results = {};
    this.selected = null;
    this.lastObserved = new Map();
  }
  load(tab, cx, refresh = false, check = false) {
    const prior = this.results[tab];
    if (prior?.pending || (prior && !refresh)) return;
    this.results[tab] = {pending: true, check};
    cx.spawn(async cx => {
      try {
        const data = await loadPanel(tab, check);
        if (tab === "devices") {
          for (const r of data) if (r.observed_at) this.lastObserved.set(r.device, r.observed_at);
        }
        this.results[tab] = {data};
      } catch (error) {
        this.results[tab] = {error: String(error.message || error)};
      }
      cx.notify();
    });
  }
  render(tab, t, describe) {
    const result = this.results[tab];
    const devices = tab === "devices";
    const list = v_flex().id("inspect-" + tab + "-list").flex_1().min_h(0).gap(8).overflow_y_scrollbar();
    let children;
    if (result?.pending) children = [div().child(result.check ? "기기별 모드 로딩 검사 중…" : devices ? "기기 연결과 설치 파일 확인 중…" : "테마 색상 읽는 중…")];
    else if (result?.data) children = devices ? this.devices(result.data, t, describe) : this.cards(result.data, t);
    else children = [div().child(result?.error || "조회할 수 없습니다.")];
    return v_flex().flex_1().min_h(0).gap(8)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(12).text_color(t.muted).child(devices ?
          `이 앱의 배포 기준 v${VERSION} · 기기를 누르면 변경 항목이 표시됩니다.` :
          "일반 글자 기준 4.5:1 · 테마 파일과 입력창 보정색으로 계산"))
        .when(devices, el => el.child(inspectorButton("inspect-check-devices", "로딩 검사", false, (_e, cx) => this.load(tab, cx, true, true), t)))
        .child(inspectorButton("inspect-refresh-" + tab, "새로고침", false, (_e, cx) => this.load(tab, cx, true), t)))
      .child(list.children(children));
  }
  devices(reports, t, describe) {
    return reports.map(report => {
      const { device, installed, target, runtime, state, changes = [] } = report;
      const open = this.selected === device;
      const missing = report.prerequisites === "missing";
      const app = report.app_state === "running" ? (report.layout_active ? "활성" : "다른 레이아웃") : appStates[runtime] ?? "";
      const heading = h_flex().id("inspect-device-" + device).items_center().px(10).py(8).gap(10)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.selected = open ? null : device; cx.notify(); })
        .child(div().w(56).font_semibold().child(device))
        .child(div().flex_1().child(installed ? `v${installed}` : report.observed_at ? "설치 기록 없음" : "—"))
        .child(div().text_color(t.muted).child(app))
        .when(missing, el => el.child(div().text_color(t.blocked).child("필수 파일 누락")))
        .when(!!report.observed_at, el => el.child(div().text_color(report.loading === "failed" ? t.blocked : t.muted)
          .child(loadingStates[report.loading] ?? "로딩 미확인")))
        .child(div().font_semibold().child(state === "APPLIED" ? "파일 일치" : fileStates[state] ?? state));
      const details = [];
      if (open) {
        if (report.observed_at) {
          details.push(div().text_size(12).text_color(t.muted).child("확인 시각 " + report.observed_at));
          if (report.install_checked_at) details.push(div().child("설치 시 로딩 통과 · " + report.install_checked_at));
          if (report.prerequisites === "ok") details.push(div().child("Skillshare 필수 파일 확인됨"));
          if (report.prerequisites === "n/a") details.push(div().child("Skillshare 검사 대상 아님"));
          for (const path of report.missing_required ?? []) details.push(div().child("필수 파일 누락 · " + path));
          for (const name of report.failed_mods ?? []) details.push(div().child("로딩 실패 · " + name));
          if (installed && installed !== target) details.push(div().child(`설치 v${installed} / 기준 v${target}`));
          if (!changes.length) details.push(div().child("관리 파일에서 차이가 발견되지 않았습니다."));
          for (const change of changes) {
            details.push(div().child(`${change.kind} · ${change.name}`));
            if (change.expected_action) details.push(div().px(8).text_color(t.muted).child("배포 기준 · " + describe(change.expected_action)));
            if (change.actual_action) details.push(div().px(8).text_color(t.muted).child("현재 동작 · " + describe(change.actual_action)));
          }
        } else {
          details.push(div().child("현재 설치 버전과 변경 항목을 확인할 수 없습니다."));
          const last = this.lastObserved.get(device);
          if (last) details.push(div().child("이전 조회 시각 · " + last));
        }
      }
      return v_flex().flex_none().rounded(6).border_1().border_color(t.border).child(heading)
        .when(open, el => el.child(v_flex().px(10).pb(8).gap(4).children(details)));
    });
  }
  cards(palettes, t) {
    const cards = palettes.map(palette => v_flex().min_w(0).flex_1().p(8).gap(4).rounded(6).border_1().border_color(t.border)
      .child(div().font_semibold().child(palette.label))
      .children((palette.rows ?? []).map(sample => {
        const low = sample.ratio < 4.5;
        return h_flex().items_center().gap(6)
          .child(div().flex_1().px(6).py(3).rounded(3).bg(sample.bg).text_color(sample.fg).child(sample.label))
          .child(div().w(80).text_right().text_size(12).child(`${low ? "낮음 " : ""}${sample.ratio.toFixed(2)}:1`));
      })).when(!!palette.error, el => el.child(div().child(palette.error))));
    const rows = [];
    for (let i = 0; i < cards.length; i += 2) {
      rows.push(h_flex().gap(8).flex_none().children(cards.slice(i, i + 2)));
    }
    return rows;
  }
}
