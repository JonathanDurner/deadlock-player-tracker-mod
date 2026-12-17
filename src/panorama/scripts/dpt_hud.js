// Deadlock Player Tracker: in-match HUD.
// Loaded by our base_hud layout override. Reads player names from the top bar
// (#TeamFriendly / #TeamEnemy -> #PlayersContainer -> Label.PlayerName) and puts a
// small "met before" badge under each player you have played with or against.
(function () {
  var POLL = 3.0;
  var ctx = $.GetContextPanel();
  var bridge = null;
  var lastRoster = "";
  var lastResults = {};
  var probed = false;

  DPT.log("HUD script loaded");

  function topBarPlayers() {
    var out = [];
    [["TeamFriendly", "ally"], ["TeamEnemy", "enemy"]].forEach(function (t) {
      var team = ctx.FindChildTraverse(t[0]);
      if (!DPT.valid(team)) return;
      var container = team.FindChildTraverse("PlayersContainer");
      if (!DPT.valid(container)) return;
      var kids = container.Children();
      for (var i = 0; i < kids.length; i++) {
        var labels = kids[i].FindChildrenWithClassTraverse("PlayerName");
        var name = labels.length ? String(labels[0].text || "").trim() : "";
        if (name) out.push({ panel: kids[i], name: name, side: t[1] });
      }
    });
    return out;
  }

  function badgeText(r) {
    var parts = ["met " + r.games + "x"];
    var w = r.with, a = r.against;
    if (w.w + w.l + w.u) parts.push("with " + w.w + "-" + w.l);
    if (a.w + a.l + a.u) parts.push("vs " + a.w + "-" + a.l);
    return parts.join(" | ");
  }

  function setBadge(player, record) {
    var badge = player.panel.FindChildTraverse("DPTBadge");
    if (!record) {
      if (DPT.valid(badge)) badge.DeleteAsync(0);
      return;
    }
    if (!DPT.valid(badge)) {
      badge = $.CreatePanel("Label", player.panel, "DPTBadge");
      badge.hittest = false;
      badge.style.fontSize = "13px";
      badge.style.color = "#ffe08a";
      badge.style.textShadow = "0px 0px 3px 2 #000000";
      badge.style.backgroundColor = "#000000aa";
      badge.style.padding = "1px 4px";
      badge.style.horizontalAlign = "center";
      badge.style.verticalAlign = "bottom";
      badge.style.marginBottom = "-18px";
      badge.style.borderRadius = "3px";
    }
    badge.text = badgeText(record);
  }

  function refresh() {
    var players = topBarPlayers();
    if (!players.length) return;
    if (DPT.DEBUG && !probed) {
      probed = true;
      DPT.probeGlobals();
      DPT.log("top bar players:", players.map(function (p) { return p.side + ":" + p.name; }).join(", "));
      players.slice(0, 1).forEach(function (p) { DPT.dumpTree(p.panel, 4); });
    }
    var roster = players.map(function (p) { return p.side + ":" + p.name; }).sort().join(",");
    if (roster === lastRoster) {
      players.forEach(function (p) { setBadge(p, lastResults[p.name]); });
      return;
    }
    if (!bridge) bridge = new DPT.Bridge(ctx, "hud");
    bridge.call("lookupNames", players.map(function (p) { return p.name; }), function (res) {
      if (!res) return;
      lastRoster = roster;
      lastResults = res;
      var known = players.filter(function (p) { return res[p.name]; });
      DPT.log("roster: " + players.length + " players, " + known.length + " met before");
      players.forEach(function (p) { setBadge(p, res[p.name]); });
    });
  }

  function loop() {
    try {
      refresh();
    } catch (e) {
      DPT.log("HUD error", String(e && e.stack || e));
    }
    $.Schedule(POLL, loop);
  }
  $.Schedule(1.0, loop);
})();
