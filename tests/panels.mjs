import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const records = new Map();
const localStorage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
};
const root = JSON.parse(fs.readFileSync(path.resolve(process.env.MOD_HOME, "../../layouts/ultra-herdr.json")));
function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const result = findNode(child, id);
    if (result) return result;
  }
  return null;
}
let current = "A";
const sharedState = {};
function run(command, args) {
  if (command === "layout.select") findNode(root, args.stack).active = args.child;
  if (command === "layout.show") findNode(root, args.id).hidden = false;
  if (command === "layout.hide") findNode(root, args.id).hidden = true;
}
const cx = {timer: {after: () => ({cancel(){}})}, notify(){}};

const script = fs.readFileSync(new URL("../src/mods/tabs-names/main.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "")
  .replace("export default class Tabs", "class Tabs");
const sandbox = {View: class {}, localStorage, layout: () => root, findNode, run, shared: key => sharedState[key],
  checking: () => false, spaces: () => [{id: current, active: true}], console};
vm.runInNewContext(script + "\nglobalThis.panelDestination=panelDestination; globalThis.Tabs = Tabs; globalThis.toolbarVisible = toolbarVisible;", sandbox);
const view = new sandbox.Tabs();
view.space = "A";

{
  const profile = root;
  const ids = [];
  function walk(node) { ids.push(node.id); for (const child of node.children ?? []) walk(child); }
  walk(profile);
  assert.equal(findNode(profile,"sidebar-views").size.px,39);
  assert.equal(findNode(profile,"usage-side").size.px,78);
  assert.equal(ids.length, new Set(ids).size, "duplicated layout id");
  const top = findNode(profile, "panel-body"), low = findNode(profile, "panel-low");
  assert.deepEqual(low.children.map(item => item.id), ["low-files", "low-changes", "low-search", "low-notes", "low-chat"]);
  assert.equal(low.hidden, true);
  for(const id of ["chat","low-chat"])assert.deepEqual(findNode(profile,id).content.props,{tool:"chat",docked:true});
  assert.equal(findNode(top, "notes").content.props.docked, true);
  assert.equal(findNode(low, "low-notes").content.props.tool, "notes");
  assert.equal(findNode(low, "low-search").content.props.back.stack, "panel-low");
}

function command(name){
  const dest=sandbox.panelDestination(name);
  assert.ok(dest);
  view.openPanel(dest.id,cx,dest.lower);
}
assert.equal(sandbox.panelDestination("open-panel-unknown"),null);
command("open-panel-chat");
assert.equal(findNode(root, "panel-body").active,"chat");
command("open-low-chat");
assert.equal(findNode(root, "panel-low").active,"low-chat");
view.openPanel("files", cx);
view.openPanel("changes", cx, true);
assert.equal(findNode(root, "panel-body").active, "files");
assert.equal(findNode(root, "panel-low").active, "low-changes");
assert.equal(findNode(root, "panel-low").hidden, false);
assert.equal(JSON.parse(records.get("panels-low")).A, "changes");
view.togglePanel("changes", cx, true);
assert.equal(findNode(root, "panel-low").hidden, true);
assert.equal(findNode(root, "panel").hidden, false);
view.openPanel("notes", cx, true);
view.togglePanel("files", cx);
assert.equal(findNode(root, "panel-body").hidden, true);
assert.equal(findNode(root, "panel-low").active, "low-notes");
assert.equal(findNode(root, "panel").hidden, false);

records.set("panels", JSON.stringify({A: null, B: "notes"}));
records.set("panels-low", JSON.stringify({A: "notes", B: "search"}));
current = "B";
view.syncPanel({id: "B"}, findNode(root, "panel"), findNode(root, "panel-body"),
  ["files", "changes", "search", "notes"], cx);
assert.equal(findNode(root, "panel-body").active, "notes");
assert.equal(findNode(root, "panel-low").active, "low-search");
assert.equal(findNode(root, "panel-body").hidden, false);

sharedState["ultra.display.v1"] = {toolbar: {files: false}};
assert.equal(sandbox.toolbarVisible("files"), false);
assert.equal(sandbox.toolbarVisible("notes"), true);
console.log("panel split and display preferences passed");
