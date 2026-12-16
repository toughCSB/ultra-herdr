import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const fixture = JSON.parse(await readFile(new URL("./fixtures/theme-layout-golden.json", import.meta.url), "utf8"));
const context = vm.createContext({});
const mock = (exports) => new vm.SyntheticModule(Object.keys(exports), function () {
  for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
}, {context});
const herdr = mock({layout: () => ({theme: "ultra-brown"}), settings: () => ({dark: true}),
  appHome: () => "/unused", readTextFile: () => {}, writeTextFile: () => {}, notify: () => {}});
const kit = mock({});
const base = mock({h_flex: () => {}});
const nova = new vm.SourceTextModule(await readFile(new URL("../src/shared/nova.js", import.meta.url), "utf8"), {context});
await nova.link(id => ({"herdr": herdr, "gpui-kit": kit, "gpui-base": base})[id]);
await nova.evaluate();
const choice = new vm.SourceTextModule(await readFile(new URL("../src/mods/ultra-chrome/theme-choice.js", import.meta.url), "utf8"), {context});
await choice.link(id => ({"herdr": herdr, "./nova.js": nova})[id]);
await choice.evaluate();

const {themeId, THEME_IDS} = nova.namespace;
const {themes, withTheme} = choice.namespace;
assert.deepEqual(Array.from(THEME_IDS), fixture.cases.filter(c => c.key !== "default").map(c => c.key));
assert.deepEqual(Array.from(themes, ([id]) => id), fixture.cases.map(c => c.key));
const originalSlot = fixture.base_slot;
for (const {key, slot, veil} of fixture.cases) {
  const result = withTheme(fixture.layout, key);
  assert.ok(result.includes(slot), key);
  assert.equal(result.includes('"veil": 0.28'), veil, key);
  assert.deepEqual(JSON.parse(result).theme, JSON.parse(slot.slice('  "theme": '.length, -1)), key);
  if (key !== "ray") assert.equal(result, fixture.layout.replace(originalSlot, slot), key);
}
assert.equal(themeId({theme: {light: "ultra-pink", dark: "ultra-pink"}}), "pink");
assert.equal(themeId({theme: {light: "ultra-blue", dark: "ultra-ray"}}), "ray");
assert.equal(themeId({theme: "custom"}), null);
assert.equal(themeId({theme: "paper"}), null);
assert.equal(themeId({}), null);
const {sidebarTheme,sidebarColors,providerAppearance}=nova.namespace;
const original={background:"#000000",chrome:"#1c2229",selected:"#354e61",working:"#ffd875"};
const navigation=sidebarColors(original,{theme:"ultra-ray"});
assert.equal(navigation.background,original.background);
assert.notEqual(navigation.chrome,original.chrome);
assert.notEqual(navigation.selected,navigation.surface);
assert.notEqual(navigation.selected,navigation.hover);
assert.equal(navigation.working,"#ffe000");
assert.equal(navigation.blocked,"#ff4242");
assert.equal(navigation.done,"#00f16a");
assert.equal(original.working,"#ffd875");
for(const name of ["ultra-nova","ultra-brown","ultra-blue","ultra-pink","graphite"])
  assert.equal(sidebarColors(original,{theme:name}),original);
const custom=sidebarTheme({chrome:"#ffebea",foreground:"#fff",blocked:"#123456"},{theme:"custom"});
assert.equal(custom.palette.blocked[1],"#123456","a matching chrome color cannot enable Pink");
assert.equal(providerAppearance("codex","Codex",custom).color,"#fff");
const pink=sidebarTheme({chrome:"#000000"},{theme:"ultra-pink"});
assert.equal(pink.palette.blocked[2],"#69002f");
assert.equal(providerAppearance("codex","Codex",pink).color,"#16161c");
assert.equal(sidebarTheme({},{theme:"ultra-brown"}).palette.blocked[2],"#1e1009");
assert.equal(sidebarTheme({},{theme:"ultra-blue"}).palette.blocked[2],"#08134f");
console.log("theme contract ok");
