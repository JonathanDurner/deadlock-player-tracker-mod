// Deadlock Player Tracker: end-of-match recording.
// The build appends this to two stock scripts (keeping Valve's code intact):
//  * post_game/citadel_db_post_game_progress_ranked.vts: the engine calls
//    Ranked_AnimateProgressScreen(json) / Ranked_ShowScreenNoAnimation(json) with
//    match_id, winning_team, local_player and all_players[{account_id, hero_id, team}].
//    We wrap those, pair account ids with names from the scoreboard, and record.
//  * post_game/citadel_db_page_post_game_new.vts: fallback for matches with no
//    ranked screen. Reads names, teams and the match id from the scoreboard.
(function () {
  var ctx = $.GetContextPanel();
  var bridge = null;
  var IS_RANKED_CTX = typeof Ranked_AnimateProgressScreen === "function";

  function getBridge() {
    if (!bridge) bridge = new DPT.Bridge(ctx, IS_RANKED_CTX ? "ranked" : "page");
    return bridge;
  }

  function postGamePage() {
    var p = ctx;
    while (p) {
      if (p.paneltype === "CitadelPostGameNew") return p;
      p = p.GetParent();
    }
    return DPT.rootOf(ctx).FindChildTraverse("ScreensCarousel");
  }

  // Player rows exist in two places on the post-game page; the scoreboard tab may
  // not be built until it is shown, so read whichever has names:
  //   scoreboard:   #Scoreboard -> #Team1/#Team2 -> #TeamPlayers -> .Player (#PlayerName, #HeroName)
  //   team screens: #Team1Screen/#Team2Screen -> #TeamPlayers -> .Player (#PlayerName, Label.HeroName)
  // Team1 is lobby team 0 (Amber), Team2 is lobby team 1 (Sapphire).
  function rowsFrom(container, team) {
    var rows = [];
    var players = DPT.valid(container) ? container.FindChildTraverse("TeamPlayers") : null;
    if (!DPT.valid(players)) return rows;
    players.Children().forEach(function (row) {
      var nameP = row.FindChildTraverse("PlayerName");
      var heroP = row.FindChildTraverse("HeroName");
      if (!DPT.valid(heroP)) {
        var byClass = row.FindChildrenWithClassTraverse("HeroName");
        heroP = byClass.length ? byClass[0] : null;
      }
      var localP = row.FindChildTraverse("LocalPlayerIdentifier");
      rows.push({
        team: team,
        name: DPT.valid(nameP) ? String(nameP.text || "").trim() : "",
        hero: DPT.valid(heroP) ? String(heroP.text || "").trim() : "",
        account: DPT.valid(nameP) ? DPT.accountIdOf(nameP) : null,
        local: DPT.valid(localP) ? !!(localP.visible && localP.actuallayoutwidth > 0) : false,
        panel: row,
      });
    });
    return rows;
  }

  function playerRows() {
    var page = postGamePage();
    if (!DPT.valid(page)) return { rows: [], source: "no page" };
    var board = page.FindChildTraverse("Scoreboard");
    var sources = [
      ["scoreboard", DPT.valid(board) ? [rowsFrom(board.FindChildTraverse("Team1"), 0), rowsFrom(board.FindChildTraverse("Team2"), 1)] : []],
      ["team screens", [rowsFrom(page.FindChildTraverse("Team1Screen"), 0), rowsFrom(page.FindChildTraverse("Team2Screen"), 1)]],
    ];
    var best = { rows: [], source: "none" };
    sources.forEach(function (s) {
      var rows = [].concat.apply([], s[1]);
      var named = rows.filter(function (r) { return r.name; }).length;
      if (named > best.rows.filter(function (r) { return r.name; }).length) best = { rows: rows, source: s[0] };
    });
    return best;
  }

  function scoreboardRows() {
    return playerRows().rows;
  }

  // When nothing is found, log the page structure around the player lists so the next fix is easy.
  function logRowsFailure(why) {
    DPT.log("no player rows found (" + why + ")");
    var page = postGamePage();
    if (!DPT.valid(page)) { DPT.log("post-game page panel not found from", DPT.describe(ctx)); return; }
    ["Scoreboard", "Team1Screen", "Team2Screen"].forEach(function (id) {
      var p = page.FindChildTraverse(id);
      DPT.log("#" + id + ": " + (DPT.valid(p) ? "found" : "missing"));
      if (DPT.valid(p) && DPT.DEBUG) DPT.dumpTree(p, 6, function (x) { return !!x.id || x.paneltype === "Label" || x.paneltype === "CitadelUserName"; });
    });
  }

  function matchIdFromPage() {
    var page = postGamePage();
    var label = page && page.FindChildTraverse("MatchID");
    if (!DPT.valid(label)) return null;
    var m = String(label.text || "").match(/\d{5,}/);
    return m ? m[0] : null;
  }

  // Localised hero name for a hero id, using the same formatter as the scoreboard.
  var heroLabel = null;
  function heroName(heroId) {
    try {
      if (!DPT.valid(heroLabel)) {
        heroLabel = $.CreatePanel("Label", ctx, "DPTHeroName", { text: "{g:citadel_hero_name:hero_id}" });
        heroLabel.visible = false;
      }
      heroLabel.SetDialogVariableInt("hero_id", heroId);
      return String(heroLabel.text || "").trim();
    } catch (e) {
      return "";
    }
  }

  // ---- Ranked context: full data from the engine ---------------------------
  var seenMatches = {};

  function onRankedData(json, attempt) {
    var data;
    try { data = JSON.parse(json); } catch (e) { DPT.log("could not parse progress data"); return; }
    if (!data || !data.all_players || !data.match_id || data.match_id === "0") {
      DPT.debug("progress data without players", Object.keys(data || {}).join(","));
      return;
    }
    if (seenMatches[data.match_id]) return;

    var rows = scoreboardRows();
    var named = rows.filter(function (r) { return r.name; });
    if (named.length < data.all_players.length && (attempt || 0) < 20) {
      // Player lists still loading: try again shortly.
      $.Schedule(1.0, function () { onRankedData(json, (attempt || 0) + 1); });
      return;
    }
    seenMatches[data.match_id] = true;
    // Still record (Steam ids are what count), but say why names are missing.
    if (!named.length) logRowsFailure("ranked match " + data.match_id);

    if (DPT.DEBUG) {
      DPT.log("ranked progress data keys:", Object.keys(data).join(","));
      DPT.log("all_players:", data.all_players.map(function (p) { return p.account_id + "/" + p.hero_id + "/t" + p.team; }).join(" "));
      DPT.log("scoreboard rows:", rows.map(function (r) { return r.name + "/" + r.hero + "/t" + r.team + (r.account ? "/acct" + r.account.value + "(via " + r.account.how + ")" : "") + (r.local ? "/LOCAL" : ""); }).join(" | "));
    }

    var players = data.all_players.map(function (p) {
      var name = null;
      // 1) the name panel exposes the account id directly
      var byAcct = rows.filter(function (r) { return r.account && r.account.value === String(p.account_id); });
      if (byAcct.length) name = byAcct[0].name;
      // 2) otherwise match on hero (one of each hero per match) within the same team
      if (!name) {
        var hn = heroName(p.hero_id);
        var byHero = rows.filter(function (r) { return hn && r.hero === hn && r.team === p.team; });
        if (!byHero.length) byHero = rows.filter(function (r) { return hn && r.hero === hn; });
        if (byHero.length) name = byHero[0].name;
      }
      return { account_id: String(p.account_id), hero_id: p.hero_id, team: p.team, name: name || null };
    });
    var lp = data.local_player || {};
    var me = { account_id: lp.account_id ? String(lp.account_id) : null, team: lp.team, name: null };
    players.forEach(function (p) { if (p.account_id === me.account_id) me.name = p.name; });

    var match = {
      match_id: String(data.match_id),
      source: "ranked",
      winning_team: data.winning_team,
      me: me,
      players: players,
    };
    var unnamed = players.filter(function (p) { return !p.name; }).length;
    getBridge().call("recordMatch", match, function (res) {
      DPT.log("recorded match " + match.match_id + " (" + players.length + " players, " + unnamed + " without name):", res);
    });
  }

  function wrap(fnName) {
    var orig = eval(fnName);
    var wrapped = function (progressDataString) {
      try { onRankedData(progressDataString, 0); } catch (e) { DPT.log("record error", String(e && e.stack || e)); }
      return orig.apply(this, arguments);
    };
    // Top-level function declarations are globals of this context; C++ looks them up by name.
    eval(fnName + " = wrapped");
  }

  // ---- Page context: names-only fallback ------------------------------------
  var lastPageMatch = null;

  function pageFallback(matchId, attempt) {
    attempt = attempt || 0;
    var found = playerRows();
    var rows = found.rows.filter(function (r) { return r.name; });
    if (rows.length < 2) {
      // The page builds its player lists asynchronously; keep trying for ~30 s.
      if (attempt < 15 && lastPageMatch === matchId) {
        $.Schedule(2.0, function () { pageFallback(matchId, attempt + 1); });
      } else {
        logRowsFailure("match " + matchId + ", " + found.rows.length + " rows without names");
      }
      return;
    }
    DPT.debug("player rows for " + matchId + " from " + found.source + ": " + rows.length);
    getBridge().call("hasMatch", matchId, function (src) {
      if (src === "ranked") { DPT.debug("match " + matchId + " already recorded with ids"); return; }
      var local = rows.filter(function (r) { return r.local; })[0];
      if (DPT.DEBUG) {
        var page = postGamePage();
        DPT.log("page fallback for " + matchId + "; page classes:", page && page.GetClasses ? page.GetClasses().join(".") : "?");
        DPT.log("rows:", rows.map(function (r) { return r.name + "/t" + r.team + (r.local ? "/LOCAL" : "") + (r.account ? "/acct" + r.account.value : ""); }).join(" | "));
      }
      var match = {
        match_id: matchId,
        source: "names",
        winning_team: null,
        me: local ? { name: local.name, team: local.team, account_id: local.account ? local.account.value : null } : {},
        players: rows.map(function (r) { return { account_id: r.account ? r.account.value : null, name: r.name, team: r.team, hero_id: null }; }),
      };
      getBridge().call("recordMatch", match, function (res) {
        DPT.log("recorded match " + matchId + " by names:", res);
      });
    });
  }

  function watchPage() {
    try {
      var id = matchIdFromPage();
      if (id && id !== lastPageMatch) {
        lastPageMatch = id;
        DPT.debug("post-game page shows match " + id);
        // Give the ranked screen time to record with ids first.
        $.Schedule(15.0, function () { if (lastPageMatch === id) pageFallback(id); });
      }
    } catch (e) {
      DPT.log("page watch error", String(e && e.stack || e));
    }
    $.Schedule(2.0, watchPage);
  }

  if (IS_RANKED_CTX) {
    DPT.log("post-game ranked hook loaded");
    wrap("Ranked_AnimateProgressScreen");
    wrap("Ranked_ShowScreenNoAnimation");
  } else {
    DPT.log("post-game page hook loaded");
    if (DPT.DEBUG) DPT.probeGlobals();
    $.Schedule(2.0, watchPage);
  }
})();
