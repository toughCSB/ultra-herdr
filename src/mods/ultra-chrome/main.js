import { currentTheme, novaEnabled, sidebarColors } from "./nova.js";
import { PM_KEY, usageSummary as formatUsageSummary } from "./quota-policy.js";
import { chooseTheme } from "./theme-choice.js";
import { SettingsInspector } from "./inspector.js";
import { find, narrow, toggleSidebar, rayBrand, novaBrand } from "./brand.js";
import { showTool, sidebarViews, communityTools } from "./menu.js";
import { renderFooter } from "./footer.js";
import { startServices, syncCodexTasks, syncTerminalColors } from "./services.js";
import {
  PredictionBarController,
  renderPredictionsStatusToggle,
  togglePredictionsFromCommand,
} from "./predictions.js";
import { View, div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, props, window, shared, layout } from "herdr";
import * as herdr from "herdr";

// Use only the filtered provider snapshot. A missing or expired sample is not 0%.
function usageSummary() {
  if (shared("names.hidden")) return "";
  return formatUsageSummary(shared(PM_KEY)?.providers,id=>shared("agent-usage."+id)!==false);
}

export default class WorkspaceChrome extends View {
  init(_props, cx) {
    if (props()?.predictions) {
      this.predictions = new PredictionBarController({
        barId: props()?.barId ?? "predictions-bar",
      });
      if (!herdr.checking?.()) cx.spawn(async (asyncCx) => {
        for (;;) {
          let key;
          try { key = await herdr.nextCommand(); } catch { return; }
          if (key === "prediction-1") await this.predictions.acceptByIndex(0, asyncCx);
          else if (key === "prediction-2") await this.predictions.acceptByIndex(1, asyncCx);
          else if (key === "prediction-3") await this.predictions.acceptByIndex(2, asyncCx);
          else if (key === "prediction-dismiss") this.predictions.dismissCurrentTurn(asyncCx);
          else if (key === "predictions-toggle") { togglePredictionsFromCommand(); asyncCx.notify(); }
        }
      });
      return;
    }
    if (props()?.predictionsToggle) {
      if (!herdr.checking?.()) cx.spawn(async (asyncCx) => {
        for (;;) {
          let key;
          try { key = await herdr.nextCommand(); } catch { return; }
          if (key === "predictions-toggle") { togglePredictionsFromCommand(); asyncCx.notify(); }
        }
      });
      return;
    }
    if (props()?.communityTools) {this.category=props().category??"work";return;}
    if (props()?.tools) {
      this.recent = [];
      this.services = startServices(cx);
      if (!herdr.checking?.()) cx.spawn(async (asyncCx) => {
        for (;;) {
          let key;
          try { key = await herdr.nextCommand(); } catch { return; }
          if (key === "predictions-toggle") { togglePredictionsFromCommand(); asyncCx.notify(); }
          else if (key.startsWith("prediction-")) continue;
          else if (key.startsWith("theme-")) await chooseTheme(key.slice(6));
          else showTool(key, this.recent);
        }
      });
      return;
    }
    if (props()?.overlay) {
      this.inspector = new SettingsInspector(cx);
      return;
    }
  }
  close() {
    this.predictions?.close();
  }
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  trackRecent() {
    // Track focus changes in memory. Never publish an extra shared-state update per frame.
    if (this.recent) {
      const id = herdr.focused()?.terminal;
      if (id && this.recent[0] !== id)
        this.recent = [id, ...this.recent.filter(x => x !== id)].slice(0, 100);
    }
  }
  sidebarViews() { return sidebarViews(this); }
  communityTools(cx) { return communityTools(this, cx); }
  render(cx) {
    if (this.predictions) return this.predictions.render(cx);
    if (props()?.predictionsToggle) return renderPredictionsStatusToggle(cx);
    if (props()?.communityTools) return this.communityTools(cx);
    if (this.inspector) return this.inspector.render();
    if (props()?.tools) {
      this.trackRecent();
      if (this.services) {
        syncTerminalColors(this.services, cx);
        syncCodexTasks(this.services, cx);
      }
    }
    if (props()?.sidebarViews) return this.sidebarViews();
    const root=layout(), t=sidebarColors(theme(),root), collapsed=narrow(root);
    if (props()?.footer) return renderFooter(this, root, t, collapsed);
    const ray=currentTheme(root)==="ultra-ray",mac=window()?.platform==="macos";
    const width=find(root,"sidebar")?.size?.px??305;
    return h_flex().size_full().bg(t.chrome).pl(collapsed ? 6 : (ray?10:14)).pr(ray?8:10).gap(4).items_center().text_size(13.5)
      .when(mac && !collapsed, el => el.pl(76))
      .when(!collapsed, el => el.child(ray ? rayBrand(t,width,mac) : novaEnabled(root) ? novaBrand(t, usageSummary()) : h_flex().flex_1().gap(8).items_center().child(image("frame/welcome/herdr.png").size(20).rounded(5)).child(div().font_semibold().text_color(t.foreground).child("Ultra-herdr"))))
      .when(!collapsed, el => el.child(this.button("search", svg("mods/ultra-chrome/search.svg").size(15), () => run("mod.open", { name: "ultra-picker" }))
        .when(ray,e=>e.tooltip("검색").accessibility_label("검색"))))
      // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
      .when(!(collapsed && mac), el => el.child(this.button("sidebar-toggle", svg("mods/ultra-chrome/sidebar.svg").size(15), toggleSidebar)
        .when(ray,e=>e.tooltip("사이드바 전환").accessibility_label("사이드바 전환"))));
  }
}
