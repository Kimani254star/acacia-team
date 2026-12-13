/* Acacia Team Performance — Supabase sign-in + company sync.
   Same Supabase project and same login as Acacia Books (company name + email + password),
   and the same `company_state` table (one row per company_id + key). */
(function () {
  "use strict";

  var W = window;
  var BASE = String(W.__SUPA_URL__ || "").replace(/\/+$/, "") + "/rest/v1/";
  var ANON = W.__SUPA_KEY__ || "";

  var STATE_KEY = "acacia_app_state_v1";      // the app's own localStorage key (see app.js)
  var CLOUD_KEY = "team_perf_state";          // key used in company_state
  var USER_KEY = "acacia_team_user";          // signed-in user (this device)
  var COMPANY_MARK = "acacia_team_company";   // which company the local data belongs to
  var SESS_KEY = "acx_sessions";              // session tokens, same format as Books
  var UPDATED_KEY = "acacia_team_updated_at"; // last cloud version this device has seen
  var POLL_MS = 20000;

  var nativeSet = Storage.prototype.setItem;
  var nativeGet = Storage.prototype.getItem;
  var nativeRemove = Storage.prototype.removeItem;
  var lsGet = function (k) { try { return nativeGet.call(W.localStorage, k); } catch (e) { return null; } };
  var lsSet = function (k, v) { try { nativeSet.call(W.localStorage, k, v); } catch (e) {} };
  var lsDel = function (k) { try { nativeRemove.call(W.localStorage, k); } catch (e) {} };

  var user = null;          // { email, name, companyId, companyName }
  var knownUpdated = null;  // updated_at of the cloud row we last saw
  var pushTimer = null, pushing = false, dirty = false, pollTimer = null, started = false;

  /* ---------- sessions (same shape as Books) ---------- */
  function sessions() {
    try {
      var a = JSON.parse(lsGet(SESS_KEY) || "[]");
      return Array.isArray(a) ? a.filter(function (t) { return /^[0-9a-f]{64}$/.test(t); }) : [];
    } catch (e) { return []; }
  }
  function addSession(t) {
    if (!/^[0-9a-f]{64}$/.test(String(t || ""))) return;
    var a = sessions().filter(function (x) { return x !== t; });
    a.push(t);
    lsSet(SESS_KEY, JSON.stringify(a.slice(-8)));
  }
  function headers(extra) {
    var h = { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" };
    var s = sessions();
    if (s.length) h["x-acx-session"] = s.join(",");
    for (var k in (extra || {})) h[k] = extra[k];
    return h;
  }

  /* ---------- tiny status pill ---------- */
  var pill;
  function status(text, tone) {
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "acxSyncPill";
      pill.setAttribute("style", "position:fixed;left:14px;bottom:14px;z-index:60;padding:5px 11px;border-radius:999px;font:600 11px/1.2 'Plus Jakarta Sans',system-ui,sans-serif;background:#141514;color:#fff;opacity:.9;pointer-events:none;transition:opacity .3s");
      document.body.appendChild(pill);
    }
    pill.textContent = text;
    pill.style.background = tone === "err" ? "#b91c1c" : tone === "warn" ? "#b45309" : "#141514";
    pill.style.opacity = ".9";
    clearTimeout(pill._t);
    if (tone !== "err" && tone !== "warn") pill._t = setTimeout(function () { pill.style.opacity = "0"; }, 2200);
  }

  /* ---------- sign-in ---------- */
  function showLogin(message) {
    var old = document.getElementById("acxTeamLogin");
    if (old) old.remove();
    var last = {};
    try { last = JSON.parse(lsGet(USER_KEY) || "{}") || {}; } catch (e) {}
    var o = document.createElement("div");
    o.id = "acxTeamLogin";
    o.innerHTML =
      '<form class="acx-card" autocomplete="on">' +
      '<div class="acx-logo">A</div>' +
      '<h1>Acacia Team Performance</h1>' +
      '<p class="acx-sub">Sign in with your Acacia Books login</p>' +
      '<label>Company name<input id="acxCo" type="text" autocomplete="organization" required></label>' +
      '<label>Email<input id="acxEm" type="email" autocomplete="username" required></label>' +
      '<label>Password<input id="acxPw" type="password" autocomplete="current-password" required></label>' +
      '<p class="acx-err" id="acxErr"></p>' +
      '<button type="submit" id="acxGo">Sign in</button>' +
      '</form>';
    var css = document.createElement("style");
    css.textContent =
      "#acxTeamLogin{position:fixed;inset:0;z-index:100;display:grid;place-items:center;padding:16px;background:#F4F5F2;font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:#141514}" +
      "#acxTeamLogin .acx-card{width:min(400px,100%);background:#fff;border:1px solid #E6E8E5;border-radius:20px;padding:28px;box-shadow:0 12px 40px rgba(20,21,20,.08);display:flex;flex-direction:column;gap:12px}" +
      "#acxTeamLogin .acx-logo{width:40px;height:40px;border-radius:12px;background:#141514;color:#8BE0B0;display:grid;place-items:center;font-weight:700}" +
      "#acxTeamLogin h1{margin:4px 0 0;font-size:20px;font-weight:700;letter-spacing:-.01em}" +
      "#acxTeamLogin .acx-sub{margin:0 0 4px;font-size:13px;color:#6b7280}" +
      "#acxTeamLogin label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:#3f3f46}" +
      "#acxTeamLogin input{height:42px;border:1px solid #E5E7E4;border-radius:10px;padding:0 12px;font:inherit;font-size:14px;color:#141514;background:#FAFBF9;outline:none}" +
      "#acxTeamLogin input:focus{border-color:#44B684;box-shadow:0 0 0 3px rgba(139,224,176,.35)}" +
      "#acxTeamLogin button{height:44px;border:0;border-radius:10px;background:#141514;color:#fff;font:inherit;font-weight:600;font-size:14px;cursor:pointer;margin-top:4px}" +
      "#acxTeamLogin button:disabled{opacity:.6;cursor:wait}" +
      "#acxTeamLogin .acx-err{min-height:16px;margin:0;font-size:12px;color:#b91c1c}" +
      "@media (prefers-color-scheme:dark){#acxTeamLogin{background:#0F1010;color:#f4f4f5}#acxTeamLogin .acx-card{background:#181919;border-color:#27272a;box-shadow:none}#acxTeamLogin label{color:#d4d4d8}#acxTeamLogin input{background:#0F1010;border-color:#3f3f46;color:#f4f4f5}#acxTeamLogin button{background:#8BE0B0;color:#141514}#acxTeamLogin .acx-logo{background:#8BE0B0;color:#141514}#acxTeamLogin .acx-sub{color:#a1a1aa}}";
    o.appendChild(css);
    document.body.appendChild(o);

    var co = o.querySelector("#acxCo"), em = o.querySelector("#acxEm"), pw = o.querySelector("#acxPw"),
        err = o.querySelector("#acxErr"), go = o.querySelector("#acxGo");
    co.value = last.companyName || "";
    em.value = last.email || "";
    err.textContent = message || "";
    (co.value ? (em.value ? pw : em) : co).focus();

    o.querySelector("form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      err.textContent = "";
      go.disabled = true; go.textContent = "Signing in…";
      login(co.value.trim(), em.value.trim().toLowerCase(), pw.value).then(function (res) {
        go.disabled = false; go.textContent = "Sign in";
        if (res.ok) { o.remove(); afterLogin(); }
        else err.textContent = res.error;
      });
    });
  }

  async function login(company, email, password) {
    try {
      var r = await fetch(BASE + "rpc/acx_login", {
        method: "POST",
        headers: { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" },
        body: JSON.stringify({ p_email: email, p_password: password, p_company: company || null })
      });
      if (r.status === 404) return { ok: false, error: "Sign-in is not available on this server yet." };
      if (!r.ok) return { ok: false, error: "Could not sign in. Please try again." };
      var rows = await r.json();
      if (!Array.isArray(rows) || !rows.length) return { ok: false, error: "Wrong company, email or password." };
      var row = rows[0];
      rows.forEach(function (x) { if (x && x.session) addSession(x.session); });
      var d = row.data || {};
      user = {
        email: email,
        name: d.name || d.fullName || d.username || email,
        role: String(d.role || ""),
        companyId: d.companyId || row.company_id,
        companyName: d.companyName || company
      };
      lsSet(USER_KEY, JSON.stringify(user));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: "No internet connection. Check your network and try again." };
    }
  }

  /* ---------- cloud read / write (company_state) ---------- */
  function rowUrl(extra) {
    return BASE + "company_state?company_id=eq." + encodeURIComponent(user.companyId) +
      "&key=eq." + encodeURIComponent(CLOUD_KEY) + (extra || "");
  }
  function authFailed(r) { return r && (r.status === 401 || r.status === 403); }

  async function fetchRemote() {
    var r = await fetch(rowUrl("&select=value,updated_at"), { headers: headers() });
    if (authFailed(r)) throw { auth: true };
    if (!r.ok) throw new Error("HTTP " + r.status);
    var rows = await r.json();
    return rows && rows[0] ? rows[0] : null;
  }

  function nowIso() { return new Date().toISOString(); }

  // merge two workspace snapshots by id (used only when two devices saved at the same moment)
  function mergeStates(remoteStr, localStr) {
    try {
      var rm = JSON.parse(remoteStr || "{}"), lc = JSON.parse(localStr || "{}"), out = {};
      ["reps", "deals", "contacts", "companies", "tasks", "events", "sequences", "notifications"].forEach(function (k) {
        var map = {}, order = [];
        (Array.isArray(rm[k]) ? rm[k] : []).concat(Array.isArray(lc[k]) ? lc[k] : []).forEach(function (it, i) {
          var id = it && it.id != null ? "i:" + it.id : "n:" + k + i;
          if (!(id in map)) order.push(id);
          map[id] = it; // local copy (added last) wins
        });
        out[k] = order.map(function (id) { return map[id]; });
      });
      return JSON.stringify(out);
    } catch (e) { return localStr; }
  }

  async function push() {
    if (!user || pushing) { dirty = true; return; }
    pushing = true; dirty = false;
    status("Saving…");
    try {
      var value = lsGet(STATE_KEY);
      if (value == null) value = JSON.stringify({});
      var t = nowIso(), res;
      if (knownUpdated) {
        res = await fetch(rowUrl("&updated_at=eq." + encodeURIComponent(knownUpdated)), {
          method: "PATCH", headers: headers({ Prefer: "return=representation" }),
          body: JSON.stringify({ value: value, updated_at: t })
        });
      } else {
        res = await fetch(BASE + "company_state", {
          method: "POST", headers: headers({ Prefer: "return=representation" }),
          body: JSON.stringify({ company_id: user.companyId, key: CLOUD_KEY, value: value, updated_at: t })
        });
      }
      if (authFailed(res)) throw { auth: true };
      var body = res.ok ? await res.json() : null;
      if (res.ok && body && body.length) {
        knownUpdated = body[0].updated_at || t;
        lsSet(UPDATED_KEY, knownUpdated);
        status("Saved to cloud ✓");
      } else {
        // someone saved first (or the row appeared): merge and retry once
        var remote = await fetchRemote();
        if (remote) {
          var merged = mergeStates(typeof remote.value === "string" ? remote.value : JSON.stringify(remote.value), value);
          lsSet(STATE_KEY, merged);
          knownUpdated = remote.updated_at;
          dirty = true;
          W.dispatchEvent(new Event("acx-team-remote"));
        } else { knownUpdated = null; dirty = true; }
      }
    } catch (e) {
      if (e && e.auth) { status("Session expired — sign in again", "err"); return signOutToLogin("Your session expired. Please sign in again."); }
      status("Offline — saved on this device", "warn");
      dirty = true;
    } finally {
      pushing = false;
      if (dirty) { clearTimeout(pushTimer); pushTimer = setTimeout(push, 2500); }
    }
  }

  function schedulePush() {
    if (!user) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, 800);
  }

  // Watch the app's own saves (the app writes its workspace to localStorage on every change).
  Storage.prototype.setItem = function (k, v) {
    nativeSet.call(this, k, v);
    if (this === W.localStorage && k === STATE_KEY && started) schedulePush();
  };

  async function pull(initial) {
    var remote;
    try { remote = await fetchRemote(); }
    catch (e) {
      if (e && e.auth) { signOutToLogin("Your session expired. Please sign in again."); return false; }
      if (initial) status("Offline — using data saved on this device", "warn");
      return true;
    }
    if (!remote) {
      // first time for this company: upload whatever is on this device
      if (initial && lsGet(STATE_KEY)) { knownUpdated = null; push(); }
      return true;
    }
    if (remote.updated_at === knownUpdated && !initial) return true;
    var value = typeof remote.value === "string" ? remote.value : JSON.stringify(remote.value);
    if (initial || remote.updated_at !== knownUpdated) {
      lsSet(STATE_KEY, value);
      knownUpdated = remote.updated_at;
      lsSet(UPDATED_KEY, knownUpdated);
      if (!initial) { W.dispatchEvent(new Event("acx-team-remote")); status("Updated from your team"); }
    }
    return true;
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (!user || pushing || pushTimer) return;
      pull(false);
    }, POLL_MS);
    W.addEventListener("focus", function () { if (user && !pushing && !pushTimer) pull(false); });
    W.addEventListener("online", function () { if (user) { dirty = true; push(); } });
  }

  /* ---------- flow ---------- */
  function mountWhenReady() {
    if (typeof W.acxStartApp === "function") return W.acxStartApp();
    setTimeout(mountWhenReady, 30);
  }

  async function afterLogin() {
    // never show one company's data to another company on a shared device
    if (lsGet(COMPANY_MARK) && lsGet(COMPANY_MARK) !== String(user.companyId)) { lsDel(STATE_KEY); lsDel(UPDATED_KEY); }
    lsSet(COMPANY_MARK, String(user.companyId));
    knownUpdated = lsGet(UPDATED_KEY);
    status("Loading your team data…");
    var ok = await pull(true);
    if (!ok) return;
    started = true;
    startPolling();
    mountWhenReady();
    if (dirty) schedulePush();
  }

  function signOutToLogin(message) {
    started = false; clearTimeout(pushTimer); pushTimer = null; clearInterval(pollTimer);
    user = null;
    lsDel(SESS_KEY);
    if (W.__acxTeamRoot) { try { W.__acxTeamRoot.unmount(); } catch (e) {} W.__acxTeamRoot = null; }
    showLogin(message);
    return false;
  }

  function logout() {
    var toks = sessions();
    toks.forEach(function (t) {
      try {
        fetch(BASE + "rpc/acx_logout", { method: "POST", keepalive: true,
          headers: { apikey: ANON, Authorization: "Bearer " + ANON, "Content-Type": "application/json" },
          body: JSON.stringify({ p_token: t }) });
      } catch (e) {}
    });
    lsDel(STATE_KEY); lsDel(UPDATED_KEY); lsDel(COMPANY_MARK); lsDel(USER_KEY);
    W.location.reload();
  }

  W.AcxTeamSync = {
    user: function () { return user; },
    logout: logout,
    syncNow: function () { return push(); }
  };

  function init() {
    if (!BASE || BASE === "/rest/v1/" || !ANON) { // no Supabase config: run the app locally only
      console.warn("[AcxTeamSync] Supabase is not configured; running on this device only.");
      W.AcxTeamSync = undefined;
      mountWhenReady();
      return;
    }
    var saved = null;
    try { saved = JSON.parse(lsGet(USER_KEY) || "null"); } catch (e) {}
    if (saved && saved.companyId && saved.role !== undefined && sessions().length) { user = saved; afterLogin(); }
    else showLogin("");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
