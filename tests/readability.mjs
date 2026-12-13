import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.env.CHROME_HOME;
const theme = JSON.parse(readFileSync(resolve(root, "../../themes/ultra-pink.json"), "utf8"));
const nova = JSON.parse(readFileSync(resolve(root, "../../themes/ultra-nova.json"), "utf8"));
const sample = [
  {name: "ultra-pink", colors: theme.colors}, {name: "paper", colors: {
    foreground: "#000000", background: "#ffffff", chrome: "#ffffff", selected: "#00000080", muted: "#777777",
  }}, {name: "ultra-nova", colors:nova.colors},
];
const [pink, paper, current] = JSON.parse(execFileSync(process.execPath, [resolve(root, "readability.mjs"), JSON.stringify(sample)]));
assert.equal(pink.rows[0].fg, theme.foreground);
assert.equal(pink.rows[1].bg, "#d4cbd0");
assert.equal(pink.rows[1].fg, "#8b2456");
assert.equal(pink.rows[1].ratio.toFixed(2), "5.33");
assert.equal(paper.rows[0].ratio, 21);
assert.equal(paper.rows[2].bg, "#7f7f7f");
assert.equal(current.rows.length,5);
// The terminal palette is independent of the chrome and Codex input colors.
assert.equal(current.rows[0].bg,"#040609");
assert.equal(nova.colors.background,nova.background);
assert.equal(nova.colors.solid_foreground,"#10141f");
assert.equal(current.rows[1].bg,"#2d303a");
assert.equal(current.rows[4].bg,"#151b29");
assert.ok(current.rows.every(row=>row.ratio>=4.5));
assert.ok(current.rows[1].ratio>=7);
assert.equal(current.rows[1].fg,nova.foreground);
assert.notEqual(current.rows[1].bg,nova.background);
