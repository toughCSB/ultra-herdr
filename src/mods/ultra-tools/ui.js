import {div} from "gpui-kit";
import {h_flex, v_flex, Input} from "gpui-base";
import {actionStyle,novaEnabled} from "./nova.js";
import {theme} from "herdr";

export function button(id, label, click, active=false, enabled=true) {
  const t = theme();
  return h_flex().id(id).h(30).flex_none().items_center().justify_center().px(10).rounded(6)
    .bg(active ? t.selected : t.raised).text_color(enabled ? t.foreground : t.dim)
    .when(enabled, e => e.cursor_pointer().hover(s=>s.bg(t.hover)).on_click(click))
    .when(enabled && active && novaEnabled(),e=>actionStyle(e,t,true))
    .child(label);
}
export const line = () => h_flex().flex_none().items_center().gap(7);
export const note = s => div().text_size(12).text_color(theme().muted).truncate().child(s);
export const input = state => Input.new(state).h(36).px(9).flex_1().min_w(0).rounded(7)
  .border_1().border_color(theme().border).text_color(theme().foreground).bg(novaEnabled()?theme().solid_foreground:theme().background);
export const list = id => v_flex().id(id).flex_1().min_h(0).gap(3).overflow_y_scrollbar();
export const row = (id, selected=false) => line().id(id).px(9).h(37).rounded(6)
  .bg(selected ? theme().selected : theme().popover).hover(s=>s.bg(theme().hover));
export const label = text => div().flex_1().min_w(0).truncate().child(text).tooltip(text);
export {machineLabel as device} from "./work-roster.js";
