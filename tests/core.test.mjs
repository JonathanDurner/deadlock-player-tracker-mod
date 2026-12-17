import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const TrackerCore = require("../web/tracker-core.js");

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}

const ME = "1000";
function rankedMatch(id, winningTeam, roster) {
  return {
    match_id: id,
    source: "ranked",
    winning_team: winningTeam,
    me: { account_id: ME, team: 0, name: "me" },
    players: [{ account_id: ME, name: "me", team: 0, hero_id: 1 }, ...roster],
  };
}

test("counts games with and against, wins and losses", () => {
  const core = TrackerCore.create(memStorage());
  core.recordMatch(rankedMatch("1", 0, [
    { account_id: "2", name: "Ally", team: 0, hero_id: 2 },
    { account_id: "3", name: "Foe", team: 1, hero_id: 3 },
  ]));
  core.recordMatch(rankedMatch("2", 1, [
    { account_id: "3", name: "Foe", team: 0, hero_id: 3 },
  ]));
  const r = core.lookupNames(["Ally", "Foe", "Stranger", "me"]);
  assert.deepEqual(r.Ally.with, { w: 1, l: 0, u: 0 });
  assert.equal(r.Ally.games, 1);
  assert.deepEqual(r.Foe.against, { w: 1, l: 0, u: 0 });
  assert.deepEqual(r.Foe.with, { w: 0, l: 1, u: 0 });
  assert.equal(r.Foe.games, 2);
  assert.equal(r.Stranger, null);
  assert.equal(r.me, null, "never reports yourself");
});

test("re-recording the same match does not double count", () => {
  const core = TrackerCore.create(memStorage());
  const m = rankedMatch("7", 0, [{ account_id: "2", name: "Ally", team: 0 }]);
  core.recordMatch(m);
  core.recordMatch(m);
  assert.equal(core.lookupNames(["Ally"]).Ally.games, 1);
});

test("ranked data replaces a names-only record, never the reverse", () => {
  const core = TrackerCore.create(memStorage());
  core.recordMatch(rankedMatch("1", 0, [{ account_id: "2", name: "Ally", team: 0 }])); // teaches who "me" is
  core.recordMatch({ match_id: "9", source: "names", winning_team: null, me: {}, players: [
    { name: "me", team: 1 }, { name: "Bob", team: 1 },
  ] });
  assert.equal(core.hasMatch("9"), "names");
  assert.deepEqual(core.lookupNames(["Bob"]).Bob.with, { w: 0, l: 0, u: 1 });
  core.recordMatch(rankedMatch("9", 0, [{ account_id: "5", name: "Bob", team: 0 }]));
  assert.equal(core.hasMatch("9"), "ranked");
  const bob = core.lookupNames(["Bob"]).Bob;
  assert.equal(bob.games, 1);
  assert.deepEqual(bob.with, { w: 1, l: 0, u: 0 });
  const again = core.recordMatch({ match_id: "9", source: "names", me: {}, players: [{ name: "me", team: 1 }] });
  assert.equal(again.skipped, "already recorded");
});

test("names-only match without you in it is rejected", () => {
  const core = TrackerCore.create(memStorage());
  const res = core.recordMatch({ match_id: "5", source: "names", me: {}, players: [{ name: "x", team: 0 }] });
  assert.equal(res.ok, false);
});

test("renamed players keep their history under their account id", () => {
  const core = TrackerCore.create(memStorage());
  core.recordMatch(rankedMatch("1", 0, [{ account_id: "2", name: "OldName", team: 1 }]));
  core.recordMatch(rankedMatch("2", 0, [{ account_id: "2", name: "NewName", team: 1 }]));
  const r = core.lookupNames(["NewName", "OldName"]);
  assert.equal(r.NewName.games, 2);
  assert.equal(r.OldName, null);
});

test("data survives a reload and export/import merges", () => {
  const store = memStorage();
  TrackerCore.create(store).recordMatch(rankedMatch("1", 0, [{ account_id: "2", name: "Ally", team: 0 }]));
  const reloaded = TrackerCore.create(store);
  assert.equal(reloaded.stats().matches, 1);
  const other = TrackerCore.create(memStorage());
  assert.equal(other.importDb(JSON.parse(JSON.stringify(reloaded.exportDb()))).ok, true);
  assert.equal(other.lookupNames(["Ally"]).Ally.games, 1);
});

test("call() dispatches ops by name like the storage page does", () => {
  const core = TrackerCore.create(memStorage());
  assert.deepEqual(core.call("ping"), { ok: true });
  assert.equal(core.call("nope").ok, false);
});
