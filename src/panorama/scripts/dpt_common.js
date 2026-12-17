// Deadlock Player Tracker: shared Panorama code (bridge to the storage page, logging, probes).
// The build prepends this to each entry script; every Panorama layout has its own JS context.
"use strict";

var DPT = (function () {
  var STORAGE_URL = "__DPT_STORAGE_URL__"; // replaced by tools/build.mjs
  var DEBUG = __DPT_DEBUG__;
  var TIMEOUT = 8.0; // seconds per request

  function log() {
    $.Msg("[DPT] " + Array.prototype.slice.call(arguments).map(function (a) {
      return typeof a === "string" ? a : JSON.stringify(a);
    }).join(" "));
  }
  function debug() {
    if (DEBUG) log.apply(null, arguments);
  }

  function valid(p) {
    try { return !!p && p.IsValid(); } catch (e) { return false; }
  }

  // Walk up to the root of this context's panel tree.
  function rootOf(panel) {
    var p = panel;
    while (p && p.GetParent && p.GetParent()) p = p.GetParent();
    return p;
  }

  // ---- Bridge: hidden CitadelHTMLPanel running web/storage.html ------------
  function Bridge(parent, tag) {
    this.tag = tag;
    this.seq = 0;
    this.queue = [];
    this.active = null;
    this.ready = false;
    this.onReady = [];
    this.parent = parent;
    this._create();
  }

  Bridge.prototype._create = function () {
    var self = this;
    var p = $.CreatePanel("CitadelHTMLPanel", this.parent, "DPTStorage_" + this.tag);
    this.panel = p;
    p.hittest = false;
    p.hittestchildren = false;
    p.style.width = "4px";
    p.style.height = "4px";
    p.style.opacity = "0.01";
    p.style.position = "0px 0px 0px";

    $.RegisterEventHandler("HTMLTitle", p, function () {
      // Handler argument order is not documented: take the string that looks like ours.
      for (var i = arguments.length - 1; i >= 0; i--) {
        var a = arguments[i];
        if (typeof a === "string" && a.indexOf("DPT|") === 0) return self._onTitle(a);
      }
      debug("HTMLTitle with unexpected args", Array.prototype.slice.call(arguments).map(String));
    });
    $.RegisterEventHandler("HTMLLoadPage", p, function () { debug("storage page loaded", self.tag); });
    this._navigate(STORAGE_URL);
    $.Schedule(TIMEOUT, function () {
      if (!self.ready) log("storage page did not answer after " + TIMEOUT + "s (" + STORAGE_URL + "). Is the mod installed with tools/install.mjs?");
    });
  };

  Bridge.prototype._navigate = function (url) {
    var p = this.panel;
    if (typeof p.SetURL === "function") p.SetURL(url);
    else if (typeof p.Navigate === "function") p.Navigate(url);
    else if (typeof p.LoadURL === "function") p.LoadURL(url);
    else log("CitadelHTMLPanel has no SetURL/Navigate/LoadURL; methods:", Object.keys(Object.getPrototypeOf(p) || {}).join(","));
  };

  Bridge.prototype._onTitle = function (title) {
    // DPT|<seq>|<chunk>|<chunks>|<text>
    var parts = title.split("|");
    var seq = parts[1], i = Number(parts[2]), n = Number(parts[3]);
    var text = parts.slice(4).join("|");
    if (seq === "ready") {
      if (!this.ready) {
        this.ready = true;
        debug("storage ready", this.tag, text);
        var cbs = this.onReady; this.onReady = [];
        cbs.forEach(function (cb) { cb(); });
        this._pump();
      }
      return;
    }
    if (seq === "fatal") { log("storage page error", text); return; }
    var job = this.active;
    if (!job || String(job.seq) !== seq || job.chunks[i] !== undefined) return;
    job.chunks[i] = text;
    job.total = n;
    for (var k = 0; k < n; k++) {
      if (job.chunks[k] === undefined) return this._send({ op: "chunk", a: { seq: job.seq, i: k } }, "c");
    }
    this.active = null;
    var value = null;
    try { value = JSON.parse(job.chunks.join("")); } catch (e) { log("bad reply", e); }
    job.cb && job.cb(value);
    this._pump();
  };

  Bridge.prototype._send = function (req, suffix) {
    var base = STORAGE_URL.split("#")[0];
    this._navigate(base + "#" + this.active.seq + (suffix || "") + "_" + (++this.seq) + "|" + encodeURIComponent(JSON.stringify(req)));
  };

  Bridge.prototype._pump = function () {
    var self = this;
    if (!this.ready || this.active || !this.queue.length) return;
    var job = this.queue.shift();
    job.seq = "r" + (++this.seq);
    job.chunks = [];
    this.active = job;
    // The page echoes the part of the hash before "|" as <seq>; keep it equal to job.seq.
    this._navigate(STORAGE_URL.split("#")[0] + "#" + job.seq + "|" + encodeURIComponent(JSON.stringify({ op: job.op, a: job.arg })));
    $.Schedule(TIMEOUT, function () {
      if (self.active === job) {
        log("request timed out", job.op);
        self.active = null;
        job.cb && job.cb(null);
        self._pump();
      }
    });
  };

  Bridge.prototype.call = function (op, arg, cb) {
    this.queue.push({ op: op, arg: arg, cb: cb });
    this._pump();
  };

  Bridge.prototype.whenReady = function (cb) {
    if (this.ready) cb(); else this.onReady.push(cb);
  };

  // ---- Probes: log what the game exposes, to confirm untested APIs ---------
  function describe(p) {
    var s = p.paneltype + (p.id ? "#" + p.id : "");
    try {
      var cls = p.GetClasses ? p.GetClasses() : null;
      if (cls && cls.length) s += "." + cls.join(".");
    } catch (e) { /* ignore */ }
    if (p.text !== undefined && p.text !== "") s += ' "' + String(p.text).slice(0, 40) + '"';
    return s;
  }

  function dumpTree(panel, maxDepth, filter) {
    var lines = [];
    (function walk(p, depth) {
      if (!valid(p) || depth > maxDepth || lines.length > 400) return;
      if (!filter || filter(p)) lines.push(new Array(depth + 1).join("  ") + describe(p));
      var kids = p.Children ? p.Children() : [];
      for (var i = 0; i < kids.length; i++) walk(kids[i], depth + 1);
    })(panel, 0);
    lines.forEach(function (l) { log("tree", l); });
  }

  // Try every way we know of to get an account id out of a CitadelUserName / avatar panel.
  function accountIdOf(p) {
    var tries = [
      function () { return p.accountid; },
      function () { return p.GetAttributeString("accountid", ""); },
      function () { return p.GetAttributeInt("accountid", 0); },
      function () { return p.steamid; },
      function () { return p.GetAttributeString("steamid", ""); },
    ];
    for (var i = 0; i < tries.length; i++) {
      try {
        var v = tries[i]();
        if (v && String(v) !== "0" && String(v) !== "local") return { value: String(v), how: i };
      } catch (e) { /* not available */ }
    }
    return null;
  }

  function probeGlobals() {
    var names = ["Game", "Players", "Entities", "GameUI", "GameEvents", "CustomNetTables", "SteamUtils", "MyPersonaAPI", "LobbyAPI", "MatchStatsAPI"];
    var found = names.filter(function (n) { try { return typeof eval(n) !== "undefined"; } catch (e) { return false; } });
    log("globals present:", found.join(",") || "(none)");
    log("$ functions:", Object.keys($).filter(function (k) { return typeof $[k] === "function"; }).join(","));
    try { log("$.persistentStorage:", typeof $.persistentStorage); } catch (e) { /* ignore */ }
  }

  return {
    log: log,
    debug: debug,
    DEBUG: DEBUG,
    valid: valid,
    rootOf: rootOf,
    Bridge: Bridge,
    dumpTree: dumpTree,
    describe: describe,
    accountIdOf: accountIdOf,
    probeGlobals: probeGlobals,
  };
})();
