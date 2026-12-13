import { VERSION, DEVICE } from "./release.js";
import { currentTheme } from "./nova.js";
import { themes } from "./theme-choice.js";
import { find } from "./brand.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, updates } from "herdr";

function themeButtons(t, root, active) {
  const width = find(root, "sidebar")?.size?.px ?? 305;
  const short = width < 252;
  return themes.map(([key,label]) => {
    const name = "ultra-"+key;
    const selected = key === "default" ? !themes.some(([k]) => active === "ultra-"+k) : active === name;
    return h_flex().id("ultra-theme-"+key).px(short ? 0 : width < 285 ? 3 : 5).h(25).flex_none()
      .when(short, el => el.w(Math.floor((width-38)/6))).justify_center().items_center().rounded(5)
      .text_size(12).bg(selected ? t.selected : t.surface).text_color(t.foreground)
      .font_semibold().cursor_pointer().tooltip(label).accessibility_label(label)
      .on_mouse_down("left", (_e,cx) => cx.stop_propagation())
      .on_click(() => { if (!selected || key==="default") run("ultra-chrome.theme-"+key); })
      .child(short ? (key==="brown" ? "Br" : label[0]) : label);
  });
}

export function renderFooter(view, root, t, collapsed) {
      const active=currentTheme(root);
      const row = (id, icon, label, dim, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
        .text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(action).child(svg(`mods/ultra-chrome/${icon}.svg`).size(14))
        .when(!collapsed, el => el.child(label));
      const inspect = () => row("settings-inspector", "file-text", "설정 조회", false, () => run("mod.open", { name: "ultra-chrome" }));
      return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
        .child(h_flex().h(34).gap(4).items_center()
          .when(collapsed, el => el.child(inspect()))
          .when(!collapsed, el => el.children(themeButtons(t,root,active))))
        .child(h_flex().h(26).gap(5).items_center()
          .when(!collapsed, el => el.child(div().flex_1().text_size(11).text_color(t.muted).child('전체 글자 크기')))
          .child(view.button('ultra-smaller', 'A−', () => run('app.zoom_out')))
          .when(!collapsed, el => el.child(view.button('ultra-size-reset', '1:1', () => run('app.zoom_reset'))))
          .child(view.button('ultra-larger', 'A+', () => run('app.zoom_in'))))
        .child(h_flex().h(28).items_center().justify_between()
          .child(row("settings", "settings", `설정 · v${VERSION} (${DEVICE})`, false, () => run("app.settings"))
            .when(Boolean(updates().app.ready), el => el.child(div().size(6).rounded_full().bg(t.accent))))
          .when(!collapsed, el => el.child(inspect())))
        .child(row("machine", "plus", "머신 추가", true, () => run("mod.open", { name: "machine-add" })));
}
