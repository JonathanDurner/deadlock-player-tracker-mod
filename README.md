# Deadlock Player Tracker (in-game mod)

A Panorama UI mod for Valve's **Deadlock** that remembers the players you've played with and against:

- **At the end of every match** it records each player's Steam account, hero and team, and whether you won.
- **During a match** it shows a badge under every top-bar portrait for players you've met before, for example `met 3x | with 2-1 | vs 0-1`.

It runs inside the game and needs no separate program.

> **Status: v0.1.** The game loads the mod: its self-compiled HUD layout runs at startup (`[DPT] HUD script loaded`). In-match badges and end-of-match recording still need a real match to confirm. The debug build logs what it finds to the console for exactly this purpose; see [First test](#first-test).

## How it works

Deadlock's UI scripts can't read files and can't make web requests, so the mod has three parts:

| Part | What it does |
|---|---|
| **End-of-match hook** | Appended to the game's own post-game scripts. The engine passes the ranked progress screen a JSON payload with `match_id`, `winning_team`, `local_player` and `all_players[{account_id, hero_id, team}]`. The hook wraps that function, pairs each account with its name from the scoreboard (matched by hero), and records the match. If the ranked screen never runs, a names-only fallback reads the post-game scoreboard instead. |
| **HUD script** | Loaded by a recompiled `base_hud` layout, which is the stock layout plus one `<scripts>` include. It reads names from the top bar (`#TeamFriendly` / `#TeamEnemy`) and adds a badge `Label` under each player you've met. |
| **Storage page** (`web/`) | A small HTML page that the mod opens in a hidden in-game web panel (`CitadelHTMLPanel`). It keeps the data in the browser storage of the game's embedded Chromium. The mod sends requests through the URL `#hash` and reads replies from the page title; long replies are split into chunks. The game's browser won't open `file://` pages, so the page is served from GitHub Pages at <https://jonathandurner.github.io/deadlock-player-tracker-mod/storage.html>. Only the empty page is downloaded; your match data stays on your PC. |

During a match the HUD only shows display names, not Steam IDs, so in-match badges match by name. A player who renamed since you met them shows no badge until the next match end, when their history is reattached to their account. Stats always count by account ID wherever the game provides one.

## Requirements

- Windows, Deadlock installed through Steam
- Node.js 22.2 or later (no npm packages needed)

## Build and install

```powershell
node tools/build.mjs
```

```powershell
node tools/install.mjs
```

`build` reads the stock scripts from your Deadlock install, so the patched copies always match your game version. Rebuild after a game update. It writes `dist/pak60_dir.vpk`.

`install` copies the VPK to `game/citadel/addons/`, copies the storage page to `%LOCALAPPDATA%\DeadlockPlayerTracker\`, and warns if another installed mod replaces the same files.

Mods only load when `game/citadel/gameinfo.gi` has a `Game citadel/addons` line, and game updates remove it. Your mod manager adds it back when you apply mods; otherwise pass `--fix-gameinfo` (a backup is kept as `gameinfo.gi.dpt.bak`). The addons line needs `Mod`/`Write` lines next to it. Without them the engine looks for its own config in `addons/` and crashes with "Unable to read default keybinding configuration", which also makes Steam verify the game. `--fix-gameinfo` writes all of them:

```
Game    citadel/addons
Mod     citadel
Write   citadel
Game    citadel
Mod     core
Write   core
Game    core
```

If the game then fails with `Unable to find child '…' in layout file '…'`, another installed mod is outdated for the current game build; disable it in your mod manager.

Options:

| Flag | Meaning |
|---|---|
| `--release` (build) | Turn off debug logging |
| `--name pakNN_dir.vpk` (build) | Use a different addon slot if `pak60` is taken |
| `--storage-url <url>` (build) | Load the storage page from another https host (default: this repo's GitHub Pages) |
| `--deadlock <path>` | Deadlock install folder, if it isn't found automatically |
| `--uninstall` (install) | Remove the VPK. Your data stays in the game's browser storage |

## First test

1. Build the debug version (the default) and install it.
2. In Steam, set Deadlock's launch options to `-condebug`.
3. Play a match through to the end-of-match screen, then quit.
4. Open `game/citadel/console.log` and search for `[DPT]`. Check for these lines:
   - `HUD script loaded` means the recompiled layout works.
   - `roster: 12 players, N met before` means top-bar names and the storage page work.
   - `post-game ranked hook loaded`, then `recorded match … {"ok":true}`, means end-of-match recording works.
   - `storage page did not answer` means the in-game browser refused the `file://` page. Host `web/` on https (GitHub Pages works) and rebuild with `--storage-url`.
   - The `tree`, `globals present`, `scoreboard rows` and `page classes` lines are probes: they show what the game actually exposes, for the next iteration.

## Development

```powershell
node --test tests/*.test.mjs
```

- `tests/core.test.mjs` covers the tracking logic.
- `tests/layout.test.mjs` compiles the stock `base_hud` layout and checks it against Valve's compiled output. It needs Deadlock and [Source2Viewer-CLI](https://github.com/ValveResourceFormat/ValveResourceFormat/releases) unpacked in `tools/.vrf/`, and is skipped otherwise.
- After changing `web/`, publish it: `git subtree split --prefix web -b gh-pages` then `git push origin gh-pages`. Keep stored data compatible, because existing players' data lives under that page.
- `node tools/serve-web.mjs` serves the storage page on 127.0.0.1 so it can be driven from a normal browser.
- `node tools/vpk.mjs list|extract <vpk> <filter> [out]` inspects game VPKs.

| Path | |
|---|---|
| `src/panorama/layout/base_hud.xml` | HUD layout override (stock + our script include) |
| `src/panorama/scripts/dpt_common.js` | Storage bridge, logging, probes (prepended to every script) |
| `src/panorama/scripts/dpt_hud.js` | In-match badges |
| `src/panorama/scripts/dpt_postgame.js` | End-of-match recording |
| `web/storage.html`, `web/tracker-core.js` | Storage page and all stats logic |
| `tools/build.mjs`, `tools/install.mjs` | Build and install |
| `tools/kv3.mjs`, `tools/layout.mjs`, `tools/resource.mjs`, `tools/vpk*.mjs` | KV3 encoder, layout compiler, Source 2 resource and VPK reader/writers |

## Caveats

- Valve has no official mod policy for Deadlock. This mod only replaces UI files, in the same way cosmetic mods do, and doesn't touch game code or memory, but trackers sit in the riskier "information" category. Use it at your own risk.
- Other mods that replace `base_hud` or the post-game scripts (Threat HUD, for example) conflict with this one; the installer warns about it.
- Your data lives in the game's embedded browser storage. Clearing the game's web cache wipes it. An export command exists in the storage API (`export` / `import`), but there's no in-game button yet.
- Game patches can rename the panels this mod relies on. Rebuild after updates, and check the console for errors.

## License

MIT
