import { chip } from "./nova.js";
import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, run, setShared, shared, window } from "herdr";

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
export const narrow = (root=layout()) => (find(root, "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
export function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

export function rayBrand(t,width,mac) {
  // Leave room for the native window controls and both sidebar actions.
  const room=width-(mac?76:10)-70;
  return h_flex().flex_1().min_w(0).gap(7).items_center().overflow_hidden()
    .child(image("frame/welcome/herdr.png").size(Math.min(room,21)).rounded(5).flex_none())
    .when(room>=74,el=>el.child(div().text_size(14).font_semibold().text_color(t.foreground)
      .child(room>=108?"Ultra Herdr":"Ultra")))
    .when(room>=148,el=>el.child(chip("RAY",t.solid,t.solid+"18",10)));
}

export function novaBrand(t, usage) {
  return h_flex().flex_1().min_w(0).gap(8).items_center()
    .child(image("frame/welcome/herdr.png").size(23).rounded(5).flex_none())
    .child(v_flex().flex_1().min_w(0)
      .child(h_flex().items_center().gap(6).child(div().font_bold().text_color(t.foreground).child("Ultra Herdr"))
        .child(chip("NOVA",t.solid,t.solid+"1a",10)))
      .when(!!usage, e => e.child(div().text_size(10).text_color(t.muted).truncate().tooltip(usage).child(usage))));
}
