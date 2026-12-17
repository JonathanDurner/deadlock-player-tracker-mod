import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableAddons, isGameinfoEnabled, gameinfoStatus } from "../tools/gameinfo.mjs";
import { defaultDeadlockPath } from "../tools/paths.mjs";

const STOCK = [
  "\t\tSearchPaths",
  "\t\t{",
  "\t\t\tGame_UILanguage\t\tcitadel_*LANGUAGE*",
  "",
  "\t\t\tGame_LowViolence\tcitadel_lv",
  "",
  "\t\t\tGame\t\t\t\tcitadel",
  "\t\t\tGame\t\t\t\tcore",
  "\t\t}",
  "",
].join("\r\n");

const order = (text) => text.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => /^(Game|Mod|Write) /.test(l));

test("adds addons with Mod/Write lines in the required order", () => {
  const out = enableAddons(STOCK);
  assert.deepEqual(order(out), [
    "Game citadel/addons", "Mod citadel", "Write citadel", "Game citadel",
    "Mod core", "Write core", "Game core",
  ]);
  assert.ok(isGameinfoEnabled(out));
  assert.ok(!/[^\r]\n/.test(out), "keeps CRLF line endings");
});

test("is idempotent and repairs an addons line without Mod/Write", () => {
  const once = enableAddons(STOCK);
  assert.equal(enableAddons(once), once);
  const partial = STOCK.replace("\t\t\tGame\t\t\t\tcitadel\r\n", "\t\t\tGame\t\t\t\tcitadel/addons\r\n\t\t\tGame\t\t\t\tcitadel\r\n");
  assert.ok(gameinfoStatus(partial).addons && !isGameinfoEnabled(partial));
  assert.equal(enableAddons(partial), once);
});

const real = path.join(defaultDeadlockPath(), "game", "citadel", "gameinfo.gi.dpt.bak");
test("works on the real stock gameinfo.gi", { skip: !fs.existsSync(real) }, () => {
  const stock = fs.readFileSync(real, "utf8");
  const out = enableAddons(stock);
  assert.ok(isGameinfoEnabled(out));
  // Only our 5 lines are added; nothing else changes.
  assert.equal(out.split("\n").length - stock.split("\n").length, 5);
  assert.equal(out.replace(/^[ \t]*(Game[ \t]+citadel\/addons|Mod[ \t]+\w+|Write[ \t]+\w+)[ \t]*\r?\n/gm, ""), stock);
});
