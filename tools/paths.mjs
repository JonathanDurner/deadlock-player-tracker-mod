import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Find Deadlock through Steam's library list, falling back to the default Steam folder.
export function defaultDeadlockPath() {
  if (process.env.DEADLOCK_PATH) return process.env.DEADLOCK_PATH;
  const steam = "C:\\Program Files (x86)\\Steam";
  const libs = [steam];
  try {
    const vdf = fs.readFileSync(path.join(steam, "steamapps", "libraryfolders.vdf"), "utf8");
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.push(m[1].replace(/\\\\/g, "\\"));
  } catch {
    /* no library file */
  }
  for (const lib of libs) {
    const p = path.join(lib, "steamapps", "common", "Deadlock");
    if (fs.existsSync(p)) return p;
  }
  return path.join(steam, "steamapps", "common", "Deadlock");
}

// Where install.mjs puts the storage page. Outside the game folder so
// "verify integrity of game files" never removes it.
export function defaultStorageDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "DeadlockPlayerTracker");
}
