// Runs the real post-game script (dpt_common.js + dpt_postgame.js) against a fake
// Panorama panel tree shaped like Deadlock's post-game page, with a fake $ and scheduler.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (p) => fs.readFileSync(new URL(`../src/panorama/scripts/${p}`, import.meta.url), "utf8");
const common = read("dpt_common.js").replace("__DPT_STORAGE_URL__", "https://example.test/storage.html").replace("__DPT_DEBUG__", "true");
const postgame = read("dpt_postgame.js");

class Panel {
  constructor(paneltype, id = "", opts = {}) {
    Object.assign(this, { paneltype, id, text: "", classes: [], children: [], parent: null, visible: true, actuallayoutwidth: 10, style: {} }, opts);
  }
  add(...kids) { for (const k of kids) { k.parent = this; this.children.push(k); } return this; }
  IsValid() { return true; }
  GetParent() { return this.parent; }
  Children() { return this.children; }
  GetClasses() { return this.classes; }
  FindChildTraverse(id) {
    for (const c of this.children) { if (c.id === id) return c; const d = c.FindChildTraverse(id); if (d) return d; }
    return null;
  }
  FindChildrenWithClassTraverse(cls) {
    const out = [];
    const walk = (p) => p.children.forEach((c) => { if (c.classes.includes(cls)) out.push(c); walk(c); });
    walk(this);
    return out;
  }
  SetDialogVariableInt() {}
}

function playerCard(name, hero, local = false) {
  return new Panel("Panel", "", { classes: ["Player"] }).add(
    new Panel("CitadelUserName", "PlayerName", { text: name }),
    new Panel("Label", "", { classes: ["HeroName"], text: hero }),
    new Panel("Panel", "LocalPlayerIdentifier", { visible: local, actuallayoutwidth: local ? 20 : 0 }),
  );
}

function page({ teamScreens = true, matchId = "156162635" } = {}) {
  const team = (n, t) => new Panel("Panel", `Team${n}Screen`).add(
    new Panel("CitadelPostGameTeam", `Team${n}`).add(
      new Panel("Panel", "TeamPlayers").add(...(teamScreens ? t : [])),
    ),
  );
  const amber = ["me", "A1", "A2", "A3", "A4", "A5"].map((n, i) => playerCard(n, "Hero" + i, i === 0));
  const sapphire = ["S1", "S2", "S3", "S4", "S5", "S6"].map((n, i) => playerCard(n, "Hero" + (i + 6)));
  // The scoreboard tab exists but has no rows until it is shown.
  const board = new Panel("CitadelPostGameScoreboardNew", "Scoreboard").add(
    new Panel("Panel", "Team1").add(new Panel("Panel", "TeamPlayers")),
    new Panel("Panel", "Team2").add(new Panel("Panel", "TeamPlayers")),
  );
  return new Panel("CitadelPostGameNew", "").add(
    new Panel("Label", "MatchID", { text: `Match ID: ${matchId}` }),
    team(1, amber), team(2, sapphire), board,
  );
}

function run(root, seconds = 90) {
  const logs = [];
  const calls = [];
  let now = 0;
  const queue = [];
  const $ = {
    Msg: (m) => logs.push(m),
    Schedule: (t, fn) => queue.push({ at: now + t, fn }),
    GetContextPanel: () => root,
    CreatePanel: (type, parent, id) => { const p = new Panel(type, id); parent.add(p); return p; },
    RegisterEventHandler: () => {},
  };
  const stubBridge = `DPT.Bridge = function () {}; DPT.Bridge.prototype.call = function (op, arg, cb) { __calls.push({ op: op, arg: arg }); cb(op === "hasMatch" ? null : { ok: true }); };`;
  const sandbox = vm.createContext({ $, __calls: calls, JSON, Math, Date, String, Number, Object, Array });
  vm.runInContext(`${common}\n${stubBridge}\n${postgame}`, sandbox);
  while (queue.length && now <= seconds) {
    queue.sort((a, b) => a.at - b.at);
    const job = queue.shift();
    now = job.at;
    job.fn();
  }
  return { logs, calls };
}

test("records a viewed match from the team screens when the scoreboard is empty", () => {
  const { logs, calls } = run(page());
  const rec = calls.find((c) => c.op === "recordMatch");
  assert.ok(rec, "recordMatch was called: " + logs.join("\n"));
  assert.equal(rec.arg.match_id, "156162635");
  assert.equal(rec.arg.players.length, 12);
  assert.equal(JSON.stringify(rec.arg.me), JSON.stringify({ name: "me", team: 0, account_id: null }));
  assert.equal(rec.arg.players.filter((p) => p.team === 1).length, 6);
  assert.ok(logs.some((l) => /from team screens: 12/.test(l)));
});

test("logs why nothing was recorded when no player names are found", () => {
  const { logs, calls } = run(page({ teamScreens: false }));
  assert.equal(calls.filter((c) => c.op === "recordMatch").length, 0);
  assert.ok(logs.some((l) => /no player rows found \(match 156162635/.test(l)), logs.join("\n"));
  assert.ok(logs.some((l) => /#Team1Screen: found/.test(l)));
});
