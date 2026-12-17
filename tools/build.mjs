// Build the mod VPK from src/ using only Node and the game's own files.
//
//   node tools/build.mjs [--release] [--storage-url <url>] [--deadlock <path>]
//
// Output: dist/pak60_dir.vpk (+ dist/web/ for the storage page)
//  * panorama/layout/base_hud.vxml_c                            our layout: stock + <scripts> dpt_hud
//  * panorama/scripts/dpt_hud.vts_c                             common + HUD script
//  * panorama/scripts/post_game/..._progress_ranked.vts_c       stock script + common + post-game hook
//  * panorama/scripts/post_game/citadel_db_page_post_game_new.vts_c   same, names-only fallback
// Stock scripts are read from your game install at build time, so they track game patches.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { readVpkTree, readEntry } from "./vpk.mjs";
import { writeResource, resourceBlocks, typeVersionOf } from "./resource.mjs";
import { encodeKV3Binary, Flagged } from "./kv3.mjs";
import { compileLayout } from "./layout.mjs";
import { writeVpk } from "./vpkwrite.mjs";
import { defaultDeadlockPath, defaultStorageDir } from "./paths.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const RELEASE = args.includes("--release");
const DEADLOCK = opt("--deadlock", defaultDeadlockPath());
// Deadlock's embedded browser will not open file:// pages (it shows about:blank),
// so the storage page is served from GitHub Pages (gh-pages branch = web/).
// Data still never leaves your PC: it lives in the game browser's storage for this origin.
const DEFAULT_STORAGE_URL = "https://jonathandurner.github.io/deadlock-player-tracker-mod/storage.html";
const STORAGE_URL = args.includes("--local-storage-page")
  ? "file:///" + path.join(defaultStorageDir(), "storage.html").replace(/\\/g, "/")
  : opt("--storage-url", DEFAULT_STORAGE_URL);
const VPK_NAME = opt("--name", "pak60_dir.vpk");

const RANKED = "panorama/scripts/post_game/citadel_db_post_game_progress_ranked.vts_c";
const PAGE = "panorama/scripts/post_game/citadel_db_page_post_game_new.vts_c";
const HUD_LAYOUT = "panorama/layout/base_hud.vxml_c";
const TEMPLATE_SCRIPT = "panorama/scripts/async.vts_c";

const gamePak = path.join(DEADLOCK, "game", "citadel", "pak01_dir.vpk");
if (!fs.existsSync(gamePak)) {
  console.error(`Deadlock not found at ${DEADLOCK}. Pass --deadlock <install folder>.`);
  process.exit(1);
}
const vpk = readVpkTree(gamePak);
const stock = (p) => {
  const e = vpk.entries.find((x) => x.path === p);
  if (!e) throw new Error(`stock file missing from game: ${p} (game update renamed it?)`);
  return readEntry(vpk, e);
};
const src = (p) => fs.readFileSync(path.join(ROOT, "src", p), "utf8");

const common = src("panorama/scripts/dpt_common.js")
  .replace("__DPT_STORAGE_URL__", STORAGE_URL)
  .replace("__DPT_DEBUG__", RELEASE ? "false" : "true");

// ---- scripts --------------------------------------------------------------
function scriptResource(templateBuf, jsText, stat) {
  const b = resourceBlocks(templateBuf);
  const blocks = [["RED2", b.RED2], ["DATA", Buffer.from(jsText, "utf8")]];
  blocks.push(["STAT", stat ?? b.STAT]);
  return writeResource(typeVersionOf(templateBuf), blocks);
}

const emptyStat = encodeKV3Binary({ publicMethods: {} });
const files = {};

files["panorama/scripts/dpt_hud.vts_c"] = scriptResource(
  stock(TEMPLATE_SCRIPT),
  `${common}\n${src("panorama/scripts/dpt_hud.js")}\n`,
  emptyStat,
);

for (const target of [RANKED, PAGE]) {
  const orig = stock(target);
  const origJs = resourceBlocks(orig).DATA.toString("utf8");
  const js = `${origJs}\n;\n// ---- Deadlock Player Tracker ----\n${common}\n${src("panorama/scripts/dpt_postgame.js")}\n`;
  files[target] = scriptResource(orig, js); // keeps stock RED2 + STAT (public methods C++ calls)
}

// ---- layout ---------------------------------------------------------------
function red2For(relXml, crc, references) {
  const dep = (file, crcVal, optional, exists) => ({
    m_RelativeFilename: file,
    m_SearchPath: "citadel",
    m_nFileCRC: BigInt(crcVal),
    m_bOptional: optional,
    m_bFileExists: exists,
    m_bIsGameFile: false,
  });
  return encodeKV3Binary({
    m_InputDependencies: [dep(relXml.replace(/\.xml$/, ".vxml"), 0, true, false), dep(relXml, crc, false, true)],
    m_AdditionalInputDependencies: [],
    m_ArgumentDependencies: [{ m_ParameterName: "___OverrideInputData___", m_ParameterType: "BinaryBlobArg", m_nFingerprint: 0n, m_nFingerprintDefault: 0n }],
    m_SpecialDependencies: [
      { m_String: "Panorama Layout Compiler Version", m_CompilerIdentifier: "CompilePanorama", m_nFingerprint: 16n, m_nUserData: 0n },
      { m_String: "Panorama Preprocessor Presence/Version", m_CompilerIdentifier: "CompilePanorama", m_nFingerprint: 0n, m_nUserData: 0n },
    ],
    m_SpecialInputDependencies: [],
    m_AdditionalRelatedFiles: [],
    m_ChildResourceList: [],
    m_WeakReferenceList: [...new Set(references)].sort().map((r) => new Flagged("resource_name", r)),
    m_SearchableUserData: { IsChildResource: 0n },
    m_SubassetReferences: null,
    m_SubassetDefinitions: null,
  });
}

{
  const xml = src("panorama/layout/base_hud.xml");
  const { ast, references } = compileLayout(xml);
  const crc = zlib.crc32(Buffer.from(xml, "utf8"));
  const data = Buffer.alloc(6);
  data.writeUInt32LE(crc, 0);
  const tmpl = stock(HUD_LAYOUT);
  files[HUD_LAYOUT] = writeResource(typeVersionOf(tmpl), [
    ["RED2", red2For("panorama/layout/base_hud.xml", crc, references)],
    ["DATA", data],
    ["LaCo", encodeKV3Binary(ast)],
  ]);
}

// ---- write ----------------------------------------------------------------
const dist = path.join(ROOT, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, "web"), { recursive: true });
fs.writeFileSync(path.join(dist, VPK_NAME), writeVpk(files));
for (const f of ["storage.html", "tracker-core.js"]) fs.copyFileSync(path.join(ROOT, "web", f), path.join(dist, "web", f));
fs.writeFileSync(path.join(dist, "build.json"), JSON.stringify({ storageUrl: STORAGE_URL, debug: !RELEASE, vpk: VPK_NAME, files: Object.keys(files) }, null, 2));

console.log(`built dist/${VPK_NAME} (${RELEASE ? "release" : "debug"})`);
for (const [p, b] of Object.entries(files)) console.log(`  ${p}  ${b.length} bytes`);
console.log(`storage page URL: ${STORAGE_URL}`);
