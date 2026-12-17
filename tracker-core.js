// Deadlock Player Tracker: storage and stats logic.
// Runs inside the storage page (embedded Chromium in Deadlock) and in Node tests.
// Everything is derived from the stored match list, so a match can be
// re-recorded (e.g. upgraded from names-only to Steam IDs) without drift.
(function (root) {
  "use strict";

  var KEY = "dpt.v1";

  function emptyDb() {
    return { v: 1, me: null, matches: {}, names: {} };
  }

  function norm(name) {
    return String(name || "").trim().toLowerCase();
  }

  // A player's identity: Steam account id when known, otherwise their name.
  function playerKey(p) {
    return p.account_id ? "a:" + p.account_id : "n:" + norm(p.name);
  }

  function create(storage) {
    var db;
    try {
      db = JSON.parse(storage.getItem(KEY)) || emptyDb();
    } catch (e) {
      db = emptyDb();
    }
    if (!db.names) db.names = {};
    if (!db.matches) db.matches = {};

    function save() {
      storage.setItem(KEY, JSON.stringify(db));
    }

    // match: { match_id, source: "ranked"|"names", winning_team (or null),
    //          me: { account_id, name, team }, players: [{ account_id, name, hero_id, team }] }
    function recordMatch(match) {
      if (!match || !match.match_id || !match.players || !match.players.length) {
        return { ok: false, error: "bad match" };
      }
      var id = String(match.match_id);
      var prev = db.matches[id];
      // Never downgrade an id-based record to a names-only one.
      if (prev && prev.src === "ranked" && match.source !== "ranked") {
        return { ok: true, skipped: "already recorded" };
      }
      var me = match.me || {};
      if (me.account_id || me.name) {
        db.me = {
          account_id: me.account_id || (db.me && db.me.account_id) || null,
          name: me.name || (db.me && db.me.name) || null,
        };
      }
      var myTeam = me.team;
      if (myTeam === undefined || myTeam === null) {
        myTeam = findMyTeam(match.players);
      }
      if ((myTeam === undefined || myTeam === null) && match.source !== "ranked") {
        // Names-only data and we can't find you in it (e.g. browsing someone else's match).
        return { ok: false, error: "local player not found in match" };
      }
      var win = null;
      if (match.winning_team !== undefined && match.winning_team !== null && myTeam !== null && myTeam !== undefined) {
        win = Number(match.winning_team) === Number(myTeam);
      }
      db.matches[id] = {
        t: match.time || Date.now(),
        src: match.source || "names",
        team: myTeam === undefined ? null : myTeam,
        win: win,
        p: match.players.map(function (p) {
          if (p.account_id && p.name) db.names[p.account_id] = p.name;
          return [p.account_id || null, p.name || null, p.hero_id || null, p.team === undefined ? null : p.team];
        }),
      };
      save();
      return { ok: true, replaced: !!prev };
    }

    function isMe(accountId, name) {
      if (!db.me) return false;
      if (accountId && db.me.account_id) return String(accountId) === String(db.me.account_id);
      return !!name && !!db.me.name && norm(name) === norm(db.me.name);
    }

    function findMyTeam(players) {
      for (var i = 0; i < players.length; i++) {
        if (isMe(players[i].account_id, players[i].name)) return players[i].team;
      }
      return null;
    }

    // Aggregate every match into per-player records.
    function aggregate() {
      var out = {};
      Object.keys(db.matches).forEach(function (mid) {
        var m = db.matches[mid];
        m.p.forEach(function (row) {
          var acct = row[0], name = row[1], team = row[3];
          if (isMe(acct, name)) return;
          var key = acct ? "a:" + acct : "n:" + norm(name);
          var rec = out[key] || (out[key] = {
            account_id: acct, name: name, games: 0, last: 0,
            with: { w: 0, l: 0, u: 0 }, against: { w: 0, l: 0, u: 0 },
          });
          if (m.t >= rec.last) {
            rec.last = m.t;
            if (name) rec.name = name;
          }
          rec.games++;
          var side = m.team === null || team === null ? null : team === m.team ? "with" : "against";
          var res = m.win === null ? "u" : m.win ? "w" : "l";
          if (side) rec[side][res]++;
        });
      });
      Object.keys(out).forEach(function (k) {
        var r = out[k];
        if (r.account_id && db.names[r.account_id]) r.name = db.names[r.account_id];
      });
      return out;
    }

    // Look up by display name (what the in-match HUD can see).
    // Merges an id-based record with names-only records for the same name.
    function lookupNames(names) {
      var all = aggregate();
      var byName = {};
      Object.keys(all).forEach(function (k) {
        var n = norm(all[k].name);
        (byName[n] || (byName[n] = [])).push(all[k]);
      });
      var result = {};
      (names || []).forEach(function (name) {
        var hits = byName[norm(name)];
        if (!hits) { result[name] = null; return; }
        var merged = { name: name, games: 0, with: { w: 0, l: 0, u: 0 }, against: { w: 0, l: 0, u: 0 }, last: 0, ambiguous: hits.filter(function (h) { return h.account_id; }).length > 1 };
        hits.forEach(function (h) {
          merged.games += h.games;
          merged.last = Math.max(merged.last, h.last);
          ["with", "against"].forEach(function (s) {
            merged[s].w += h[s].w; merged[s].l += h[s].l; merged[s].u += h[s].u;
          });
        });
        result[name] = merged;
      });
      return result;
    }

    function hasMatch(id) {
      var m = db.matches[String(id)];
      return m ? m.src : null;
    }

    function top(n) {
      var all = aggregate();
      return Object.keys(all).map(function (k) { return all[k]; })
        .sort(function (a, b) { return b.games - a.games || b.last - a.last; })
        .slice(0, n || 20);
    }

    function stats() {
      return { matches: Object.keys(db.matches).length, players: Object.keys(aggregate()).length, me: db.me };
    }

    function exportDb() {
      return db;
    }

    function importDb(data) {
      if (!data || data.v !== 1 || typeof data.matches !== "object") return { ok: false, error: "bad export" };
      Object.keys(data.matches).forEach(function (id) {
        var cur = db.matches[id];
        var inc = data.matches[id];
        if (!cur || (cur.src !== "ranked" && inc.src === "ranked")) db.matches[id] = inc;
      });
      Object.keys(data.names || {}).forEach(function (a) { if (!db.names[a]) db.names[a] = data.names[a]; });
      if (!db.me && data.me) db.me = data.me;
      save();
      return { ok: true, matches: Object.keys(db.matches).length };
    }

    function setMe(me) {
      db.me = { account_id: me.account_id || null, name: me.name || null };
      save();
      return { ok: true };
    }

    var ops = {
      ping: function () { return { ok: true }; },
      recordMatch: recordMatch,
      lookupNames: lookupNames,
      hasMatch: hasMatch,
      top: top,
      stats: stats,
      export: exportDb,
      import: importDb,
      setMe: setMe,
    };

    return {
      call: function (op, arg) {
        if (!ops[op]) return { ok: false, error: "unknown op " + op };
        return ops[op](arg);
      },
      recordMatch: recordMatch,
      lookupNames: lookupNames,
      hasMatch: hasMatch,
      top: top,
      stats: stats,
      exportDb: exportDb,
      importDb: importDb,
      playerKey: playerKey,
    };
  }

  var api = { create: create, KEY: KEY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TrackerCore = api;
})(this);
