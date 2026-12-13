import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const context = vm.createContext({});
function element() {
  const node = { contents: [], events: {} };
  const el = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "when") return (test, fn) => test ? fn(el) : el;
      if (key === "child") return value => { node.contents.push(value); return el; };
      if (key === "children") return values => { node.contents.push(...values); return el; };
      if (key === "id") return id => { node.name = id; return el; };
      if (key.startsWith("on_")) return fn => { node.events[key] = fn; return el; };
      return () => el;
    },
  });
  return el;
}
const input = { text: "", value() { return this.text; }, on() {}, focus() { this.focused = true; }, blur() { this.focused = false; } };
let pending, lastProbe;
const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { pending = fn(this); } };
let closed;
const stubs = {
  "gpui-kit": { div: element },
  "gpui-base": { v_flex: element, h_flex: element, Input: { new: element }, InputState: { new: () => input } },
  "./release.js": { VERSION: "1.1.0", DEVICE: "Mac" },
  "herdr": { keys: () => [
    { section: "layout:ultra-herdr", keys: "cmd-d", action: "ultra-archive.split-right" },
    { section: "layout:win98", keys: "cmd-y", action: "elsewhere" },
    { section: "terminal", keys: "ctrl-q", action: "send:private draft" },
  ], layout: () => ({theme: {dark: "ultra-brown", light: "ultra-pink"}}),
  settings: () => ({dark: true, zoom: 1.25}), updates: () => ({app: {version: "0.1.18"}}),
  theme: () => ({}), props: () => ({overlay: "only-this-overlay"}), closeOverlay: id => { closed = id; },
  window: () => ({platform: "macos"}), themes: () => [], appHome: () => "/app",
  shared: () => ({name:"ultra-brown",written:2,protected:1,failed:0,skipped:0}),
  exec: async (command,args) => ({code: 0, stdout: JSON.stringify(command === "node" ?
    [{label: "Blue", rows: [{label: "선택 행 보조 글자", ratio: 3.91, fg: "#dddddd", bg: "#3977aa"}]}] :
    (lastProbe=args, [{device: "SV", installed: "1.1.0", state: "DRIFT", observed_at: "now", app_state:"running", layout_active:true,
      prerequisites:"missing", missing_required:["mods/skillshare/model.js"], loading:"unchecked",
      changes: [{kind: "동작 변경", name: "ctrl-shift-o"}]},
     {device: "HOME", state: "UNREACHABLE"}]))}) },
};
const module = new vm.SourceTextModule(await readFile(process.env.CHROME_HOME + "/inspector.js", "utf8"), {context});
const cache = new Map();
async function link(name) {
  if (cache.has(name)) return cache.get(name);
  if (name === "./inspection-panels.js" || name === "./nova.js") {
    const panels = new vm.SourceTextModule(await readFile(process.env.CHROME_HOME + "/" + name, "utf8"), {context});
    cache.set(name, panels);
    return panels;
  }
  const api = stubs[name];
  const stub = new vm.SyntheticModule(Object.keys(api), function () {
    for (const [key, value] of Object.entries(api)) this.setExport(key, value);
  }, {context});
  cache.set(name, stub);
  return stub;
}
await module.link(link);
await module.evaluate();
const view = new module.namespace.SettingsInspector(cx);
function flatten(node) { return typeof node === "string" ? [node] : [node, ...node.contents.flatMap(flatten)]; }
const items = () => flatten(view.render());
const click = id => items().find(n => n.name === id).events.on_click({}, cx);
assert.equal(input.focused, true);
for (const search of ["페인", "Cmd+D", "split-right"]) {
  input.text = search;
  assert.ok(items().includes("cmd-d"));
  assert.ok(!items().includes("ctrl-q"));
}
input.text = "";
assert.ok(items().includes("터미널에 텍스트 입력"));
assert.ok(!items().some(n => typeof n === "string" && /private draft|elsewhere/.test(n)));
input.text = "no match";
assert.ok(items().includes("일치하는 단축키가 없습니다."));
click("inspect-values");
assert.equal(input.focused, false);
assert.ok(items().includes("ultra-brown"));
assert.ok(items().includes("125%"));
assert.ok(items().includes("기록 2 · 원격 보호 1 · 실패 0 · 제외 0"));
click("inspect-devices");
await pending;
assert.ok(items().includes("연결 확인 불가"));
click("inspect-device-SV");
assert.ok(items().includes("동작 변경 · ctrl-shift-o"));
assert.ok(items().includes("필수 파일 누락 · mods/skillshare/model.js"));
assert.ok(items().includes("로딩 미검사"));
assert.ok(items().includes("로딩 검사"));
assert.ok(!lastProbe.includes("--check"));
click("inspect-check-devices");
await pending;
assert.ok(lastProbe.includes("--check"));
click("inspect-refresh-devices");
await pending;
assert.ok(!lastProbe.includes("--check"));
click("inspect-contrast");
await pending;
assert.ok(items().includes("낮음 3.91:1"));
click("inspect-shortcuts");
assert.equal(input.focused, true);
let stopped = false;
view.render().events.on_key_down({key: "escape"}, {stop_propagation() { stopped = true; }});
assert.ok(stopped);
assert.equal(closed, "only-this-overlay");
closed = null;
click("inspect-close");
assert.equal(closed, "only-this-overlay");
console.log("Inspector search, active theme and close passed");
