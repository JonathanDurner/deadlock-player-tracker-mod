// Checks our layout compiler and KV3 encoder against Valve's own output.
// Needs a local Deadlock install and tools/.vrf/Source2Viewer-CLI.exe; skipped otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readVpkTree, readEntry, resourceBlocks } from "../tools/vpk.mjs";
import { parseKV3Text, encodeKV3Binary } from "../tools/kv3.mjs";
import { compileLayout } from "../tools/layout.mjs";
import { writeResource } from "../tools/resource.mjs";
import { defaultDeadlockPath } from "../tools/paths.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "tools", ".vrf", "Source2Viewer-CLI.exe");
const PAK = path.join(defaultDeadlockPath(), "game", "citadel", "pak01_dir.vpk");
const skip = !fs.existsSync(CLI) || !fs.existsSync(PAK) ? "needs Deadlock and Source2Viewer-CLI" : false;

const tmp = fs.mkdtempSync(path.join(process.env.TEMP || "/tmp", "dpt-"));
const blockText = (file, block) => {
  const out = execFileSync(CLI, ["-i", file, "-b", block], { encoding: "utf8" });
  return out.slice(out.indexOf("<!-- kv3"));
};
const stripPositions = (node) => JSON.parse(JSON.stringify(node, (k, v) => (k === "sourceLineColumn" ? undefined : typeof v === "bigint" ? String(v) : v)));

test("compiled base_hud AST matches Valve's (ignoring source positions)", { skip }, () => {
  const vpk = readVpkTree(PAK);
  const buf = readEntry(vpk, vpk.entries.find((e) => e.path === "panorama/layout/base_hud.vxml_c"));
  const stockFile = path.join(tmp, "stock.vxml_c");
  fs.writeFileSync(stockFile, buf);
  const stockAst = parseKV3Text(blockText(stockFile, "LaCo"));

  const xml = execFileSync(CLI, ["-i", stockFile, "-d", "-o", "-"], { encoding: "utf8" });
  const ours = compileLayout(xml.slice(xml.indexOf("<root>"))).ast;
  assert.deepEqual(stripPositions(ours), stripPositions(stockAst));
});

test("KV3 binary round-trips through Source2Viewer", { skip }, () => {
  const value = { a: "text", n: 5n, f: 1.5, b: true, z: null, list: [1n, "two", { deep: [] }], empty: "" };
  const file = path.join(tmp, "rt.vxml_c");
  fs.writeFileSync(file, writeResource(3, [["DATA", Buffer.alloc(6)], ["LaCo", encodeKV3Binary(value)]]));
  const back = parseKV3Text(blockText(file, "LaCo"));
  assert.deepEqual(back, value);
  assert.ok(resourceBlocks(fs.readFileSync(file)).LaCo.length > 0);
});
