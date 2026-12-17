// Enable addon loading in game/citadel/gameinfo.gi.
//
// "Game citadel/addons" must come first so mod files win, but the first Game path
// also becomes the MOD and write path unless they are named explicitly. Without
// "Mod citadel" / "Write citadel" (and the same for core) the engine looks for its
// own cfg files in addons/, marks content corrupt, crashes with "Unable to read
// default keybinding configuration (user_keys_default)" and Steam verifies the game.
// Target (matches the community install-by-hand guide):
//     Game    citadel/addons
//     Mod     citadel
//     Write   citadel
//     Game    citadel
//     Mod     core
//     Write   core
//     Game    core

export function gameinfoStatus(text) {
  const has = (re) => re.test(text);
  return {
    addons: has(/^[ \t]*Game[ \t]+citadel\/addons[ \t]*\r?$/m),
    modCitadel: has(/^[ \t]*Mod[ \t]+citadel[ \t]*\r?$/m),
    writeCitadel: has(/^[ \t]*Write[ \t]+citadel[ \t]*\r?$/m),
    modCore: has(/^[ \t]*Mod[ \t]+core[ \t]*\r?$/m),
    writeCore: has(/^[ \t]*Write[ \t]+core[ \t]*\r?$/m),
  };
}

export function isGameinfoEnabled(text) {
  return Object.values(gameinfoStatus(text)).every(Boolean);
}

export function enableAddons(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  // Drop any earlier partial edit of ours or by hand, then rebuild the block.
  let out = text.replace(/^[ \t]*(Game[ \t]+citadel\/addons|Mod[ \t]+citadel|Write[ \t]+citadel|Mod[ \t]+core|Write[ \t]+core)[ \t]*\r?\n/gm, "");
  const line = (indent, key, value) => `${indent}${key}${"\t".repeat(key === "Game" ? 4 : key === "Mod" ? 5 : 4)}${value}${eol}`;
  let found = 0;
  out = out.replace(/^([ \t]*)Game[ \t]+(citadel|core)[ \t]*\r?\n/gm, (m, indent, which) => {
    found++;
    const before = which === "citadel" ? line(indent, "Game", "citadel/addons") : "";
    return before + line(indent, "Mod", which) + line(indent, "Write", which) + m;
  });
  if (found !== 2) throw new Error("gameinfo.gi: could not find the 'Game citadel' and 'Game core' lines");
  return out;
}
