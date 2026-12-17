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
  var FORGET_KEY = "acacia_team_forget";      // set when "Remember me" was unticked
  var LIVE_COOKIE = "acacia_team_live=1";     // browser drops it when it closes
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

  /* ---------- landing page + login (same as Acacia Books) ---------- */
  var BOOKS_URL = "https://acacia-books.vercel.app/";
  var landingEl = null, landingLoaded = false, landingHtml = null;

  function openBooks() { try { W.open(BOOKS_URL, "_blank", "noopener"); } catch (e) {} }

  function ensureLanding() {
    if (landingEl) return landingEl;
    landingEl = document.createElement("div");
    landingEl.id = "acaciaLanding";
    landingEl.setAttribute("style", "position:fixed;inset:0;z-index:40;display:none;background:#fff");
    document.body.appendChild(landingEl);
    return landingEl;
  }
  W.acaciaShowLanding = function () {
    var el = ensureLanding();
    if (!landingLoaded) {
      landingLoaded = true;
      var f = document.createElement("iframe");
      f.title = "Acacia home";
      f.setAttribute("style", "width:100%;height:100%;border:0;display:block");
      el.appendChild(f);
      fetch("landing.html").then(function (r) { return r.text(); }).then(function (t) {
        // tell the landing page it is hosted by another app (links to other apps open in a new tab)
        landingHtml = t.replace("<head>", "<head><script>window.__acxApp=\"team\"<\/script>");
        f.srcdoc = landingHtml;
      }).catch(function () { landingLoaded = false; });
    }
    el.style.display = "block";
    try { var w = el.querySelector("iframe").contentWindow; if (w && w.refreshSignInLabel) w.refreshSignInLabel(); } catch (e) {}
  };
  W.acaciaHideLanding = function () { if (landingEl) landingEl.style.display = "none"; };
  W.acaciaGoHome = W.acaciaShowLanding;

  function refreshLandingLabel() {
    try { var w = landingEl && landingEl.querySelector("iframe").contentWindow; if (w && w.refreshSignInLabel) w.refreshSignInLabel(); } catch (e) {}
  }

  function ensureLoginModal() {
    if (document.getElementById("loginModal")) return;
    var m = document.createElement("div");
    m.id = "loginModal";
    m.className = "fixed inset-0 bg-black bg-opacity-50 hidden items-center justify-center z-50";
    m.setAttribute("style", "z-index:50");
    m.innerHTML =
      '<style>#loginModal{padding:16px;overflow:auto}#loginModal *{box-sizing:border-box}.al-card{position:relative;display:flex;width:100%;max-width:820px;min-height:420px;margin:auto;background:#fff;color:#111827;border-radius:16px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:Cambria,\'Noto Serif\',Georgia,serif;text-align:left}.al-side{position:relative;overflow:hidden;flex:0 0 47%;background:#2563eb;color:#fff;padding:44px 32px}.al-side>*{position:relative;z-index:1}.al-side:before,.al-side:after{content:"";position:absolute;border-radius:50%;background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.5),rgba(255,255,255,.1) 45%,rgba(30,64,175,.35))}.al-side:before{width:230px;height:230px;left:-90px;bottom:-110px}.al-side:after{width:170px;height:170px;right:-30px;bottom:30px}.al-brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px}.al-brand img{width:28px;height:28px;border-radius:6px;background:#fff}.al-side h3{font:700 30px/1.2 Cambria,\'Noto Serif\',Georgia,serif;margin:64px 0 12px}.al-side strong{display:block;font-size:14px;margin-bottom:10px}.al-side p{font-size:12px;line-height:1.8;max-width:260px;margin:0;opacity:.9}.al-main{flex:1;min-width:0;padding:52px 36px 32px}.al-main h2{font:700 14px/1.4 Cambria,\'Noto Serif\',Georgia,serif;margin:0 0 16px;color:#111827}.al-main input{display:block;width:100%;height:38px;margin:0 0 12px;padding:0 9px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;color:#111827;font:14px Cambria,\'Noto Serif\',Georgia,serif}.al-main input:focus{outline:2px solid #2563eb;outline-offset:-1px}.al-main .al-remember{display:flex;align-items:center;gap:8px;margin:0 0 14px;font-size:12px;cursor:pointer}.al-main .al-remember input{width:16px;height:16px;margin:0;accent-color:#2563eb}.al-btn{display:block;width:100%;height:36px;margin:0 0 12px;border:0;border-radius:6px;background:#2563eb;color:#fff;font:14px Cambria,\'Noto Serif\',Georgia,serif;cursor:pointer}.al-btn:hover{background:#1d4ed8}.al-btn:disabled{opacity:.7;cursor:default}.al-main a{color:#1e40af;font-size:14px;text-decoration:none}.al-main a:hover{text-decoration:underline}.al-links{display:flex;flex-direction:row-reverse;justify-content:space-between;margin:0}#loginErr{color:#dc2626;font-size:13px;margin:0 0 8px}#loginErr:empty{display:none}#resetForm p{font-size:14px;margin:0 0 12px}#loginClose{position:absolute;top:10px;right:12px;border:0;background:none;color:#9ca3af;font-size:26px;line-height:1;cursor:pointer}@media (max-width:640px){.al-card{flex-direction:column;max-width:400px;min-height:0}.al-side{flex:none;padding:20px 24px}.al-side h3{margin:16px 0 4px;font-size:24px}.al-side strong{margin:0}.al-side p{display:none}.al-side:before,.al-side:after{display:none}.al-main{padding:24px}#loginClose{color:#fff}}</style>' +
      '<div class="al-card" role="dialog" aria-modal="true" aria-labelledby="loginTitle">' +
      '<div class="al-side">' +
      '<div class="al-brand"><img src="apple-touch-icon.png" alt=""><span>Acacia Team</span></div>' +
      '<h3>Welcome back</h3>' +
      '<strong>Your whole team, in one place</strong>' +
      '<p>Team performance and revenue stay where you left them. Sign in and carry on.</p>' +
      '</div>' +
      '<div class="al-main">' +
      '<h2 id="loginTitle">Login</h2>' +
      '<div id="loginForm">' +
      '<input autocomplete="email" id="loginEmail" placeholder="Email" aria-label="Email" type="email">' +
      '<input autocomplete="organization" id="loginCompanyId" placeholder="Company Name" aria-label="Company Name">' +
      '<input autocomplete="current-password" id="loginPass" placeholder="Password" aria-label="Password" type="password">' +
      '<label class="al-remember"><input type="checkbox" id="loginRemember" checked> Remember me</label>' +
      '<p id="loginErr" role="alert"></p>' +
      '<button type="button" id="loginGo" class="al-btn">Login</button>' +
      '<p class="al-links"><a href="#" id="loginCreateLink" style="display:none">Create account</a><a href="#" id="loginForgot" style="margin-right:auto">Forgot Password?</a></p>' +
      '</div>' +
      '<div id="resetForm" style="display:none">' +
      '<p>Your Acacia Team login is your Acacia Books login. Reset your password in Acacia Books, then come back here and sign in with the new password.</p>' +
      '<button type="button" id="resetOpenBooks" class="al-btn">Open Acacia Books</button>' +
      '<p><a href="#" id="resetBack">Back to Login</a></p>' +
      '</div></div>' +
      '<button type="button" id="loginClose" aria-label="Close">×</button>' +
      '</div>';
    document.body.appendChild(m);
    var $ = function (id) { return document.getElementById(id); };
    $("loginClose").onclick = function () { W.closeLogin(); };
    $("loginGo").onclick = function () { W.handleLogin(); };
    $("loginCreateLink").onclick = function (e) { e.preventDefault(); W.showRegisterForm(); };
    $("loginForgot").onclick = function (e) { e.preventDefault(); W.showResetForm(); };
    $("resetBack").onclick = function (e) { e.preventDefault(); W.hideResetForm(); };
    $("resetOpenBooks").onclick = openBooks;
    ["loginEmail", "loginCompanyId", "loginPass"].forEach(function (id) {
      $(id).addEventListener("keydown", function (e) { if (e.key === "Enter") W.handleLogin(); });
    });
  }

  W.openLogin = function (message) {
    ensureLoginModal();
    var $ = function (id) { return document.getElementById(id); };
    var link = $("loginCreateLink");
    if (link) link.style.display = W.__acxAllowCreate ? "" : "none";
    W.__acxAllowCreate = false;
    $("loginForm").style.display = "";
    $("resetForm").style.display = "none";
    $("loginTitle").textContent = "Login";
    $("loginErr").textContent = typeof message === "string" ? message : "";
    var last = {};
    try { last = JSON.parse(lsGet(USER_KEY) || "{}") || {}; } catch (e) {}
    if (!$("loginEmail").value) $("loginEmail").value = last.email || "";
    if (!$("loginCompanyId").value) $("loginCompanyId").value = last.companyName || "";
    var m = $("loginModal");
    m.classList.remove("hidden"); m.classList.add("flex");
  };
  W.closeLogin = function () {
    var m = document.getElementById("loginModal");
    if (m) { m.classList.add("hidden"); m.classList.remove("flex"); }
  };
  W.showRegisterForm = function () { openBooks(); };   // accounts and companies are created in Acacia Books
  W.choosePlan = function () { openBooks(); };
  W.showResetForm = function () {
    document.getElementById("loginForm").style.display = "none";
    document.getElementById("resetForm").style.display = "";
    document.getElementById("loginTitle").textContent = "Reset Password";
  };
  W.hideResetForm = function () {
    document.getElementById("resetForm").style.display = "none";
    document.getElementById("loginForm").style.display = "";
    document.getElementById("loginTitle").textContent = "Login";
  };

  W.handleLogin = async function () {
    var $ = function (id) { return document.getElementById(id); };
    var email = ($("loginEmail").value || "").trim().toLowerCase();
    var pass = ($("loginPass").value || "").trim();
    var company = ($("loginCompanyId").value || "").trim();
    var err = $("loginErr"), go = $("loginGo");
    err.textContent = "";
    if (!email) { err.textContent = "❌ Enter your email"; return; }
    if (!company) { err.textContent = "❌ Enter your company name"; return; }
    go.disabled = true; go.textContent = "Signing in…";
    var res = await login(company, email, pass);
    go.disabled = false; go.textContent = "Login";
    if (!res.ok) { err.textContent = res.error; return; }
    // unticked "Remember me": the sign-in lasts only until the browser is closed
    if ($("loginRemember").checked) lsDel(FORGET_KEY);
    else { lsSet(FORGET_KEY, "1"); document.cookie = LIVE_COOKIE + "; path=/; SameSite=Lax"; }
    $("loginPass").value = "";
    W.closeLogin();
    W.acaciaHideLanding();
    afterLogin();
  };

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
      if (!Array.isArray(rows) || !rows.length) return { ok: false, error: "❌ Invalid email, company name or password" };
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
      lsSet("loggedInUser", JSON.stringify(user));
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
      ["reps", "deals", "contacts", "companies", "tasks", "events", "sequences", "notifications", "teams"].forEach(function (k) {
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

  // Employees saved in Acacia Books (company_state key "employees"). Only name, role, department and email are read.
  async function fetchEmployees() {
    if (!user) return [];
    var r = await fetch(BASE + "company_state?company_id=eq." + encodeURIComponent(user.companyId) +
      "&key=eq.employees&select=value", { headers: headers() });
    if (authFailed(r)) throw { auth: true };
    if (!r.ok) throw new Error("HTTP " + r.status);
    var rows = await r.json();
    var v = rows && rows[0] ? rows[0].value : null;
    for (var n = 0; typeof v === "string" && n < 4; n++) { try { v = JSON.parse(v); } catch (e) { v = null; } }
    if (!Array.isArray(v)) return [];
    return v.filter(function (e) { return e && e.name; }).map(function (e) {
      return {
        key: String(e.id || e.email || e.name),
        name: String(e.name),
        position: String(e.position || ""),
        department: String(e.department || ""),
        email: String(e.email || "")
      };
    });
  }

  // Books default (base) currency and exchange rates, read the same way Books does:
  // base = appBaseCurrency (or orgInfo.baseCurrency, else KES); rates = Books' built-in table + the company's saved exchangeRates.
  var DEFAULT_RATES = { USD: 129, EUR: 140, GBP: 163, JPY: 0.86, AUD: 84, CAD: 94, CHF: 145, CNY: 17.8, INR: 1.52, NZD: 77, SGD: 96, ZAR: 7.2, KRW: 0.093, MXN: 7.1, BRL: 23.5, RUB: 1.4, TRY: 3.9, NOK: 12.2, SEK: 12.4, DKK: 18.8, SAR: 34.4, AED: 35.1, HKD: 16.6, UGX: 0.035, TZS: 0.05, RWF: 0.095, ETB: 1.05, NGN: 0.085, GHS: 8.6, EGP: 2.6, QAR: 35.4, KWD: 420, BHD: 342, OMR: 335, ZMW: 4.8 };
  function loose(v) { for (var n = 0; typeof v === "string" && n < 4; n++) { try { v = JSON.parse(v); } catch (e) { break; } } return v; }
  function normCur(c) { c = String(c || "KES").replace(/^"|"$/g, "").trim().toUpperCase(); return (c === "KSH" || c === "KSHS" || !c) ? "KES" : c; }

  async function fetchCurrency() {
    if (!user) return { base: "KES", rates: { KES: 1 }, list: ["KES"] };
    var r = await fetch(BASE + "company_state?company_id=eq." + encodeURIComponent(user.companyId) +
      "&key=in.(appBaseCurrency,orgInfo,exchangeRates,acxExtraCurrencies)&select=key,value", { headers: headers() });
    if (authFailed(r)) throw { auth: true };
    if (!r.ok) throw new Error("HTTP " + r.status);
    var rows = await r.json(), got = {};
    (Array.isArray(rows) ? rows : []).forEach(function (row) { got[row.key] = loose(row.value); });
    var org = got.orgInfo && typeof got.orgInfo === "object" && !Array.isArray(got.orgInfo) ? got.orgInfo : {};
    var base = normCur(got.appBaseCurrency || org.baseCurrency || "KES");
    var stored = got.exchangeRates && typeof got.exchangeRates === "object" && !Array.isArray(got.exchangeRates) ? got.exchangeRates : {};
    // Books keeps each rate as "1 unit of that currency = this many units of the base currency"
    var all = {}, rates = {};
    Object.keys(DEFAULT_RATES).forEach(function (k) { all[k] = DEFAULT_RATES[k]; });
    all.KES = 1;
    var perBase = all[base] || 1;
    Object.keys(all).forEach(function (k) { rates[k] = all[k] / perBase; });   // only until Books has its own rate
    Object.keys(stored).forEach(function (k) { var v = Number(stored[k]); if (v > 0 && isFinite(v)) rates[normCur(k)] = v; });
    rates[base] = 1;
    // the same currencies Books offers: base, KES, the main four and any the company added
    var list = [base, "KES", "USD", "EUR", "GBP", "CNY"];
    (Array.isArray(got.acxExtraCurrencies) ? got.acxExtraCurrencies : []).forEach(function (c) { if (c && c.code) list.push(normCur(c.code)); });
    list = list.filter(function (c, i) { return list.indexOf(c) === i && rates[c] > 0; });
    return { base: base, rates: rates, list: list };
  }

  // Invoices saved in Acacia Books (company_state key "invoices"), with the customer's own currency kept AND
  // a copy converted to the Books default currency (the way Books does it: an invoice in the base currency is
  // taken as is; any other currency is multiplied by the invoice's own exchange rate, or by the current Books
  // rate when it has none). Every sent/approved invoice is returned (a sales person is no longer required),
  // so Team can show invoice details in Deals Pipeline and the companies that bought in Companies.
  async function fetchCompanyKey(key) {
    var r = await fetch(BASE + "company_state?company_id=eq." + encodeURIComponent(user.companyId) +
      "&key=eq." + key + "&select=value", { headers: headers() });
    if (authFailed(r)) throw { auth: true };
    if (!r.ok) throw new Error("HTTP " + r.status);
    var rows = await r.json();
    var v = rows && rows[0] ? rows[0].value : null;
    for (var n = 0; typeof v === "string" && n < 4; n++) { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return Array.isArray(v) ? v : [];
  }

  async function fetchInvoices() {
    if (!user) return [];
    var cur = await fetchCurrency();
    var list = await fetchCompanyKey("invoices");
    var customers = [];
    try { customers = await fetchCompanyKey("customers"); } catch (e) { if (e && e.auth) throw e; }
    var custByName = {}, custById = {};
    customers.forEach(function (c) {
      if (!c) return;
      if (c.name) custByName[String(c.name).trim().toLowerCase()] = c;
      if (c.id != null) custById[String(c.id)] = c;
    });
    var num = function (x) { var f = parseFloat(String(x == null ? "" : x).replace(/,/g, "")); return isFinite(f) ? f : 0; };
    var out = [];
    list.forEach(function (inv) {
      if (!inv) return;
      var status = String(inv.status || "").toLowerCase();
      if (inv.pendingApproval === true || /^(draft|pending|pending approval|rejected|cancelled|canceled|void|voided|from quote)$/.test(status)) return;
      var customerName = String(inv.customerName || inv.customer || "").trim();
      var cust = (inv.customerId != null && custById[String(inv.customerId)]) || custByName[customerName.toLowerCase()] || null;
      var code = normCur(inv.currency || (cust && cust.currency));
      var total = num(inv.total) || (num(inv.subtotal) + num(inv.vat));
      var exRate = num(inv.exchangeRate) || num(inv.currencyRate);
      var totalBase;
      if (code === cur.base) totalBase = total;
      else if (cur.base === "KES" && num(inv.totalKES) > 0) totalBase = num(inv.totalKES);   // Books already converted it
      else totalBase = total * (exRate > 0 && exRate !== 1 ? exRate : (cur.rates[code] || 1));
      var factor = total > 0 ? totalBase / total : 1;
      var paid = Math.min(total, Math.max(0, num(inv.amountPaid)));
      var isPaid = inv.paid === true || /^paid$/.test(status) || (total > 0 && paid >= total - 0.005);
      if (isPaid) paid = total;
      var names = [];
      (Array.isArray(inv.items) ? inv.items : []).forEach(function (it) {
        var n = it && (it.name || it.description || it.item || it.product || it.productName);
        if (n && names.indexOf(String(n)) < 0) names.push(String(n));
      });
      out.push({
        id: String(inv.id || inv.invoiceNumber || inv.number || out.length),
        number: String(inv.invoiceNumber || inv.number || ""),
        customer: customerName,
        customerId: inv.customerId != null ? String(inv.customerId) : "",
        date: String(inv.date || "").slice(0, 10),
        dueDate: String(inv.dueDate || "").slice(0, 10),
        netDays: num(inv.netDays),
        salesPerson: String(inv.salesPerson || ""),
        currency: code,
        baseCurrency: cur.base,
        rate: factor,
        totalOriginal: total,
        paidOriginal: paid,
        balanceOriginal: Math.max(0, total - paid),
        total: totalBase,
        paid: paid * factor,
        balance: Math.max(0, total - paid) * factor,
        isPaid: isPaid,
        status: isPaid ? "Paid" : (paid > 0 ? "Partly paid" : "Unpaid"),
        items: names.slice(0, 4),
        itemCount: Array.isArray(inv.items) ? inv.items.length : 0
      });
    });
    return out;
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
      if (dirty) { clearTimeout(pushTimer); pushTimer = setTimeout(function () { pushTimer = null; push(); }, 2500); }
    }
  }

  function schedulePush() {
    if (!user) return;
    clearTimeout(pushTimer);
    // clear the handle when it fires: a stale handle made polling think a save was still pending forever
    pushTimer = setTimeout(function () { pushTimer = null; push(); }, 800);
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
    lsDel(SESS_KEY); lsDel("loggedInUser");
    if (W.__acxTeamRoot) { try { W.__acxTeamRoot.unmount(); } catch (e) {} W.__acxTeamRoot = null; }
    W.acaciaShowLanding();
    W.openLogin(message);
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
    lsDel(STATE_KEY); lsDel(UPDATED_KEY); lsDel(COMPANY_MARK); lsDel(USER_KEY); lsDel("loggedInUser");
    W.location.reload();
  }

  W.AcxTeamSync = {
    user: function () { return user; },
    logout: logout,
    syncNow: function () { return push(); },
    employees: function () { return fetchEmployees(); },
    invoices: function () { return fetchInvoices(); },
    currency: function () { return fetchCurrency(); }
  };

  function init() {
    if (!BASE || BASE === "/rest/v1/" || !ANON) { // no Supabase config: run the app locally only
      console.warn("[AcxTeamSync] Supabase is not configured; running on this device only.");
      W.AcxTeamSync = undefined;
      mountWhenReady();
      return;
    }
    if (lsGet(FORGET_KEY) && document.cookie.indexOf(LIVE_COOKIE) < 0) {
      lsDel(FORGET_KEY); lsDel(USER_KEY); lsDel(SESS_KEY); lsDel("loggedInUser");
    }
    var saved = null;
    try { saved = JSON.parse(lsGet(USER_KEY) || "null"); } catch (e) {}
    if (saved && saved.companyId && saved.role !== undefined && sessions().length) {
      user = saved; lsSet("loggedInUser", JSON.stringify(saved)); afterLogin();
    } else {
      lsDel("loggedInUser");
      W.acaciaShowLanding();            // same landing page as Acacia Books; its Sign In opens the login
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
