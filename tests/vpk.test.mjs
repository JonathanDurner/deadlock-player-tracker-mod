// A VPK without valid checksums makes Deadlock flag "corrupt content", crash on
// startup and trigger a Steam verify, so the writer's checksums are tested here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeVpk } from "../tools/vpkwrite.mjs";
import { readVpkTree, readEntry } from "../tools/vpk.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "tools", ".vrf", "Source2Viewer-CLI.exe");
const md5 = (b) => crypto.createHash("md5").update(b).digest();

const files = {
  "panorama/scripts/a.vts_c": Buffer.from("console.log(1)"),
  "panorama/layout/b.vxml_c": Buffer.alloc(300, 7),
  "readme.txt": Buffer.from("hi"),
};

test("VPK has tree, archive and whole-file MD5s that match its contents", () => {
  const buf = writeVpk(files);
  const treeSize = buf.readUInt32LE(8);
  const dataSize = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0, "no archive MD5 entries");
  assert.equal(buf.readUInt32LE(20), 48, "other MD5 section present");
  const md5At = 28 + treeSize + dataSize;
  assert.equal(buf.length, md5At + 48);
  assert.deepEqual(buf.subarray(md5At, md5At + 16), md5(buf.subarray(28, 28 + treeSize)));
  assert.deepEqual(buf.subarray(md5At + 16, md5At + 32), md5(Buffer.alloc(0)));
  assert.deepEqual(buf.subarray(md5At + 32), md5(buf.subarray(0, md5At + 32)));
});

test("VPK round-trips through our reader", () => {
  const tmp = path.join(fs.mkdtempSync(path.join(process.env.TEMP || "/tmp", "dpt-")), "pak99_dir.vpk");
  fs.writeFileSync(tmp, writeVpk(files));
  const vpk = readVpkTree(tmp);
  for (const [p, data] of Object.entries(files)) {
    const e = vpk.entries.find((x) => x.path === p);
    assert.ok(e, p);
    assert.deepEqual(readEntry(vpk, e), data);
  }
});

test("built mod passes Source2Viewer's package verification", { skip: !fs.existsSync(CLI) || !fs.existsSync(path.join(ROOT, "dist", "pak60_dir.vpk")) }, () => {
  const out = execFileSync(CLI, ["-i", path.join(ROOT, "dist", "pak60_dir.vpk"), "--vpk_verify"], { encoding: "utf8", cwd: fs.mkdtempSync(path.join(process.env.TEMP || "/tmp", "dpt-")) });
  assert.match(out, /Verified the package checksums/);
});
