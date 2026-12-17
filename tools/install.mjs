// Install the built mod into Deadlock.
//
//   node tools/install.mjs [--deadlock <path>] [--fix-gameinfo] [--force]
//   node tools/install.mjs --uninstall
//
// * copies dist/pak60_dir.vpk into game/citadel/addons/
// * copies the storage page to %LOCALAPPDATA%\DeadlockPlayerTracker\ (your data lives
//   in the game's embedded browser storage for that page, not in this folder)
// * checks gameinfo.gi loads addons; --fix-gameinfo adds the line (backup kept)
// * warns when another installed mod replaces the same game files
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readVpkTree } from "./vpk.mjs";
import { defaultDeadlockPath, defaultStorageDir } from "./paths.mjs";
import { gameinfoStatus, isGameinfoEnabled, enableAddons } from "./gameinfo.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const DEADLOCK = opt("--deadlock", defaultDeadlockPath());
const citadel = path.join(DEADLOCK, "game", "citadel");
const addons = path.join(citadel, "addons");
const gameinfo = path.join(citadel, "gameinfo.gi");
const MARKER = "panorama/scripts/dpt_hud.vts_c";

if (!fs.existsSync(gameinfo)) {
  console.error(`Deadlock not found at ${DEADLOCK}. Pass --deadlock <install folder>.`);
  process.exit(1);
}

const isOurs = (file) => {
  try { return readVpkTree(file).entries.some((e) => e.path === MARKER); } catch { return false; }
};

if (args.includes("--uninstall")) {
  let removed = 0;
  for (const f of fs.existsSync(addons) ? fs.readdirSync(addons) : []) {
    const full = path.join(addons, f);
    if (f.endsWith(".vpk") && isOurs(full)) { fs.rmSync(full); console.log(`removed ${full}`); removed++; }
  }
  console.log(removed ? "Uninstalled. Your tracked data is kept in the game's browser storage." : "Mod was not installed.");
  process.exit(0);
}

const build = JSON.parse(fs.readFileSync(path.join(ROOT, "dist", "build.json"), "utf8"));
const vpkSrc = path.join(ROOT, "dist", build.vpk);
const vpkDst = path.join(addons, build.vpk);

fs.mkdirSync(addons, { recursive: true });
if (fs.existsSync(vpkDst) && !isOurs(vpkDst) && !args.includes("--force")) {
  console.error(`${vpkDst} belongs to another mod. Rebuild with --name pakNN_dir.vpk (a free slot) or pass --force.`);
  process.exit(1);
}

// Conflicts: other addons replacing the files we replace.
const ours = new Set(build.files);
for (const f of fs.readdirSync(addons)) {
  const full = path.join(addons, f);
  if (!f.endsWith(".vpk") || full === vpkDst || isOurs(full)) continue;
  try {
    const clash = readVpkTree(full).entries.filter((e) => ours.has(e.path)).map((e) => e.path);
    if (clash.length) console.warn(`WARNING: ${f} also replaces ${clash.join(", ")}; only one of the two mods will work.`);
  } catch { /* not a readable vpk */ }
}

fs.copyFileSync(vpkSrc, vpkDst);
console.log(`installed ${vpkDst}`);

const storageDir = defaultStorageDir();
fs.mkdirSync(storageDir, { recursive: true });
for (const f of ["storage.html", "tracker-core.js"]) fs.copyFileSync(path.join(ROOT, "dist", "web", f), path.join(storageDir, f));
console.log(`storage page in ${storageDir}`);

const gi = fs.readFileSync(gameinfo, "utf8");
const status = gameinfoStatus(gi);
if (isGameinfoEnabled(gi)) {
  console.log("gameinfo.gi already loads addons.");
} else if (status.addons && !args.includes("--fix-gameinfo")) {
  console.error("gameinfo.gi loads addons but lacks the Mod/Write lines; the game will crash on startup.");
  console.error("Rerun with --fix-gameinfo, or let Steam verify the game files to restore it.");
  process.exit(1);
} else if (args.includes("--fix-gameinfo")) {
  const backup = gameinfo + ".dpt.bak";
  if (!fs.existsSync(backup) && !status.addons) fs.copyFileSync(gameinfo, backup);
  let fixed;
  try {
    fixed = enableAddons(gi);
  } catch (e) {
    console.error(String(e.message));
    process.exit(1);
  }
  fs.writeFileSync(gameinfo, fixed);
  console.log(`gameinfo.gi now loads addons (Game citadel/addons + Mod/Write lines; backup: ${backup})`);
} else {
  console.warn("NOTE: gameinfo.gi does not load addons right now, so no mods are active.");
  console.warn("      Apply mods in your mod manager, or rerun with --fix-gameinfo.");
}
console.log(build.debug ? "Debug build: launch Deadlock with -condebug to get game/citadel/console.log with [DPT] lines." : "Done.");
