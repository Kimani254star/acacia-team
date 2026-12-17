const { useState, useEffect, useMemo } = React;
const APP_STORAGE_KEY = "acacia_app_state_v1";
const FONT_STORAGE_KEY = "acacia_font_settings_v1";
const INITIAL_APP_STATE = {
  reps: [],
  deals: [],
  contacts: [],
  companies: [],
  tasks: [],
  events: [],
  sequences: [],
  notifications: [],
  teams: []
};
const PERIOD_PRESETS = [
  { key: "thisFY", label: "This financial year" },
  { key: "lastFY", label: "Last financial year" },
  { key: "ytd", label: "Year to date" },
  { key: "thisMonth", label: "This month" },
  { key: "lastMonth", label: "Last month" },
  { key: "thisQuarter", label: "This quarter" },
  { key: "lastQuarter", label: "Last quarter" },
  { key: "last30", label: "Last 30 days" },
  { key: "last90", label: "Last 90 days" },
  { key: "last12m", label: "Last 12 months" },
  { key: "thisWeek", label: "This week" },
  { key: "today", label: "Today" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom range..." }
];
const CUR = { code: "KES", sym: "KSh " };
function currencySymbol(code) {
  const c = String(code || "KES").toUpperCase();
  const map = { KES: "KSh ", USD: "$", EUR: "\u20AC", GBP: "\xA3", JPY: "\xA5", INR: "\u20B9", CNY: "CN\xA5", ZAR: "R ", NGN: "\u20A6" };
  return map[c] || c + " ";
}
function matchInvoiceToRep(inv, reps, employees) {
  const raw = String(inv.salesPerson || "").trim().toLowerCase();
  const emp = employees.find((e) => e.key.toLowerCase() === raw || (e.name || "").toLowerCase() === raw) || null;
  const wantName = (emp ? emp.name : String(inv.salesPerson || "")).trim().toLowerCase();
  const wantEmail = emp && emp.email ? emp.email.toLowerCase() : "";
  const rep = reps.find((r) => emp && r.employeeKey && r.employeeKey === emp.key) || wantEmail && reps.find((r) => (r.userEmail || "").toLowerCase() === wantEmail) || reps.find((r) => (r.name || "").trim().toLowerCase() === wantName) || null;
  return { rep, emp, label: emp ? emp.name : String(inv.salesPerson || "").trim() };
}
function fmtNum(n, dec) {
  const d = dec == null ? Math.abs(n) < 1e3 && n % 1 !== 0 ? 2 : 0 : dec;
  return Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtInvMoney(amount, code, inBase) {
  return inBase ? `${CUR.sym}${fmtNum(amount, 0)}` : `${code} ${fmtNum(amount, 2)}`;
}
function invoiceStage(inv) {
  if (inv.isPaid) return "Closed Won";
  return inv.paid > 0 ? "Negotiation" : "Proposal";
}
function invoiceOverdue(inv) {
  if (inv.isPaid) return false;
  let due = inv.dueDate;
  if (!due && inv.date && inv.netDays > 0) {
    const d = fromISODate(inv.date);
    if (d) {
      d.setDate(d.getDate() + inv.netDays);
      due = toISODate(d);
    }
  }
  return !!due && due < toISODate(/* @__PURE__ */ new Date());
}
function fmtK(k) {
  return fmtNum(Math.round((Number(k) || 0) * 1e3), 0);
}
function mergeCompaniesWithInvoices(companies, invoices) {
  const byName = {};
  invoices.forEach((inv) => {
    const name = (inv.customer || "").trim();
    if (!name) return;
    const key = name.toLowerCase();
    const c = byName[key] || (byName[key] = { name, list: [], total: 0, paid: 0, balance: 0, currencies: {} });
    c.list.push(inv);
    c.total += inv.total;
    c.paid += inv.paid;
    c.balance += inv.balance;
    const cc = c.currencies[inv.currency] || (c.currencies[inv.currency] = { code: inv.currency, original: 0, base: 0 });
    cc.original += inv.totalOriginal;
    cc.base += inv.total;
  });
  const used = {};
  const merged = companies.map((co) => {
    const hit = byName[(co.name || "").trim().toLowerCase()];
    if (!hit) return co;
    used[(co.name || "").trim().toLowerCase()] = true;
    return { ...co, fromBooks: true, invoiceList: hit.list, boughtBase: hit.total, paidBase: hit.paid, balanceBase: hit.balance, currencies: Object.values(hit.currencies) };
  });
  Object.keys(byName).forEach((key) => {
    if (used[key]) return;
    const h = byName[key];
    const totalK = h.total / 1e3;
    const collected = h.total > 0 ? Math.round(h.paid / h.total * 100) : 100;
    merged.push({
      id: `books:${key}`,
      name: h.name,
      industry: "Customer from Acacia Books",
      tier: totalK >= 1e3 ? "Enterprise" : totalK >= 250 ? "Mid-Market" : "Growth",
      health: collected,
      arrK: totalK,
      ownerId: null,
      fromBooks: true,
      invoiceList: h.list,
      boughtBase: h.total,
      paidBase: h.paid,
      balanceBase: h.balance,
      currencies: Object.values(h.currencies)
    });
  });
  return merged;
}
function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function fromISODate(str) {
  if (!str) return null;
  const parts = str.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}
function computePeriodRange(key, customFrom, customTo, now = /* @__PURE__ */ new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const y = today.getFullYear();
  const m = today.getMonth();
  const mk = (a2, b2) => ({ from: toISODate(a2), to: toISODate(b2) });
  let r;
  switch (key) {
    case "thisFY": {
      const startYear = m >= 9 ? y : y - 1;
      r = mk(new Date(startYear, 9, 1), new Date(startYear + 1, 8, 30));
      break;
    }
    case "lastFY": {
      const startYear = (m >= 9 ? y : y - 1) - 1;
      r = mk(new Date(startYear, 9, 1), new Date(startYear + 1, 8, 30));
      break;
    }
    case "ytd": {
      const startYear = m >= 9 ? y : y - 1;
      r = mk(new Date(startYear, 9, 1), today);
      break;
    }
    case "thisMonth":
      r = mk(new Date(y, m, 1), new Date(y, m + 1, 0));
      break;
    case "lastMonth":
      r = mk(new Date(y, m - 1, 1), new Date(y, m, 0));
      break;
    case "thisQuarter": {
      const qs = Math.floor(m / 3) * 3;
      r = mk(new Date(y, qs, 1), new Date(y, qs + 3, 0));
      break;
    }
    case "lastQuarter": {
      const qs = Math.floor(m / 3) * 3 - 3;
      r = mk(new Date(y, qs, 1), new Date(y, qs + 3, 0));
      break;
    }
    case "last30":
      r = mk(new Date(y, m, today.getDate() - 29), today);
      break;
    case "last90":
      r = mk(new Date(y, m, today.getDate() - 89), today);
      break;
    case "last12m":
      r = mk(new Date(y, m - 12, today.getDate() + 1), today);
      break;
    case "thisWeek": {
      const dow = (today.getDay() + 6) % 7;
      r = mk(new Date(y, m, today.getDate() - dow), new Date(y, m, today.getDate() - dow + 6));
      break;
    }
    case "today":
      r = mk(today, today);
      break;
    case "custom":
      r = { from: customFrom || "", to: customTo || "" };
      break;
    default:
      r = { from: "", to: "" };
  }
  const a = fromISODate(r.from);
  const b = fromISODate(r.to);
  let days = 365;
  if (a && b && b >= a) days = Math.round((b - a) / 864e5) + 1;
  return { from: r.from, to: r.to, days };
}
const AVATAR_GRADIENTS = [
  "from-emerald-700 to-teal-900",
  "from-slate-800 to-zinc-950",
  "from-stone-700 to-stone-900",
  "from-amber-800 to-stone-900",
  "from-cyan-800 to-slate-900",
  "from-neutral-700 to-stone-800"
];
function getInitials(name) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "AC";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function loadSavedAppState() {
  try {
    const raw = window.localStorage.getItem(APP_STORAGE_KEY);
    if (!raw) return INITIAL_APP_STATE;
    const parsed = JSON.parse(raw);
    return {
      reps: Array.isArray(parsed.reps) ? parsed.reps : [],
      deals: Array.isArray(parsed.deals) ? parsed.deals : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      sequences: Array.isArray(parsed.sequences) ? parsed.sequences : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      teams: Array.isArray(parsed.teams) ? parsed.teams : []
    };
  } catch (_err) {
    return INITIAL_APP_STATE;
  }
}
function saveAppState(state) {
  try {
    window.localStorage.setItem(APP_STORAGE_KEY, JSON.stringify(state));
  } catch (_err) {
  }
}
const FONT_CATEGORIES = ["All", "Sans", "Display", "Serif", "Mono"];
const FONT_OPTIONS = [
  {
    id: "aptos",
    name: "Aptos",
    category: "Sans",
    tag: "System font",
    cssFamily: "Aptos, 'Segoe UI', sans-serif"
  },
  {
    id: "arial",
    name: "Arial",
    category: "Sans",
    tag: "System font",
    cssFamily: "Arial, Helvetica, sans-serif"
  },
  {
    id: "arial-black",
    name: "Arial Black",
    category: "Display",
    tag: "System font",
    cssFamily: "'Arial Black', Gadget, sans-serif"
  },
  {
    id: "bahnschrift",
    name: "Bahnschrift",
    category: "Sans",
    tag: "System font",
    cssFamily: "Bahnschrift, 'Segoe UI', sans-serif"
  },
  {
    id: "baskerville",
    name: "Baskerville",
    category: "Serif",
    tag: "System font",
    cssFamily: "Baskerville, 'Baskerville Old Face', serif"
  },
  {
    id: "book-antiqua",
    name: "Book Antiqua",
    category: "Serif",
    tag: "System font",
    cssFamily: "'Book Antiqua', Palatino, serif"
  },
  {
    id: "calibri",
    name: "Calibri",
    category: "Sans",
    tag: "System font",
    cssFamily: "Calibri, Candara, sans-serif"
  },
  {
    id: "cambria",
    name: "Cambria",
    category: "Serif",
    tag: "System font",
    cssFamily: "Cambria, Georgia, 'Times New Roman', serif"
  },
  {
    id: "century-gothic",
    name: "Century Gothic",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Century Gothic', sans-serif"
  },
  {
    id: "dubai",
    name: "Dubai",
    category: "Sans",
    tag: "System font",
    cssFamily: "Dubai, 'Segoe UI', sans-serif"
  },
  {
    id: "ebrima",
    name: "Ebrima",
    category: "Sans",
    tag: "System font",
    cssFamily: "Ebrima, 'Segoe UI', sans-serif"
  },
  {
    id: "elephant",
    name: "Elephant",
    category: "Display",
    tag: "System font",
    cssFamily: "Elephant, serif"
  },
  {
    id: "engravers-mt",
    name: "Engravers MT",
    category: "Display",
    tag: "System font",
    cssFamily: "'Engravers MT', serif"
  },
  {
    id: "forte",
    name: "Forte",
    category: "Display",
    tag: "System font",
    cssFamily: "Forte, cursive"
  },
  {
    id: "franklin-gothic",
    name: "Franklin Gothic",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Franklin Gothic Medium', 'Franklin Gothic', sans-serif"
  },
  {
    id: "freestyle-script",
    name: "Freestyle Script",
    category: "Display",
    tag: "System font",
    cssFamily: "'Freestyle Script', cursive"
  },
  {
    id: "garamond",
    name: "Garamond",
    category: "Serif",
    tag: "System font",
    cssFamily: "Garamond, serif"
  },
  {
    id: "georgia",
    name: "Georgia",
    category: "Serif",
    tag: "System font",
    cssFamily: "Georgia, serif"
  },
  {
    id: "gill-sans-mt",
    name: "Gill Sans MT",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Gill Sans MT', 'Gill Sans', sans-serif"
  },
  {
    id: "haettenschweiler",
    name: "Haettenschweiler",
    category: "Display",
    tag: "System font",
    cssFamily: "Haettenschweiler, Impact, sans-serif"
  },
  {
    id: "helvetica",
    name: "Helvetica",
    category: "Sans",
    tag: "System font",
    cssFamily: "Helvetica, Arial, sans-serif"
  },
  {
    id: "high-tower-text",
    name: "High Tower Text",
    category: "Serif",
    tag: "System font",
    cssFamily: "'High Tower Text', Georgia, serif"
  },
  {
    id: "impact",
    name: "Impact",
    category: "Display",
    tag: "System font",
    cssFamily: "Impact, 'Arial Black', sans-serif"
  },
  {
    id: "ink-free",
    name: "Ink Free",
    category: "Display",
    tag: "System font",
    cssFamily: "'Ink Free', cursive"
  },
  {
    id: "inter",
    name: "Inter",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
  },
  {
    id: "javanese-text",
    name: "Javanese Text",
    category: "Serif",
    tag: "System font",
    cssFamily: "'Javanese Text', serif"
  },
  {
    id: "jokerman",
    name: "Jokerman",
    category: "Display",
    tag: "System font",
    cssFamily: "Jokerman, fantasy"
  },
  {
    id: "juice-itc",
    name: "Juice ITC",
    category: "Display",
    tag: "System font",
    cssFamily: "'Juice ITC', fantasy"
  },
  {
    id: "kristen-itc",
    name: "Kristen ITC",
    category: "Display",
    tag: "System font",
    cssFamily: "'Kristen ITC', cursive"
  },
  {
    id: "kunstler-script",
    name: "Kunstler Script",
    category: "Display",
    tag: "System font",
    cssFamily: "'Kunstler Script', cursive"
  },
  {
    id: "lato",
    name: "Lato",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Lato', 'Inter', sans-serif"
  },
  {
    id: "lucida-console",
    name: "Lucida Console",
    category: "Mono",
    tag: "System font",
    cssFamily: "'Lucida Console', Monaco, monospace"
  },
  {
    id: "lucida-sans",
    name: "Lucida Sans",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Lucida Sans', 'Lucida Sans Unicode', sans-serif"
  },
  {
    id: "merriweather",
    name: "Merriweather",
    category: "Serif",
    tag: "Web font",
    cssFamily: "'Merriweather', Georgia, serif"
  },
  {
    id: "microsoft-sans-serif",
    name: "Microsoft Sans Serif",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Microsoft Sans Serif', Tahoma, sans-serif"
  },
  {
    id: "montserrat",
    name: "Montserrat",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Montserrat', 'Inter', sans-serif"
  },
  {
    id: "noto-sans",
    name: "Noto Sans",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Noto Sans', 'Inter', sans-serif"
  },
  {
    id: "noto-serif",
    name: "Noto Serif",
    category: "Serif",
    tag: "Web font",
    cssFamily: "'Noto Serif', Georgia, serif"
  },
  {
    id: "nunito",
    name: "Nunito",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Nunito', 'Inter', sans-serif"
  },
  {
    id: "ocr-a-extended",
    name: "OCR A Extended",
    category: "Mono",
    tag: "System font",
    cssFamily: "'OCR A Extended', 'OCR A Std', monospace"
  },
  {
    id: "old-english-text-mt",
    name: "Old English Text MT",
    category: "Display",
    tag: "System font",
    cssFamily: "'Old English Text MT', fantasy"
  },
  {
    id: "open-sans",
    name: "Open Sans",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Open Sans', 'Inter', sans-serif"
  },
  {
    id: "palatino-linotype",
    name: "Palatino Linotype",
    category: "Serif",
    tag: "System font",
    cssFamily: "'Palatino Linotype', Palatino, serif"
  },
  {
    id: "playfair-display",
    name: "Playfair Display",
    category: "Serif",
    tag: "Web font",
    cssFamily: "'Playfair Display', Georgia, serif"
  },
  {
    id: "poppins",
    name: "Poppins",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Poppins', 'Inter', sans-serif"
  },
  {
    id: "quicksand",
    name: "Quicksand",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Quicksand', 'Inter', sans-serif"
  },
  {
    id: "roboto",
    name: "Roboto",
    category: "Sans",
    tag: "Web font",
    cssFamily: "'Roboto', 'Inter', sans-serif"
  },
  {
    id: "roboto-mono",
    name: "Roboto Mono",
    category: "Mono",
    tag: "Web font",
    cssFamily: "'Roboto Mono', monospace"
  },
  {
    id: "rockwell",
    name: "Rockwell",
    category: "Serif",
    tag: "System font",
    cssFamily: "Rockwell, 'Courier Bold', serif"
  },
  {
    id: "segoe-ui",
    name: "Segoe UI",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Segoe UI', Roboto, sans-serif"
  },
  {
    id: "sitka",
    name: "Sitka",
    category: "Serif",
    tag: "System font",
    cssFamily: "Sitka, 'Sitka Text', Georgia, serif"
  },
  {
    id: "stencil",
    name: "Stencil",
    category: "Display",
    tag: "System font",
    cssFamily: "Stencil, fantasy"
  },
  {
    id: "tahoma",
    name: "Tahoma",
    category: "Sans",
    tag: "System font",
    cssFamily: "Tahoma, Geneva, sans-serif"
  },
  {
    id: "times-new-roman",
    name: "Times New Roman",
    category: "Serif",
    tag: "System font",
    cssFamily: "'Times New Roman', Times, serif"
  },
  {
    id: "trebuchet-ms",
    name: "Trebuchet MS",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Trebuchet MS', sans-serif"
  },
  {
    id: "verdana",
    name: "Verdana",
    category: "Sans",
    tag: "System font",
    cssFamily: "Verdana, Geneva, sans-serif"
  },
  {
    id: "viner-hand-itc",
    name: "Viner Hand ITC",
    category: "Display",
    tag: "System font",
    cssFamily: "'Viner Hand ITC', cursive"
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    category: "Display",
    tag: "System font",
    cssFamily: "Vivaldi, cursive"
  },
  {
    id: "wide-latin",
    name: "Wide Latin",
    category: "Display",
    tag: "System font",
    cssFamily: "'Wide Latin', fantasy"
  },
  {
    id: "wingdings",
    name: "Wingdings",
    category: "Display",
    tag: "System font",
    cssFamily: "Wingdings, fantasy"
  },
  {
    id: "yu-gothic",
    name: "Yu Gothic",
    category: "Sans",
    tag: "System font",
    cssFamily: "'Yu Gothic', 'Meiryo', sans-serif"
  }
];
const fontLetterGroups = (list) => {
  const m = {};
  list.forEach((f) => {
    const L = f.name[0].toUpperCase();
    (m[L] = m[L] || []).push(f);
  });
  return Object.keys(m).sort().map((L) => ({ letter: L, fonts: m[L].sort((a, b) => a.name.localeCompare(b.name)) }));
};
const fontOptionGroups = (list) => fontLetterGroups(list).map((g) => React.createElement("optgroup", { key: g.letter, label: g.letter }, g.fonts.map((f) => React.createElement("option", { key: f.id, value: f.id, style: { fontFamily: f.cssFamily } }, f.name))));
const FONT_SCALES = [
  { id: "compact", label: "Compact", scale: 0.9375, badge: "94%" },
  { id: "default", label: "Default", scale: 1, badge: "100%" },
  { id: "large", label: "Large", scale: 1.0625, badge: "106%" }
];
function loadSavedFontSettings() {
  const fallback = {
    bodyFontId: "inter",
    headingFontId: "match-body",
    scaleId: "default"
  };
  try {
    const raw = window.localStorage.getItem(FONT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const validBody = FONT_OPTIONS.some((f) => f.id === parsed.bodyFontId) ? parsed.bodyFontId : fallback.bodyFontId;
    const validHeading = parsed.headingFontId === "match-body" || FONT_OPTIONS.some((f) => f.id === parsed.headingFontId) ? parsed.headingFontId : fallback.headingFontId;
    const validScale = FONT_SCALES.some((s) => s.id === parsed.scaleId) ? parsed.scaleId : fallback.scaleId;
    return {
      bodyFontId: validBody,
      headingFontId: validHeading,
      scaleId: validScale
    };
  } catch (_err) {
    return fallback;
  }
}
function saveFontSettings(settings) {
  try {
    window.localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify(settings));
  } catch (_err) {
  }
}
function Avatar({ name, initials, avatarBg = "from-emerald-700 to-teal-900", sizeClass = "w-8 h-8 text-xs" }) {
  return /* @__PURE__ */ React.createElement(
    "div",
    {
      className: `${sizeClass} rounded-full bg-gradient-to-br ${avatarBg} text-white font-semibold flex items-center justify-center ring-1 ring-black/10 shrink-0 select-none`,
      title: name
    },
    initials || getInitials(name)
  );
}
function AcaciaLogoMark() {
  return /* @__PURE__ */ React.createElement("div", { className: "w-7 h-7 rounded-[8px] bg-[#141514] flex items-center justify-center shrink-0" }, /* @__PURE__ */ React.createElement("svg", { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" }, /* @__PURE__ */ React.createElement(
    "path",
    {
      d: "M5.5 19L12 5L18.5 19M8.3 14.2H15.7",
      stroke: "#FFFFFF",
      strokeWidth: "2.4",
      strokeLinecap: "round",
      strokeLinejoin: "round"
    }
  ), /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "5", r: "1.4", fill: "#8BE0B0" })));
}
function EmptyStateCard({ icon: IconComp, title, description, actionLabel, onAction, secondaryLabel, onSecondaryAction, dark }) {
  return /* @__PURE__ */ React.createElement(
    "div",
    {
      className: `flex-1 rounded-2xl border p-8 sm:p-12 flex flex-col items-center justify-center text-center animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}`
    },
    /* @__PURE__ */ React.createElement(
      "div",
      {
        className: `w-12 h-12 rounded-2xl border flex items-center justify-center mb-4 ${dark ? "bg-zinc-900 border-zinc-800 text-[#8BE0B0]" : "bg-[#F4F5F2] border-[#E6E8E5] text-[#141514]"}`
      },
      /* @__PURE__ */ React.createElement(IconComp, { className: "w-5 h-5" })
    ),
    /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold tracking-tight" }, title),
    /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 max-w-md mt-1.5 leading-relaxed" }, description),
    /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-center gap-2.5 mt-5" }, actionLabel && /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: onAction,
        className: "inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#141514] hover:bg-[#27272A] text-white text-xs font-medium transition-colors cursor-pointer"
      },
      /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
      /* @__PURE__ */ React.createElement("span", null, actionLabel)
    ), secondaryLabel && /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: onSecondaryAction,
        className: `inline-flex items-center gap-1.5 px-4 py-2 rounded-full border text-xs font-medium transition-colors cursor-pointer ${dark ? "border-zinc-700 text-zinc-300 hover:bg-zinc-800" : "border-[#E5E7E4] text-zinc-700 hover:bg-zinc-50"}`
      },
      /* @__PURE__ */ React.createElement("span", null, secondaryLabel)
    ))
  );
}
const Icons = {
  Search: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("circle", { cx: "11", cy: "11", r: "7" }), /* @__PURE__ */ React.createElement("path", { d: "m20 20-3.6-3.6" })),
  Grid: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" }), /* @__PURE__ */ React.createElement("rect", { x: "14", y: "3", width: "7", height: "7", rx: "1.5" }), /* @__PURE__ */ React.createElement("rect", { x: "14", y: "14", width: "7", height: "7", rx: "1.5" }), /* @__PURE__ */ React.createElement("rect", { x: "3", y: "14", width: "7", height: "7", rx: "1.5" })),
  Bell: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" }), /* @__PURE__ */ React.createElement("path", { d: "M13.73 21a2 2 0 0 1-3.46 0" })),
  Users: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }), /* @__PURE__ */ React.createElement("circle", { cx: "9", cy: "7", r: "4" }), /* @__PURE__ */ React.createElement("path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }), /* @__PURE__ */ React.createElement("path", { d: "M16 3.13a4 4 0 0 1 0 7.75" })),
  Building: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("rect", { x: "4", y: "2", width: "16", height: "20", rx: "2" }), /* @__PURE__ */ React.createElement("path", { d: "M9 22v-4h6v4" }), /* @__PURE__ */ React.createElement("path", { d: "M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01" })),
  Filter: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("polygon", { points: "22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" })),
  TrendUp: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("polyline", { points: "22 7 13.5 15.5 8.5 10.5 2 17" }), /* @__PURE__ */ React.createElement("polyline", { points: "16 7 22 7 22 13" })),
  Mail: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("rect", { x: "2", y: "4", width: "20", height: "16", rx: "2" }), /* @__PURE__ */ React.createElement("path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" })),
  FileText: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }), /* @__PURE__ */ React.createElement("polyline", { points: "14 2 14 8 20 8" }), /* @__PURE__ */ React.createElement("line", { x1: "16", y1: "13", x2: "8", y2: "13" }), /* @__PURE__ */ React.createElement("line", { x1: "16", y1: "17", x2: "8", y2: "17" })),
  CheckSquare: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("polyline", { points: "9 11 12 14 22 4" }), /* @__PURE__ */ React.createElement("path", { d: "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" })),
  Calendar: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }), /* @__PURE__ */ React.createElement("line", { x1: "16", y1: "2", x2: "16", y2: "6" }), /* @__PURE__ */ React.createElement("line", { x1: "8", y1: "2", x2: "8", y2: "6" }), /* @__PURE__ */ React.createElement("line", { x1: "3", y1: "10", x2: "21", y2: "10" })),
  Sun: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "4" }), /* @__PURE__ */ React.createElement("path", { d: "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" })),
  Moon: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" })),
  Help: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "10" }), /* @__PURE__ */ React.createElement("path", { d: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" }), /* @__PURE__ */ React.createElement("line", { x1: "12", y1: "17", x2: "12.01", y2: "17" })),
  Plus: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("line", { x1: "12", y1: "5", x2: "12", y2: "19" }), /* @__PURE__ */ React.createElement("line", { x1: "5", y1: "12", x2: "19", y2: "12" })),
  Target: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "9" }), /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "5" }), /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "1.5" })),
  More: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "currentColor" }, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "5", r: "1.75" }), /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "1.75" }), /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "19", r: "1.75" })),
  Close: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-4 h-4", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("line", { x1: "18", y1: "6", x2: "6", y2: "18" }), /* @__PURE__ */ React.createElement("line", { x1: "6", y1: "6", x2: "18", y2: "18" })),
  ArrowRight: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-3.5 h-3.5", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M5 12h14" }), /* @__PURE__ */ React.createElement("path", { d: "m12 5 7 7-7 7" })),
  Download: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-3.5 h-3.5", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }), /* @__PURE__ */ React.createElement("polyline", { points: "7 10 12 15 17 10" }), /* @__PURE__ */ React.createElement("line", { x1: "12", y1: "15", x2: "12", y2: "3" })),
  Trash: (p) => /* @__PURE__ */ React.createElement("svg", { className: p.className || "w-3.5 h-3.5", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("polyline", { points: "3 6 5 6 21 6" }), /* @__PURE__ */ React.createElement("path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }))
};
function PodiumCard({ reps, onSelectRep, onAddRep, dark }) {
  const first = reps[0];
  const second = reps[1];
  const third = reps[2];
  return /* @__PURE__ */ React.createElement(
    "div",
    {
      className: `h-full rounded-2xl border p-5 sm:p-7 flex flex-col justify-between transition-colors ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold tracking-wider uppercase text-zinc-400" }, "Top Performers"), /* @__PURE__ */ React.createElement("span", { className: `text-[11px] font-medium px-2.5 py-0.5 rounded-full ${dark ? "bg-emerald-950 text-emerald-300" : "bg-[#EAF8F1] text-[#2F8B62]"}` }, "Podium")),
    /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 items-end gap-3 sm:gap-5 pt-2 flex-1" }, second ? /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onSelectRep(second),
        className: "group flex flex-col items-center justify-end h-full text-center focus:outline-none cursor-pointer"
      },
      /* @__PURE__ */ React.createElement("div", { className: "relative mb-2.5 transition-transform duration-200 group-hover:-translate-y-1" }, /* @__PURE__ */ React.createElement(Avatar, { name: second.name, initials: second.initials, avatarBg: second.avatarBg, sizeClass: "w-13 h-13 sm:w-16 sm:h-16 text-sm" }), /* @__PURE__ */ React.createElement("span", { className: "absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#141514] text-white text-[11px] font-semibold flex items-center justify-center ring-2 ring-white" }, "2")),
      /* @__PURE__ */ React.createElement("div", { className: `text-xs sm:text-sm font-semibold leading-tight truncate w-full ${dark ? "text-white" : "text-[#141514]"}` }, second.name),
      /* @__PURE__ */ React.createElement("div", { className: "text-[11.5px] mt-0.5 tabular-nums text-zinc-500" }, CUR.sym, fmtK(second.closedWonK), " \xB7 ", second.attainment, "%"),
      /* @__PURE__ */ React.createElement("div", { className: `w-full h-28 sm:h-36 lg:h-40 mt-3.5 rounded-xl transition-colors ${dark ? "bg-zinc-900 border border-zinc-800 group-hover:bg-zinc-800" : "bg-[#141514] group-hover:bg-[#232523]"}` })
    ) : /* @__PURE__ */ React.createElement("div", { className: "flex flex-col items-center justify-end h-full text-center" }, /* @__PURE__ */ React.createElement("div", { className: `w-12 h-12 rounded-full border border-dashed flex items-center justify-center text-xs font-semibold text-zinc-400 mb-2 ${dark ? "border-zinc-700" : "border-zinc-300"}` }, "#2"), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Open slot"), /* @__PURE__ */ React.createElement("div", { className: `w-full h-28 sm:h-36 lg:h-40 mt-3.5 rounded-xl border border-dashed ${dark ? "border-zinc-800 bg-zinc-900/40" : "border-[#E6E8E5] bg-[#FAFBF9]"}` })), first ? /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onSelectRep(first),
        className: "group flex flex-col items-center justify-end h-full text-center focus:outline-none cursor-pointer"
      },
      /* @__PURE__ */ React.createElement("div", { className: "relative mb-2.5 transition-transform duration-200 group-hover:-translate-y-1" }, /* @__PURE__ */ React.createElement(Avatar, { name: first.name, initials: first.initials, avatarBg: first.avatarBg, sizeClass: "w-15 h-15 sm:w-[72px] sm:h-[72px] text-base" }), /* @__PURE__ */ React.createElement("span", { className: "absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#44B684] text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white" }, "1")),
      /* @__PURE__ */ React.createElement("div", { className: `text-xs sm:text-[14.5px] font-semibold leading-tight truncate w-full ${dark ? "text-white" : "text-[#141514]"}` }, first.name),
      /* @__PURE__ */ React.createElement("div", { className: `text-[11.5px] mt-0.5 tabular-nums font-medium ${dark ? "text-emerald-300" : "text-zinc-600"}` }, CUR.sym, fmtK(first.closedWonK), " \xB7 ", first.attainment, "%"),
      /* @__PURE__ */ React.createElement("div", { className: "w-full h-36 sm:h-48 lg:h-52 mt-3.5 rounded-xl bg-[#8BE0B0] group-hover:bg-[#7AD5A2] transition-colors" })
    ) : /* @__PURE__ */ React.createElement("div", { className: "flex flex-col items-center justify-end h-full text-center" }, /* @__PURE__ */ React.createElement("div", { className: "w-14 h-14 rounded-full border border-dashed border-[#44B684] flex items-center justify-center text-xs font-bold text-[#2B875E] mb-2" }, "#1"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onAddRep, className: "text-[11px] font-semibold text-[#2B875E] hover:underline cursor-pointer" }, "+ Add Rep"), /* @__PURE__ */ React.createElement("div", { className: "w-full h-36 sm:h-48 lg:h-52 mt-3.5 rounded-xl bg-[#8BE0B0]/25 border border-dashed border-[#8BE0B0]" })), third ? /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onSelectRep(third),
        className: "group flex flex-col items-center justify-end h-full text-center focus:outline-none cursor-pointer"
      },
      /* @__PURE__ */ React.createElement("div", { className: "relative mb-2.5 transition-transform duration-200 group-hover:-translate-y-1" }, /* @__PURE__ */ React.createElement(Avatar, { name: third.name, initials: third.initials, avatarBg: third.avatarBg, sizeClass: "w-13 h-13 sm:w-16 sm:h-16 text-sm" }), /* @__PURE__ */ React.createElement("span", { className: "absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#D8DBD9] text-[#141514] text-[11px] font-semibold flex items-center justify-center ring-2 ring-white" }, "3")),
      /* @__PURE__ */ React.createElement("div", { className: `text-xs sm:text-sm font-semibold leading-tight truncate w-full ${dark ? "text-white" : "text-[#141514]"}` }, third.name),
      /* @__PURE__ */ React.createElement("div", { className: "text-[11.5px] mt-0.5 tabular-nums text-zinc-500" }, CUR.sym, fmtK(third.closedWonK), " \xB7 ", third.attainment, "%"),
      /* @__PURE__ */ React.createElement("div", { className: `w-full h-24 sm:h-32 lg:h-36 mt-3.5 rounded-xl transition-colors ${dark ? "bg-zinc-800/90 group-hover:bg-zinc-700" : "bg-[#E5E7E6] group-hover:bg-[#DCE0DE]"}` })
    ) : /* @__PURE__ */ React.createElement("div", { className: "flex flex-col items-center justify-end h-full text-center" }, /* @__PURE__ */ React.createElement("div", { className: `w-12 h-12 rounded-full border border-dashed flex items-center justify-center text-xs font-semibold text-zinc-400 mb-2 ${dark ? "border-zinc-700" : "border-zinc-300"}` }, "#3"), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Open slot"), /* @__PURE__ */ React.createElement("div", { className: `w-full h-24 sm:h-32 lg:h-36 mt-3.5 rounded-xl border border-dashed ${dark ? "border-zinc-800 bg-zinc-900/40" : "border-[#E6E8E5] bg-[#FAFBF9]"}` })))
  );
}
function RankingCard({ reps, periodLabel, onSelectRep, onAddRep, dark }) {
  const maxAttainment = Math.max(100, ...reps.map((r) => r.attainment));
  return /* @__PURE__ */ React.createElement(
    "div",
    {
      className: `h-full rounded-2xl border p-5 sm:p-7 flex flex-col justify-between transition-colors ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: `text-base font-semibold tracking-tight ${dark ? "text-white" : "text-[#141514]"}` }, "Ranking"), /* @__PURE__ */ React.createElement("p", { className: "text-xs mt-0.5 text-zinc-400" }, periodLabel)), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: onAddRep,
        className: "inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#141514] text-white text-[11px] font-medium cursor-pointer"
      },
      /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3 h-3" }),
      /* @__PURE__ */ React.createElement("span", null, "Add Rep")
    )),
    /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-1 overflow-y-auto" }, reps.map((rep, index) => {
      const rank = index + 1;
      const barWidthPct = Math.min(100, Math.round(rep.attainment / maxAttainment * 100));
      const barColor = rep.attainment < 70 ? "#967622" : "#8BE0B0";
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: rep.id,
          type: "button",
          onClick: () => onSelectRep(rep),
          className: `w-full flex items-center justify-between gap-3 sm:gap-5 py-2.5 px-3 rounded-xl text-left transition-colors cursor-pointer group ${dark ? "hover:bg-zinc-800/70" : "hover:bg-[#F7F8F6]"}`
        },
        /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3.5 min-w-0 flex-1" }, /* @__PURE__ */ React.createElement("span", { className: "w-4 text-xs font-medium tabular-nums shrink-0 text-zinc-400" }, rank), /* @__PURE__ */ React.createElement(Avatar, { name: rep.name, initials: rep.initials, avatarBg: rep.avatarBg, sizeClass: "w-9 h-9 text-xs" }), /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: `text-[13.5px] font-semibold truncate group-hover:underline decoration-zinc-300 underline-offset-2 ${dark ? "text-white" : "text-[#141514]"}` }, rep.name), /* @__PURE__ */ React.createElement("div", { className: "text-[11.5px] truncate text-zinc-400" }, rep.region, " \xB7 ", rep.wonCount, " won \xB7 ", rep.winRate, "% win rate"))),
        /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3.5 sm:gap-5 shrink-0" }, /* @__PURE__ */ React.createElement("div", { className: `hidden sm:block w-28 md:w-36 lg:w-44 xl:w-52 h-1.5 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement(
          "div",
          {
            className: "h-full rounded-full transition-all duration-500",
            style: { width: `${barWidthPct}%`, backgroundColor: barColor }
          }
        )), /* @__PURE__ */ React.createElement("span", { className: "text-xs tabular-nums w-9 text-right text-zinc-400" }, rep.attainment, "%"), /* @__PURE__ */ React.createElement("span", { className: `text-[13px] font-semibold tabular-nums w-14 text-right ${dark ? "text-white" : "text-[#141514]"}` }, CUR.sym, fmtK(rep.closedWonK)))
      );
    }))
  );
}
function QuotasView({ reps, timeframe, onUpdateQuota, onSelectRep, onAddRep, dark, canEditRep = () => true }) {
  const [editingId, setEditingId] = useState(null);
  const [draftVal, setDraftVal] = useState("");
  if (reps.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Target,
        title: "No Quota Targets Configured",
        description: "Add your Account Executives with their monthly, quarterly, or annual quota targets to track attainment and territory gaps.",
        actionLabel: "Add Account Executive",
        onAction: onAddRep,
        dark
      }
    );
  }
  const startEdit = (e, rep) => {
    e.stopPropagation();
    setEditingId(rep.id);
    setDraftVal(String(rep.quotaK));
  };
  const commitEdit = (e, repId) => {
    e.stopPropagation();
    const num = parseFloat(draftVal);
    if (!isNaN(num) && num > 0) {
      onUpdateQuota(repId, num);
    }
    setEditingId(null);
  };
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-7 animate-fade-up flex flex-col justify-between ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Quota Allocation, Target vs Actuals & Gap Analysis (", timeframe, ")"), /* @__PURE__ */ React.createElement("p", { className: "text-xs mt-0.5 text-zinc-400" }, "Click any quota target to adjust territory capacity inline, or select a rep for deal breakdown")), /* @__PURE__ */ React.createElement("span", { className: `text-xs font-medium px-3 py-1 rounded-full self-start ${dark ? "bg-zinc-800 text-zinc-300" : "bg-[#F4F5F2] text-zinc-600"}` }, reps.filter((r) => r.attainment >= 100).length, " of ", reps.length, " reps at 100%+ quota")), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-left border-collapse" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: `border-b text-[11px] uppercase tracking-wider ${dark ? "border-zinc-800 text-zinc-400" : "border-[#ECEEED] text-zinc-400"}` }, /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pr-4 font-medium" }, "Account Executive"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "Region"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Target Quota"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Closed Won"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Gap / Surplus"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pl-4 font-medium" }, "Attainment"))), /* @__PURE__ */ React.createElement("tbody", { className: `divide-y text-[13px] ${dark ? "divide-zinc-800/80" : "divide-[#F1F2F1]"}` }, reps.map((rep) => {
    const gap = Math.round((rep.closedWonK - rep.quotaK) * 10) / 10;
    return /* @__PURE__ */ React.createElement(
      "tr",
      {
        key: rep.id,
        onClick: () => onSelectRep(rep),
        className: `cursor-pointer transition-colors ${dark ? "hover:bg-zinc-800/60" : "hover:bg-[#F8F9F7]"}`
      },
      /* @__PURE__ */ React.createElement("td", { className: "py-3 pr-4" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement(Avatar, { name: rep.name, initials: rep.initials, avatarBg: rep.avatarBg, sizeClass: "w-8 h-8 text-xs" }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, rep.name), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, rep.role)))),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3 text-zinc-400" }, rep.region),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3 text-right tabular-nums", onClick: (e) => e.stopPropagation() }, editingId === rep.id ? /* @__PURE__ */ React.createElement("div", { className: "inline-flex items-center gap-1" }, /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "number",
          value: draftVal,
          onChange: (e) => setDraftVal(e.target.value),
          onKeyDown: (e) => e.key === "Enter" && commitEdit(e, rep.id),
          className: `w-20 px-2 py-0.5 text-right text-xs rounded border outline-none ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-white border-zinc-300"}`,
          autoFocus: true
        }
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: (e) => commitEdit(e, rep.id),
          className: "text-[11px] font-semibold px-2 py-0.5 rounded bg-[#141514] text-white cursor-pointer"
        },
        "Save"
      )) : !canEditRep(rep) ? /* @__PURE__ */ React.createElement("span", { className: "px-2 py-0.5", title: "Only this person or an admin can change this target" }, CUR.sym, fmtK(rep.quotaK)) : /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: (e) => startEdit(e, rep),
          title: "Click to edit quota target",
          className: `px-2 py-0.5 rounded hover:underline decoration-dashed underline-offset-4 cursor-pointer ${dark ? "hover:bg-zinc-800" : "hover:bg-zinc-100"}`
        },
        CUR.sym,
        fmtK(rep.quotaK)
      )),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3 text-right tabular-nums font-semibold" }, CUR.sym, fmtK(rep.closedWonK)),
      /* @__PURE__ */ React.createElement("td", { className: `py-3 px-3 text-right tabular-nums font-medium ${gap >= 0 ? "text-[#2B875E]" : "text-amber-600"}` }, gap >= 0 ? `+${CUR.sym}${fmtK(gap)}` : `-${CUR.sym}${fmtK(Math.abs(gap))}`),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 pl-4" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement("div", { className: `w-28 h-2 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "h-full rounded-full transition-all duration-300",
          style: {
            width: `${Math.min(100, rep.attainment)}%`,
            backgroundColor: rep.attainment < 70 ? "#967622" : "#8BE0B0"
          }
        }
      )), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold tabular-nums" }, rep.attainment, "%")))
    );
  }))))));
}
function getPlanPeriods() {
  const now = /* @__PURE__ */ new Date();
  let q = Math.floor(now.getMonth() / 3) + 1;
  let y = now.getFullYear();
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push({ key: `${y}-Q${q}`, label: `Q${q} ${y}`, current: i === 0 });
    q += 1;
    if (q > 4) {
      q = 1;
      y += 1;
    }
  }
  return out;
}
const PLAN_FIELDS = [
  { id: "revenueK", label: "Revenue target", unit: "$k", hint: "Closed-won revenue you commit to this quarter" },
  { id: "deals", label: "Deals to win", unit: "deals", hint: "Number of deals you plan to close" },
  { id: "pipelineK", label: "New pipeline to build", unit: "$k", hint: "Open pipeline value you will create" },
  { id: "meetings", label: "Demos & meetings", unit: "meetings", hint: "Customer demos / meetings you will hold" }
];
function MyTargetsView({ reps, deals, me, isManager, dark, onSavePlan, onCreateProfile, onLinkProfile, onSelectRep }) {
  const periods = useMemo(() => getPlanPeriods(), []);
  const myRep = me ? reps.find((r) => (r.userEmail || "").toLowerCase() === (me.email || "").toLowerCase()) : null;
  const [pickedId, setPickedId] = useState("");
  const [periodKey, setPeriodKey] = useState(periods[0].key);
  const [draft, setDraft] = useState({ revenueK: "", deals: "", pipelineK: "", meetings: "", notes: "" });
  const [pName, setPName] = useState(me ? me.name || "" : "");
  const [pRole, setPRole] = useState("Account Executive");
  const [pRegion, setPRegion] = useState("East");
  const [linkId, setLinkId] = useState("");
  const targetRep = reps.find((r) => r.id === pickedId) || myRep || (!me ? reps[0] : null) || null;
  const period = periods.find((p) => p.key === periodKey) || periods[0];
  const savedPlan = targetRep && targetRep.plan ? targetRep.plan[periodKey] : null;
  const canEdit = !!targetRep && (!me || isManager || myRep && myRep.id === targetRep.id);
  useEffect(() => {
    const p = savedPlan || {};
    setDraft({
      revenueK: p.revenueK != null ? String(p.revenueK) : "",
      deals: p.deals != null ? String(p.deals) : "",
      pipelineK: p.pipelineK != null ? String(p.pipelineK) : "",
      meetings: p.meetings != null ? String(p.meetings) : "",
      notes: p.notes || ""
    });
  }, [targetRep ? targetRep.id : "", periodKey, savedPlan ? savedPlan.updatedAt : ""]);
  const card = `rounded-2xl border ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}`;
  const inputCls = `w-full h-10 px-3 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[#8BE0B0]/50 ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-[#FAFBF9] border-[#E5E7E4]"}`;
  const muted = dark ? "text-zinc-400" : "text-zinc-500";
  if (me && !myRep) {
    const unlinked = reps.filter((r) => !r.userEmail);
    return /* @__PURE__ */ React.createElement("div", { className: `${card} p-5 sm:p-7 animate-fade-up max-w-xl` }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Set up your profile"), /* @__PURE__ */ React.createElement("p", { className: `text-xs mt-1 ${muted}` }, "Create your profile on the team so you can plan your own targets. Signed in as ", me.email, "."), /* @__PURE__ */ React.createElement("div", { className: "mt-4 space-y-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: `block text-xs font-medium mb-1 ${muted}` }, "Your name"), /* @__PURE__ */ React.createElement("input", { className: inputCls, value: pName, onChange: (e) => setPName(e.target.value) })), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: `block text-xs font-medium mb-1 ${muted}` }, "Role"), /* @__PURE__ */ React.createElement("input", { className: inputCls, value: pRole, onChange: (e) => setPRole(e.target.value) })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: `block text-xs font-medium mb-1 ${muted}` }, "Region"), /* @__PURE__ */ React.createElement("select", { className: inputCls, value: pRegion, onChange: (e) => setPRegion(e.target.value) }, ["East", "West", "Central", "South", "North", "EMEA", "APAC"].map((r) => /* @__PURE__ */ React.createElement("option", { key: r, value: r }, r))))), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        disabled: !pName.trim(),
        onClick: () => onCreateProfile({ name: pName.trim(), role: pRole.trim(), region: pRegion }),
        className: "h-10 px-4 rounded-lg bg-[#141514] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
      },
      "Create my profile"
    )), unlinked.length > 0 && /* @__PURE__ */ React.createElement("div", { className: `mt-5 pt-4 border-t ${dark ? "border-zinc-800" : "border-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement("label", { className: `block text-xs font-medium mb-1 ${muted}` }, "Already on the team list? Pick yourself"), /* @__PURE__ */ React.createElement("div", { className: "flex gap-2" }, /* @__PURE__ */ React.createElement("select", { className: inputCls, value: linkId, onChange: (e) => setLinkId(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Select your name\u2026"), unlinked.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name, " \xB7 ", r.region))), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        disabled: !linkId,
        onClick: () => onLinkProfile(linkId),
        className: `h-10 px-4 rounded-lg border text-sm font-semibold cursor-pointer disabled:opacity-50 ${dark ? "border-zinc-700" : "border-[#E5E7E4]"}`
      },
      "This is me"
    ))));
  }
  if (!targetRep) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Target,
        title: "No team members yet",
        description: "Add an Account Executive first, then each person can plan their own targets here.",
        dark
      }
    );
  }
  const won = deals.filter((d) => d.ownerId === targetRep.id && d.stage === "Closed Won");
  const open = deals.filter((d) => d.ownerId === targetRep.id && d.stage !== "Closed Won");
  const actual = {
    revenueK: Math.round((targetRep.closedWonK || 0) + won.reduce((s, d) => s + (d.valueK || 0), 0)),
    deals: Math.max(won.length, targetRep.wonCount || 0),
    pipelineK: Math.round(open.reduce((s, d) => s + (d.valueK || 0), 0)),
    meetings: targetRep.demos || 0
  };
  const num = (v) => Math.max(0, parseFloat(v) || 0);
  const draftRevenue = num(draft.revenueK);
  const save = () => {
    onSavePlan(targetRep.id, period, {
      revenueK: draftRevenue,
      deals: Math.round(num(draft.deals)),
      pipelineK: num(draft.pipelineK),
      meetings: Math.round(num(draft.meetings)),
      notes: draft.notes.trim()
    });
  };
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-4 animate-fade-up min-h-0 overflow-y-auto pb-4" }, /* @__PURE__ */ React.createElement("div", { className: `${card} p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3 min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: `w-10 h-10 rounded-full bg-gradient-to-br ${targetRep.avatarBg} text-white text-xs font-semibold flex items-center justify-center shrink-0` }, targetRep.initials), /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "text-sm font-semibold truncate" }, myRep && myRep.id === targetRep.id ? "My targets" : `${targetRep.name}'s targets`), /* @__PURE__ */ React.createElement("div", { className: `text-[11px] ${muted}` }, targetRep.role, " \xB7 ", targetRep.region)), (isManager || !me) && reps.length > 1 && /* @__PURE__ */ React.createElement(
    "select",
    {
      value: targetRep.id,
      onChange: (e) => setPickedId(e.target.value),
      className: `ml-2 h-8 px-2 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-700" : "bg-white border-[#E5E7E4]"}`
    },
    reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))
  )), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, periods.map((p) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: p.key,
      type: "button",
      onClick: () => setPeriodKey(p.key),
      className: `h-8 px-3 rounded-full text-xs font-semibold cursor-pointer border transition-colors ${p.key === periodKey ? dark ? "bg-[#8BE0B0] text-[#141514] border-[#8BE0B0]" : "bg-[#141514] text-white border-[#141514]" : dark ? "border-zinc-700 text-zinc-300 hover:bg-zinc-800" : "border-[#E5E7E4] text-zinc-600 hover:bg-zinc-100"}`
    },
    p.label,
    p.current ? " \xB7 now" : ""
  )))), /* @__PURE__ */ React.createElement("div", { className: `${card} p-4 sm:p-6` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Plan for ", period.label), /* @__PURE__ */ React.createElement("p", { className: `text-xs mt-0.5 ${muted}` }, savedPlan ? `Saved ${new Date(savedPlan.updatedAt).toLocaleDateString()}${savedPlan.updatedBy ? " by " + savedPlan.updatedBy : ""}` : "Not planned yet")), !canEdit && /* @__PURE__ */ React.createElement("span", { className: `text-[11px] px-2 py-1 rounded-full ${dark ? "bg-zinc-800 text-zinc-300" : "bg-zinc-100 text-zinc-600"}` }, "View only")), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-4" }, PLAN_FIELDS.map((f) => /* @__PURE__ */ React.createElement("div", { key: f.id }, /* @__PURE__ */ React.createElement("label", { className: "block text-xs font-semibold mb-1" }, f.label, " ", /* @__PURE__ */ React.createElement("span", { className: `font-normal ${muted}` }, "(", f.unit === "$k" ? `${CUR.code} k` : f.unit, ")")), /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "number",
      min: "0",
      disabled: !canEdit,
      value: draft[f.id],
      onChange: (e) => setDraft((d) => ({ ...d, [f.id]: e.target.value })),
      className: `${inputCls} disabled:opacity-60`,
      placeholder: "0"
    }
  ), /* @__PURE__ */ React.createElement("div", { className: `text-[11px] mt-1 ${muted}` }, f.id === "revenueK" && draftRevenue > 0 ? `\u2248 ${CUR.sym}${fmtK(draftRevenue / 3)} per month \xB7 ` : "", f.hint)))), /* @__PURE__ */ React.createElement("div", { className: "mt-4" }, /* @__PURE__ */ React.createElement("label", { className: "block text-xs font-semibold mb-1" }, "How I will hit it ", /* @__PURE__ */ React.createElement("span", { className: `font-normal ${muted}` }, "(plan / notes)")), /* @__PURE__ */ React.createElement(
    "textarea",
    {
      rows: 3,
      disabled: !canEdit,
      value: draft.notes,
      onChange: (e) => setDraft((d) => ({ ...d, notes: e.target.value })),
      className: `w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[#8BE0B0]/50 disabled:opacity-60 ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-[#FAFBF9] border-[#E5E7E4]"}`,
      placeholder: "Key accounts, campaigns, support you need\u2026"
    }
  )), canEdit && /* @__PURE__ */ React.createElement("div", { className: "mt-4 flex items-center gap-3" }, /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: save,
      className: "h-10 px-5 rounded-lg bg-[#141514] text-white text-sm font-semibold cursor-pointer hover:opacity-90"
    },
    "Save ",
    period.label,
    " plan"
  ), period.current && draftRevenue > 0 && /* @__PURE__ */ React.createElement("span", { className: `text-[11px] ${muted}` }, "Your quarterly revenue target will also update your quota on the leaderboard."))), period.current && /* @__PURE__ */ React.createElement("div", { className: `${card} p-4 sm:p-6` }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight mb-4" }, "Progress this quarter"), !savedPlan ? /* @__PURE__ */ React.createElement("p", { className: `text-xs ${muted}` }, "Save a plan for ", period.label, " to track your progress against it.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-4" }, PLAN_FIELDS.map((f) => {
    const target = savedPlan[f.id] || 0;
    const val = actual[f.id] || 0;
    const pct = target > 0 ? Math.round(val / target * 100) : 0;
    return /* @__PURE__ */ React.createElement("div", { key: f.id }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between text-xs mb-1.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, f.label), /* @__PURE__ */ React.createElement("span", { className: `tabular-nums ${muted}` }, f.unit === "$k" ? `${CUR.sym}${fmtK(val)}` : val, " of ", target > 0 ? f.unit === "$k" ? `${CUR.sym}${fmtK(target)}` : target : "no target", target > 0 ? ` \xB7 ${pct}%` : "")), /* @__PURE__ */ React.createElement("div", { className: `h-2 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "h-full rounded-full transition-all duration-300",
        style: { width: `${Math.min(100, pct)}%`, backgroundColor: pct >= 100 ? "#44B684" : pct >= 60 ? "#8BE0B0" : "#F59E0B" }
      }
    )));
  }))), /* @__PURE__ */ React.createElement("div", { className: `${card} p-4 sm:p-6` }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight mb-3" }, "Team plans \xB7 ", period.label), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: `text-left border-b ${dark ? "text-zinc-500 border-zinc-800" : "text-zinc-400 border-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement("th", { className: "py-2 pr-3 font-medium" }, "Person"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Revenue"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Deals"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Pipeline"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Meetings"), /* @__PURE__ */ React.createElement("th", { className: "py-2 pl-3 font-medium text-right" }, "Status"))), /* @__PURE__ */ React.createElement("tbody", null, reps.map((r) => {
    const p = r.plan ? r.plan[periodKey] : null;
    return /* @__PURE__ */ React.createElement(
      "tr",
      {
        key: r.id,
        onClick: () => {
          if (isManager || !me) setPickedId(r.id);
        },
        className: `border-b last:border-0 ${dark ? "border-zinc-800" : "border-[#F1F3F0]"} ${isManager || !me ? "cursor-pointer" : ""} ${r.id === targetRep.id ? dark ? "bg-zinc-900/60" : "bg-[#F7F9F6]" : ""}`
      },
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 pr-3 font-medium" }, r.name),
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, p ? `${CUR.sym}${fmtK(p.revenueK)}` : "\u2014"),
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, p ? p.deals : "\u2014"),
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, p ? `${CUR.sym}${fmtK(p.pipelineK)}` : "\u2014"),
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, p ? p.meetings : "\u2014"),
      /* @__PURE__ */ React.createElement("td", { className: "py-2.5 pl-3 text-right" }, /* @__PURE__ */ React.createElement("span", { className: `px-2 py-0.5 rounded-full text-[11px] font-medium ${p ? "bg-[#8BE0B0]/25 text-[#2B875E]" : dark ? "bg-zinc-800 text-zinc-400" : "bg-zinc-100 text-zinc-500"}` }, p ? "Planned" : "Not planned"))
    );
  }))))));
}
function ActivityView({ reps, deals, repsById, onSelectRep, onAddRep, dark }) {
  if (reps.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.TrendUp,
        title: "No Rep Activity Recorded",
        description: "Add Account Executives to track outbound calls, emails, product demos, and deal progression.",
        actionLabel: "Add Account Executive",
        onAction: onAddRep,
        dark
      }
    );
  }
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: `lg:col-span-7 rounded-2xl border p-5 sm:p-6 ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "mb-4" }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Activity Output by Account Executive"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, "Calls, emails, demos, and won deals logged")), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-left border-collapse" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: `border-b text-[11px] uppercase tracking-wider ${dark ? "border-zinc-800 text-zinc-400" : "border-[#ECEEED] text-zinc-400"}` }, /* @__PURE__ */ React.createElement("th", { className: "py-2 pr-3 font-medium" }, "Rep"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-2.5 font-medium text-right" }, "Calls"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-2.5 font-medium text-right" }, "Emails"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-2.5 font-medium text-right" }, "Demos"), /* @__PURE__ */ React.createElement("th", { className: "py-2 pl-2.5 font-medium text-right" }, "Won Deals"))), /* @__PURE__ */ React.createElement("tbody", { className: `divide-y text-[13px] ${dark ? "divide-zinc-800/80" : "divide-[#F1F2F1]"}` }, reps.map((rep) => /* @__PURE__ */ React.createElement("tr", { key: rep.id, onClick: () => onSelectRep(rep), className: `cursor-pointer ${dark ? "hover:bg-zinc-800/60" : "hover:bg-[#F8F9F7]"}` }, /* @__PURE__ */ React.createElement("td", { className: "py-2.5 pr-3" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement(Avatar, { name: rep.name, initials: rep.initials, avatarBg: rep.avatarBg, sizeClass: "w-7 h-7 text-[11px]" }), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, rep.name))), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-2.5 text-right tabular-nums" }, rep.calls || 0), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-2.5 text-right tabular-nums" }, rep.emails || 0), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-2.5 text-right tabular-nums font-semibold text-[#2B875E]" }, rep.demos || 0), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 pl-2.5 text-right tabular-nums font-medium" }, rep.wonCount))))))), /* @__PURE__ */ React.createElement("div", { className: `lg:col-span-5 rounded-2xl border p-5 sm:p-6 ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Recent Deal Activity"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, "Live workspace log")), /* @__PURE__ */ React.createElement("span", { className: "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, /* @__PURE__ */ React.createElement("span", { className: "w-1.5 h-1.5 rounded-full bg-[#44B684]" }), "Synced")), deals.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "py-10 text-center text-xs text-zinc-400" }, "No deals logged yet. Create a deal via ", /* @__PURE__ */ React.createElement("strong", null, "+ Create"), " to see live updates here.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-3" }, deals.slice(0, 5).map((deal) => {
    const owner = repsById[deal.ownerId];
    return /* @__PURE__ */ React.createElement("div", { key: deal.id, className: `p-3 rounded-xl border ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-start gap-3" }, /* @__PURE__ */ React.createElement(Avatar, { name: owner?.name || "Acacia Rep", initials: owner?.initials || "AC", sizeClass: "w-8 h-8 text-xs" }), /* @__PURE__ */ React.createElement("div", { className: "text-xs leading-relaxed flex-1" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, owner?.name || "Unassigned"), " ", /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "updated"), " ", /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, deal.company, " (", CUR.sym, fmtK(deal.valueK), ")"), /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mt-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, deal.stage), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, deal.closeDate || "Active")))));
  }))));
}
function OverviewModule({ reps, deals, companies, onNavigate, onSelectRep, onOpenCreate, dark }) {
  const closedWonDeals = deals.filter((d) => d.stage === "Closed Won");
  const openDeals = deals.filter((d) => d.stage !== "Closed Won");
  const totalBookingsK = useMemo(() => {
    const repSum = reps.reduce((s, r) => s + r.closedWonK, 0);
    const dealSum = closedWonDeals.reduce((s, d) => s + d.valueK, 0);
    return Math.max(repSum, dealSum);
  }, [reps, closedWonDeals]);
  const companyArrK = companies.reduce((s, c) => s + (c.arrK || 0), 0);
  const totalArrK = companyArrK + totalBookingsK;
  const openPipelineK = openDeals.reduce((s, d) => s + d.valueK, 0);
  const totalQuotaK = reps.reduce((s, r) => s + r.quotaK, 0);
  const coverage = totalQuotaK > 0 ? (openPipelineK / totalQuotaK).toFixed(1) : "0.0";
  if (reps.length === 0 && deals.length === 0 && companies.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Grid,
        title: "Welcome to Acacia Revenue Intelligence",
        description: "Your workspace starts with a clean slate. Add your Account Executives, accounts, and pipeline deals to compute real-time ARR, quota attainment, and revenue velocity.",
        actionLabel: "Add Account Executive",
        onAction: () => onOpenCreate("Add Rep"),
        secondaryLabel: "Create First Deal",
        onSecondaryAction: () => onOpenCreate("New Deal"),
        dark
      }
    );
  }
  const topRep = reps[0];
  const stageBreakdown = ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won"].map((stage) => ({
    stage,
    totalK: deals.filter((d) => d.stage === stage).reduce((s, d) => s + d.valueK, 0),
    count: deals.filter((d) => d.stage === stage).length
  }));
  const maxStageK = Math.max(100, ...stageBreakdown.map((s) => s.totalK));
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-5 animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" }, [
    { label: "Total ARR & Bookings", value: `${CUR.sym}${fmtK(totalArrK)}`, delta: `${closedWonDeals.length} won deals` },
    { label: "Open Pipeline", value: `${CUR.sym}${fmtK(openPipelineK)}`, delta: `${openDeals.length} active opps` },
    { label: "Pipeline Coverage", value: `${coverage}x`, delta: totalQuotaK > 0 ? `vs ${CUR.sym}${fmtK(totalQuotaK)} quota` : "Add quota targets" },
    { label: "Account Executives", value: `${reps.length}`, delta: `${companies.length} active accounts` }
  ].map((kpi) => /* @__PURE__ */ React.createElement("div", { key: kpi.label, className: `rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-medium text-zinc-400" }, kpi.label), /* @__PURE__ */ React.createElement("div", { className: "flex items-baseline justify-between mt-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-2xl font-bold tracking-tight tabular-nums" }, kpi.value), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, kpi.delta))))), /* @__PURE__ */ React.createElement("div", { className: "flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5" }, /* @__PURE__ */ React.createElement("div", { className: `lg:col-span-8 rounded-2xl border p-5 sm:p-6 flex flex-col justify-between ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Pipeline Distribution by Stage"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, "Live value across active funnel stages (", CUR.code, " k)")), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onNavigate("Deals Pipeline"),
      className: "inline-flex items-center gap-1.5 text-xs font-medium text-[#2B875E] hover:underline cursor-pointer"
    },
    /* @__PURE__ */ React.createElement("span", null, "Open Pipeline"),
    /* @__PURE__ */ React.createElement(Icons.ArrowRight, null)
  )), /* @__PURE__ */ React.createElement("div", { className: "w-full pt-2 space-y-3.5" }, stageBreakdown.map((item) => /* @__PURE__ */ React.createElement("div", { key: item.stage }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between text-xs mb-1" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, item.stage, " ", /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400 font-normal" }, "(", item.count, ")")), /* @__PURE__ */ React.createElement("span", { className: "font-bold tabular-nums" }, CUR.sym, fmtK(item.totalK))), /* @__PURE__ */ React.createElement("div", { className: `w-full h-2.5 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement(
    "div",
    {
      className: "h-full rounded-full transition-all duration-500",
      style: {
        width: `${Math.round(item.totalK / maxStageK * 100)}%`,
        backgroundColor: item.stage === "Closed Won" ? "#8BE0B0" : dark ? "#52525B" : "#141514"
      }
    }
  )))))), /* @__PURE__ */ React.createElement("div", { className: "lg:col-span-4 flex flex-col gap-5" }, topRep ? /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-3" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold uppercase tracking-wider text-zinc-400" }, "Top Rep Spotlight"), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, "#1 Leaderboard")), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3.5" }, /* @__PURE__ */ React.createElement(Avatar, { name: topRep.name, initials: topRep.initials, avatarBg: topRep.avatarBg, sizeClass: "w-12 h-12 text-sm" }), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex-1" }, /* @__PURE__ */ React.createElement("div", { className: "text-sm font-bold truncate" }, topRep.name), /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400" }, topRep.region, " \xB7 ", topRep.attainment, "% quota")), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onSelectRep(topRep),
      className: "px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    "Inspect"
  ))) : /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold mb-1" }, "No Account Executives Yet"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mb-3" }, "Add sales reps to populate the leaderboard."), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => onOpenCreate("Add Rep"), className: "px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer" }, "+ Add Rep")), /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-3" }, /* @__PURE__ */ React.createElement("span", { className: "text-sm font-semibold" }, "Recent Closed Wins"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => onNavigate("Deals Pipeline"), className: "text-xs text-zinc-400 hover:underline cursor-pointer" }, "Pipeline")), closedWonDeals.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 py-4" }, "No closed-won deals recorded yet.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-2.5" }, closedWonDeals.slice(0, 3).map((d) => /* @__PURE__ */ React.createElement("div", { key: d.id, className: `flex items-center justify-between p-2.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold truncate" }, d.company), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 truncate" }, d.title)), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold text-[#2B875E] bg-[#EAF8F1] px-2.5 py-0.5 rounded-full tabular-nums" }, CUR.sym, fmtK(d.valueK)))))))));
}
function NotificationsModule({ notifications, onMarkAllRead, onToggleRead, onDismiss, onOpenRep, dark }) {
  const [filter, setFilter] = useState("All");
  const visible = notifications.filter((n) => {
    if (filter === "Unread") return n.unread;
    if (filter === "Deals") return n.category === "Deals";
    if (filter === "Quotas") return n.category === "Quotas";
    return true;
  });
  if (notifications.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Bell,
        title: "All Caught Up \u2014 No Alerts",
        description: "Alerts are automatically generated when you add Account Executives, log deals, or reach quota milestones in Acacia.",
        dark
      }
    );
  }
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-7 animate-fade-up flex flex-col ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, ["All", "Unread", "Deals", "Quotas"].map((tab) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: tab,
      type: "button",
      onClick: () => setFilter(tab),
      className: `px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${filter === tab ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400 hover:text-white" : "bg-[#F4F5F2] text-zinc-600 hover:text-[#141514]"}`
    },
    tab
  ))), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: onMarkAllRead,
      className: "text-xs font-medium text-[#2B875E] hover:underline cursor-pointer"
    },
    "Mark all as read"
  )), /* @__PURE__ */ React.createElement("div", { className: "mt-4 space-y-2.5 flex-1 overflow-y-auto" }, visible.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "py-12 text-center text-xs text-zinc-400" }, "No notifications in this filter.") : visible.map((item) => /* @__PURE__ */ React.createElement(
    "div",
    {
      key: item.id,
      onClick: () => item.repId && onOpenRep(item.repId),
      className: `flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border transition-colors cursor-pointer ${dark ? item.unread ? "bg-zinc-900 border-zinc-700" : "bg-zinc-900/40 border-zinc-800" : item.unread ? "bg-[#F8FBF9] border-[#D9EDE2]" : "bg-white border-[#ECEEED]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "flex items-start gap-3" }, /* @__PURE__ */ React.createElement("span", { className: `mt-1.5 w-2 h-2 rounded-full shrink-0 ${item.unread ? "bg-[#44B684]" : "bg-zinc-300"}` }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-[13px] font-semibold" }, item.title), /* @__PURE__ */ React.createElement("span", { className: `text-[10.5px] font-medium px-2 py-0.5 rounded-full ${dark ? "bg-zinc-800 text-zinc-300" : "bg-[#F4F5F2] text-zinc-600"}` }, item.category)), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, item.desc))),
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3 self-end sm:self-center shrink-0", onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, item.time), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onToggleRead(item.id),
        className: "text-[11px] font-medium text-zinc-500 hover:underline cursor-pointer"
      },
      item.unread ? "Mark read" : "Unread"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onDismiss(item.id),
        className: "p-1 text-zinc-400 hover:text-zinc-600 cursor-pointer",
        "aria-label": "Dismiss notification"
      },
      /* @__PURE__ */ React.createElement(Icons.Close, { className: "w-3.5 h-3.5" })
    ))
  ))));
}
function ContactsModule({ contacts, repsById, onSelectContact, onOpenCreate, dark }) {
  const [roleFilter, setRoleFilter] = useState("All");
  const [localQuery, setLocalQuery] = useState("");
  if (contacts.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Users,
        title: "No Contacts Added Yet",
        description: "Build your stakeholder directory by adding champions, economic buyers, and decision makers across your active deals.",
        actionLabel: "Add Contact",
        onAction: () => onOpenCreate("Add Contact"),
        dark
      }
    );
  }
  const filtered = contacts.filter((c) => {
    const matchesRole = roleFilter === "All" || c.badge === roleFilter;
    const q = localQuery.toLowerCase();
    const matchesQ = !q || c.name.toLowerCase().includes(q) || c.company.toLowerCase().includes(q) || (c.title || "").toLowerCase().includes(q);
    return matchesRole && matchesQ;
  });
  const badgeColor = (badge) => {
    if (badge === "Champion") return "bg-[#EAF8F1] text-[#2B875E]";
    if (badge === "Economic Buyer") return "bg-[#141514] text-white";
    if (badge === "Decision Maker") return "bg-amber-50 text-amber-800";
    return "bg-zinc-100 text-zinc-700";
  };
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-7 animate-fade-up flex flex-col ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-3 mb-5" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5" }, ["All", "Champion", "Economic Buyer", "Decision Maker", "Evaluator"].map((role) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: role,
      type: "button",
      onClick: () => setRoleFilter(role),
      className: `px-3 py-1 rounded-full text-xs font-medium cursor-pointer ${roleFilter === role ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
    },
    role
  ))), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 w-full sm:w-auto" }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "text",
      value: localQuery,
      onChange: (e) => setLocalQuery(e.target.value),
      placeholder: "Filter contacts...",
      className: `px-3 py-1.5 rounded-lg border text-xs outline-none flex-1 sm:w-52 ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
    }
  ), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onOpenCreate("Add Contact"),
      className: "inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer shrink-0"
    },
    /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
    /* @__PURE__ */ React.createElement("span", null, "Add")
  ))), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto flex-1" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-left border-collapse" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: `border-b text-[11px] uppercase tracking-wider ${dark ? "border-zinc-800 text-zinc-400" : "border-[#ECEEED] text-zinc-400"}` }, /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pr-4 font-medium" }, "Contact"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "Account"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "Buying Role"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "AE Owner"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pl-3 font-medium text-right" }, "Added"))), /* @__PURE__ */ React.createElement("tbody", { className: `divide-y text-[13px] ${dark ? "divide-zinc-800/80" : "divide-[#F1F2F1]"}` }, filtered.map((contact) => {
    const owner = repsById[contact.ownerId];
    return /* @__PURE__ */ React.createElement(
      "tr",
      {
        key: contact.id,
        onClick: () => onSelectContact(contact),
        className: `cursor-pointer transition-colors ${dark ? "hover:bg-zinc-800/60" : "hover:bg-[#F8F9F7]"}`
      },
      /* @__PURE__ */ React.createElement("td", { className: "py-3 pr-4" }, /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, contact.name), /* @__PURE__ */ React.createElement("div", { className: "text-[11.5px] text-zinc-400" }, contact.title, " \xB7 ", contact.email)),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3 font-medium" }, contact.company),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3" }, /* @__PURE__ */ React.createElement("span", { className: `text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${badgeColor(contact.badge)}` }, contact.badge)),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 px-3" }, owner ? /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement(Avatar, { name: owner.name, initials: owner.initials, sizeClass: "w-6 h-6 text-[10px]" }), /* @__PURE__ */ React.createElement("span", { className: "text-xs" }, owner.name)) : /* @__PURE__ */ React.createElement("span", { className: "text-xs text-zinc-400" }, "Unassigned")),
      /* @__PURE__ */ React.createElement("td", { className: "py-3 pl-3 text-right text-xs text-zinc-400" }, contact.lastActivity || "Just now")
    );
  })))));
}
function CompaniesModule({ companies, repsById, onSelectCompany, onOpenCreate, dark }) {
  const [tierFilter, setTierFilter] = useState("All");
  if (companies.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Building,
        title: "No Companies Tracked Yet",
        description: "Add customer and prospect organizations to monitor Annual Recurring Revenue (ARR), segment tiers, and account health.",
        actionLabel: "Add Company",
        onAction: () => onOpenCreate("Add Company"),
        dark
      }
    );
  }
  const filtered = companies.filter((c) => tierFilter === "All" || c.tier === tierFilter);
  const boughtCount = companies.filter((c) => c.fromBooks).length;
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-7 animate-fade-up flex flex-col ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-3 mb-5" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, ["All", "Enterprise", "Mid-Market", "Growth"].map((tier) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: tier,
      type: "button",
      onClick: () => setTierFilter(tier),
      className: `px-3 py-1 rounded-full text-xs font-medium cursor-pointer ${tierFilter === tier ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
    },
    tier
  ))), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onOpenCreate("Add Company"),
      className: "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
    /* @__PURE__ */ React.createElement("span", null, "Add Company")
  )), boughtCount > 0 && /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400 mb-4" }, boughtCount, " compan", boughtCount === 1 ? "y" : "ies", " with invoices from Acacia Books. Foreign-currency customers show their own currency and the converted ", CUR.code, " amount."), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" }, filtered.map((co) => {
    const owner = repsById[co.ownerId];
    return /* @__PURE__ */ React.createElement(
      "button",
      {
        key: co.id,
        type: "button",
        onClick: () => onSelectCompany(co),
        className: `text-left p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between ${dark ? "bg-zinc-900/70 border-zinc-800 hover:border-zinc-700" : "bg-[#FAFBF9] border-[#ECEEED] hover:border-zinc-300"}`
      },
      /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between gap-2 mb-2" }, /* @__PURE__ */ React.createElement("span", { className: `text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full ${co.tier === "Enterprise" ? "bg-[#141514] text-white" : "bg-[#EAF8F1] text-[#2B875E]"}` }, co.tier), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold text-[#2B875E] tabular-nums" }, co.health, "% health")), /* @__PURE__ */ React.createElement("div", { className: "text-sm font-bold" }, co.name), /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400 mt-0.5" }, co.industry || "General")),
      co.fromBooks && /* @__PURE__ */ React.createElement("div", { className: "mt-3 text-[11px] text-zinc-500 space-y-0.5" }, /* @__PURE__ */ React.createElement("div", { className: "font-semibold text-[#2B875E] tabular-nums" }, "Bought ", CUR.sym, fmtNum(co.boughtBase, 0), " \xB7 ", co.invoiceList.length, " invoice", co.invoiceList.length === 1 ? "" : "s"), co.currencies.filter((c) => c.code !== CUR.code).map((c) => /* @__PURE__ */ React.createElement("div", { key: c.code, className: "tabular-nums text-zinc-400" }, c.code, " ", fmtNum(c.original, 2), " \u2192 ", CUR.sym, fmtNum(c.base, 0))), co.balanceBase > 0.5 && /* @__PURE__ */ React.createElement("div", { className: "text-amber-600 tabular-nums" }, "Owes ", CUR.sym, fmtNum(co.balanceBase, 0))),
      /* @__PURE__ */ React.createElement("div", { className: "mt-4 pt-3 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400" }, co.fromBooks && co.industry === "Customer from Acacia Books" ? "Total invoiced" : "Annual Recurring Rev"), /* @__PURE__ */ React.createElement("div", { className: "text-xs font-bold tabular-nums" }, CUR.sym, fmtK(co.arrK), co.fromBooks && co.industry === "Customer from Acacia Books" ? "" : " ARR")), owner && /* @__PURE__ */ React.createElement(Avatar, { name: owner.name, initials: owner.initials, sizeClass: "w-7 h-7 text-[10px]" }))
    );
  })));
}
function DealsPipelineModule({ deals, invoices = [], repsById, onAdvanceStage, onOpenCreate, dark }) {
  const stages = ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won"];
  const openInvoices = invoices.filter((i) => !i.isPaid);
  const openInvoiceK = openInvoices.reduce((sum, i) => sum + i.balance / 1e3, 0);
  if (deals.length === 0 && invoices.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Filter,
        title: "Your Deals Pipeline is Empty",
        description: "Create your first opportunity to track deal stages from Discovery to Closed Won and automatically credit Account Executive attainment.",
        actionLabel: "Create Deal",
        onAction: () => onOpenCreate("New Deal"),
        dark
      }
    );
  }
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col min-h-0 animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400" }, "Total pipeline value:", " ", /* @__PURE__ */ React.createElement("span", { className: `font-bold ${dark ? "text-white" : "text-[#141514]"}` }, CUR.sym, fmtK(deals.reduce((sum, d) => sum + d.valueK, 0) + openInvoiceK)), " ", "across ", deals.length, " deal", deals.length === 1 ? "" : "s", invoices.length > 0 && ` + ${invoices.length} Books invoice${invoices.length === 1 ? "" : "s"} (${openInvoices.length} awaiting payment)`), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onOpenCreate("New Deal"),
      className: "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
    /* @__PURE__ */ React.createElement("span", null, "Add Deal")
  )), /* @__PURE__ */ React.createElement("div", { className: "flex-1 grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 min-h-0 overflow-x-auto" }, stages.map((stage, stageIdx) => {
    const stageDeals = deals.filter((d) => d.stage === stage);
    const stageInvoices = invoices.filter((i) => invoiceStage(i) === stage);
    const stageTotal = stageDeals.reduce((sum, d) => sum + d.valueK, 0) + stageInvoices.reduce((sum, i) => sum + (stage === "Closed Won" ? i.total : i.balance) / 1e3, 0);
    return /* @__PURE__ */ React.createElement(
      "div",
      {
        key: stage,
        className: `rounded-2xl border p-3.5 flex flex-col min-h-[320px] ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}`
      },
      /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between pb-2.5 mb-3 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement("span", { className: `w-2 h-2 rounded-full ${stage === "Closed Won" ? "bg-[#44B684]" : "bg-zinc-400"}` }), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold" }, stage), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, "(", stageDeals.length + stageInvoices.length, ")")), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold tabular-nums" }, CUR.sym, fmtK(stageTotal))),
      /* @__PURE__ */ React.createElement("div", { className: "space-y-2.5 flex-1 overflow-y-auto" }, stageInvoices.map((inv) => {
        const foreign = inv.currency !== inv.baseCurrency;
        const overdue = invoiceOverdue(inv);
        const shown = inv.isPaid ? inv.total : inv.balance;
        const shownOrig = inv.isPaid ? inv.totalOriginal : inv.balanceOriginal;
        return /* @__PURE__ */ React.createElement(
          "div",
          {
            key: `inv-${inv.id}`,
            className: `p-3 rounded-xl border transition-colors ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}`
          },
          /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold leading-snug" }, inv.customer || "Unknown customer"), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold tabular-nums text-[#2B875E] shrink-0 text-right" }, foreign ? fmtInvMoney(shownOrig, inv.currency, false) : fmtInvMoney(shown, inv.currency, true))),
          /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between gap-2 mt-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, "Invoice ", inv.number || "\u2014"), foreign && /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] text-zinc-400 tabular-nums" }, "\u2248 ", fmtInvMoney(shown, inv.currency, true))),
          inv.items.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400 mt-1 truncate", title: inv.items.join(", ") }, inv.items.join(", "), inv.itemCount > inv.items.length ? ` +${inv.itemCount - inv.items.length}` : ""),
          /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400 mt-1 tabular-nums" }, "Total ", foreign ? `${fmtInvMoney(inv.totalOriginal, inv.currency, false)} (\u2248 ${fmtInvMoney(inv.total, inv.currency, true)})` : fmtInvMoney(inv.total, inv.currency, true), !inv.isPaid && inv.paid > 0 && ` \xB7 paid ${foreign ? fmtInvMoney(inv.paidOriginal, inv.currency, false) : fmtInvMoney(inv.paid, inv.currency, true)}`),
          /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mt-3 pt-2 border-t border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] text-zinc-400" }, inv.date || "", inv.salesPerson ? ` \xB7 ${inv.salesPerson}` : ""), /* @__PURE__ */ React.createElement("span", { className: `text-[10px] font-semibold px-2 py-0.5 rounded-full ${inv.isPaid ? "bg-[#EAF8F1] text-[#2B875E]" : overdue ? "bg-red-100 text-red-700" : "bg-zinc-200/70 text-zinc-600"}` }, overdue ? "Overdue" : inv.status))
        );
      }), stageDeals.map((deal) => {
        const owner = repsById[deal.ownerId];
        return /* @__PURE__ */ React.createElement(
          "div",
          {
            key: deal.id,
            className: `p-3 rounded-xl border transition-colors ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}`
          },
          /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold leading-snug" }, deal.company), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold tabular-nums text-[#2B875E] shrink-0" }, CUR.sym, fmtK(deal.valueK))),
          /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 mt-0.5" }, deal.title),
          /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mt-3 pt-2 border-t border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, owner && /* @__PURE__ */ React.createElement(Avatar, { name: owner.name, initials: owner.initials, sizeClass: "w-5 h-5 text-[9px]" }), /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] text-zinc-400" }, deal.closeDate || `${deal.prob}% prob`)), stageIdx < stages.length - 1 && /* @__PURE__ */ React.createElement(
            "button",
            {
              type: "button",
              onClick: () => onAdvanceStage(deal.id, stages[stageIdx + 1]),
              title: `Move to ${stages[stageIdx + 1]}`,
              className: `text-[10.5px] font-semibold px-2 py-0.5 rounded-md transition-colors cursor-pointer ${dark ? "bg-zinc-800 text-zinc-200 hover:bg-zinc-700" : "bg-white border border-[#E5E7E5] text-[#141514] hover:bg-zinc-100"}`
            },
            "Advance \u2192"
          ))
        );
      }))
    );
  })));
}
function SalesAnalyticsModule({ reps, deals, onOpenCreate, dark }) {
  if (reps.length === 0 && deals.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.TrendUp,
        title: "No Analytics Data Available Yet",
        description: "Sales Analytics dynamically calculates ACV, win rates, and regional bookings once you add Account Executives or pipeline deals.",
        actionLabel: "Add Account Executive",
        onAction: () => onOpenCreate("Add Rep"),
        secondaryLabel: "Create Deal",
        onSecondaryAction: () => onOpenCreate("New Deal"),
        dark
      }
    );
  }
  const closedDeals = deals.filter((d) => d.stage === "Closed Won");
  const totalWonCount = Math.max(
    closedDeals.length,
    reps.reduce((s, r) => s + (r.wonCount || 0), 0)
  );
  const totalBookingsK = Math.max(
    closedDeals.reduce((s, d) => s + d.valueK, 0),
    reps.reduce((s, r) => s + (r.closedWonK || 0), 0)
  );
  const avgAcvK = totalWonCount > 0 ? (totalBookingsK / totalWonCount).toFixed(1) : "0.0";
  const blendedWinRate = reps.length > 0 ? (reps.reduce((s, r) => s + (r.winRate || 0), 0) / reps.length).toFixed(1) : deals.length > 0 ? (closedDeals.length / deals.length * 100).toFixed(1) : "0.0";
  const regionMap = {};
  reps.forEach((r) => {
    const reg = r.region || "Global";
    if (!regionMap[reg]) regionMap[reg] = { region: reg, bookingsK: 0, winRateSum: 0, count: 0 };
    regionMap[reg].bookingsK += r.closedWonK || 0;
    regionMap[reg].winRateSum += r.winRate || 0;
    regionMap[reg].count += 1;
  });
  const regionList = Object.values(regionMap).map((item) => ({
    region: item.region,
    bookingsK: item.bookingsK,
    winRate: item.count > 0 ? Math.round(item.winRateSum / item.count) : 0
  }));
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-5 animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-3 gap-4" }, [
    { label: "Total Closed Bookings", value: `${CUR.sym}${fmtK(totalBookingsK)}`, sub: `${totalWonCount} closed-won deals` },
    { label: "Average Deal Size (ACV)", value: `${CUR.sym}${fmtK(avgAcvK)}`, sub: "Computed from closed wins" },
    { label: "Blended Team Win Rate", value: `${blendedWinRate}%`, sub: `Across ${reps.length} Account Executives` }
  ].map((m) => /* @__PURE__ */ React.createElement("div", { key: m.label, className: `rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400" }, m.label), /* @__PURE__ */ React.createElement("div", { className: "text-2xl font-bold mt-1.5 tabular-nums" }, m.value), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-[#2B875E] font-medium mt-1" }, m.sub)))), /* @__PURE__ */ React.createElement("div", { className: "flex-1 grid grid-cols-1 lg:grid-cols-2 gap-5" }, /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-5 sm:p-6 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Win Rate & Bookings by Region"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5 mb-5" }, "Aggregated from your Account Executives"), regionList.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400" }, "Add Account Executives with region assignments to view regional analytics.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-4" }, regionList.map((r) => /* @__PURE__ */ React.createElement("div", { key: r.region }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between text-xs mb-1.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, r.region, " Territory"), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400 tabular-nums" }, CUR.sym, fmtK(r.bookingsK), " \xB7 ", /* @__PURE__ */ React.createElement("strong", { className: dark ? "text-white" : "text-[#141514]" }, r.winRate, "%"), " win rate")), /* @__PURE__ */ React.createElement("div", { className: `w-full h-2.5 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-[#EEF0EF]"}` }, /* @__PURE__ */ React.createElement("div", { className: "h-full rounded-full bg-[#8BE0B0]", style: { width: `${Math.min(100, r.winRate * 2)}%` } })))))), /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-5 sm:p-6 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Pipeline Funnel Summary"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5 mb-5" }, "Active deal breakdown across stages"), deals.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400" }, "Create deals in Deals Pipeline to view funnel conversion metrics.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-3" }, ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won"].map((st) => {
    const stDeals = deals.filter((d) => d.stage === st);
    const sumK = stDeals.reduce((s, d) => s + d.valueK, 0);
    return /* @__PURE__ */ React.createElement("div", { key: st, className: `p-3 rounded-xl border flex items-center justify-between ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold" }, st), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, stDeals.length, " opportunities")), /* @__PURE__ */ React.createElement("span", { className: "text-sm font-bold tabular-nums" }, CUR.sym, fmtK(sumK)));
  })))));
}
function EmailPerformanceModule({ sequences, onToggleSequence, onOpenCreate, dark }) {
  if (sequences.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Mail,
        title: "No Outreach Sequences Yet",
        description: "Create an outbound or inbound email sequence to track prospect enrollment, open rates, reply rates, and meetings booked.",
        actionLabel: "New Sequence",
        onAction: () => onOpenCreate("New Sequence"),
        dark
      }
    );
  }
  const avgOpen = (sequences.reduce((s, q) => s + q.openRate, 0) / sequences.length).toFixed(1);
  const avgReply = (sequences.reduce((s, q) => s + q.replyRate, 0) / sequences.length).toFixed(1);
  const totalMeetings = sequences.reduce((s, q) => s + q.meetings, 0);
  const totalEnrolled = sequences.reduce((s, q) => s + q.enrolled, 0);
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-5 animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 lg:grid-cols-4 gap-4" }, [
    { label: "Avg Open Rate", value: `${avgOpen}%`, badge: `${sequences.length} sequences` },
    { label: "Avg Reply Rate", value: `${avgReply}%`, badge: "Tracked" },
    { label: "Meetings Booked", value: `${totalMeetings}`, badge: "Total" },
    { label: "Enrolled Prospects", value: `${totalEnrolled}`, badge: "Active pool" }
  ].map((stat) => /* @__PURE__ */ React.createElement("div", { key: stat.label, className: `rounded-2xl border p-5 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400" }, stat.label), /* @__PURE__ */ React.createElement("div", { className: "flex items-baseline justify-between mt-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-2xl font-bold tabular-nums" }, stat.value), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, stat.badge))))), /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-6 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Outreach Sequence Performance"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, "Toggle sequence status between Active and Paused")), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onOpenCreate("New Sequence"),
      className: "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
    /* @__PURE__ */ React.createElement("span", null, "New Sequence")
  )), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-left border-collapse" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: `border-b text-[11px] uppercase tracking-wider ${dark ? "border-zinc-800 text-zinc-400" : "border-[#ECEEED] text-zinc-400"}` }, /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pr-4 font-medium" }, "Sequence Name"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "Segment"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium" }, "Status"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Prospects"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Open Rate"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 px-3 font-medium text-right" }, "Reply Rate"), /* @__PURE__ */ React.createElement("th", { className: "py-2.5 pl-3 font-medium text-right" }, "Meetings"))), /* @__PURE__ */ React.createElement("tbody", { className: `divide-y text-[13px] ${dark ? "divide-zinc-800/80" : "divide-[#F1F2F1]"}` }, sequences.map((seq) => /* @__PURE__ */ React.createElement("tr", { key: seq.id }, /* @__PURE__ */ React.createElement("td", { className: "py-3.5 pr-4 font-semibold" }, seq.name), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 px-3 text-zinc-400 text-xs" }, seq.segment || "General"), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 px-3" }, /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onToggleSequence(seq.id),
      className: `text-[11px] font-semibold px-2.5 py-0.5 rounded-full cursor-pointer transition-colors ${seq.status === "Active" ? "bg-[#EAF8F1] text-[#2B875E]" : "bg-amber-50 text-amber-800"}`
    },
    seq.status
  )), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 px-3 text-right tabular-nums" }, seq.enrolled), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 px-3 text-right tabular-nums" }, seq.openRate, "%"), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 px-3 text-right tabular-nums font-medium" }, seq.replyRate, "%"), /* @__PURE__ */ React.createElement("td", { className: "py-3.5 pl-3 text-right tabular-nums font-bold text-[#2B875E]" }, seq.meetings))))))));
}
function ReportsModule({ reps, deals, companies, onRunReport, onExportCsv, dark }) {
  const hasData = reps.length > 0 || deals.length > 0 || companies.length > 0;
  const reportTemplates = [
    {
      id: "rep-quota",
      title: "Rep Quota Attainment Report",
      category: "Compensation",
      rows: `${reps.length} Account Executives`,
      summary: "Live breakdown of assigned quota, closed-won bookings, attainment percentage, and surplus/gap per rep."
    },
    {
      id: "rep-pipeline",
      title: "Active Deals Pipeline Audit",
      category: "Pipeline Hygiene",
      rows: `${deals.length} Deals \xB7 ${CUR.sym}${fmtK(deals.reduce((s, d) => s + d.valueK, 0))} Total`,
      summary: "Exports all active opportunities across Discovery, Qualification, Proposal, Negotiation, and Closed Won."
    },
    {
      id: "rep-accounts",
      title: "Account Portfolio & ARR Ledger",
      category: "Executive",
      rows: `${companies.length} Companies \xB7 ${CUR.sym}${fmtK(companies.reduce((s, c) => s + (c.arrK || 0), 0))} ARR`,
      summary: "Summarizes active customer accounts, industry segments, health scores, and annual recurring revenue."
    }
  ];
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-5 animate-fade-up" }, !hasData && /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-4 text-xs flex items-center justify-between ${dark ? "bg-[#181919] border-zinc-800 text-zinc-300" : "bg-white border-[#E6E8E5] text-zinc-600"}` }, /* @__PURE__ */ React.createElement("span", null, "Your workspace currently has 0 records. Reports will automatically populate as you add reps, deals, and accounts.")), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-5" }, reportTemplates.map((rep) => /* @__PURE__ */ React.createElement("div", { key: rep.id, className: `rounded-2xl border p-6 flex flex-col justify-between ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-3" }, /* @__PURE__ */ React.createElement("span", { className: `text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${dark ? "bg-zinc-800 text-zinc-300" : "bg-[#F4F5F2] text-zinc-600"}` }, rep.category), /* @__PURE__ */ React.createElement("span", { className: "text-xs text-zinc-400" }, "Live sync")), /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, rep.title), /* @__PURE__ */ React.createElement("div", { className: "text-xs font-medium text-[#2B875E] mt-1" }, rep.rows), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 leading-relaxed mt-2.5" }, rep.summary)), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5 mt-6 pt-4 border-t border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onRunReport(rep),
      className: "px-4 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    "Preview"
  ), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => onExportCsv(rep),
      className: `inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium cursor-pointer ${dark ? "border-zinc-700 text-zinc-300 hover:bg-zinc-800" : "border-[#E5E7E5] text-zinc-700 hover:bg-zinc-50"}`
    },
    /* @__PURE__ */ React.createElement(Icons.Download, null),
    /* @__PURE__ */ React.createElement("span", null, "acacia-report.csv")
  ))))));
}
const TASK_TYPES = ["Task", "Call", "Meeting", "Email", "Follow-up", "Demo"];
const TASK_PRIORITIES = ["Low", "Normal", "High", "Urgent"];
const PRIORITY_RANK = { Urgent: 0, High: 1, Normal: 2, Low: 3 };
const BUCKET_ORDER = ["Overdue", "Today", "Upcoming", "No date", "Done"];
function todayISO() {
  return toISODate(/* @__PURE__ */ new Date());
}
function addDaysISO(n) {
  const d = /* @__PURE__ */ new Date();
  d.setDate(d.getDate() + n);
  return toISODate(d);
}
function daysBetween(aISO, bISO) {
  const a = fromISODate(aISO);
  const b = fromISODate(bISO);
  if (!a || !b) return 0;
  return Math.round((a - b) / 864e5);
}
function taskDueISO(t) {
  if (t.dueDate) return t.dueDate;
  const m = /^t-(\d{12,})$/.exec(String(t.id));
  if (m && /^today$/i.test(String(t.due || "Today"))) return toISODate(new Date(Number(m[1])));
  return "";
}
function taskBucket(t) {
  if (t.done) return "Done";
  const due = taskDueISO(t);
  if (due) {
    const diff = daysBetween(due, todayISO());
    return diff < 0 ? "Overdue" : diff === 0 ? "Today" : "Upcoming";
  }
  return ["Overdue", "Today", "Upcoming"].includes(t.bucket) ? t.bucket : "No date";
}
function dueLabel(t) {
  const due = taskDueISO(t);
  if (!due) return t.due && !/^today$/i.test(t.due) ? t.due : "No due date";
  const diff = daysBetween(due, todayISO());
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const nice = fromISODate(due).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return diff < 0 && !t.done ? `${nice} \xB7 ${-diff}d overdue` : nice;
}
function invBalanceText(inv) {
  return inv.currency === inv.baseCurrency ? fmtInvMoney(inv.balance, inv.currency, true) : `${fmtInvMoney(inv.balanceOriginal, inv.currency, false)} (\u2248 ${fmtInvMoney(inv.balance, inv.currency, true)})`;
}
function newTaskId() {
  return `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}
function TasksModule({
  tasks,
  repsById,
  reps = [],
  teams = [],
  deals = [],
  companies = [],
  followUps = [],
  defaultOwnerId = "",
  presetTeam = "",
  onToggleTask,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  dark
}) {
  const [statusFilter, setStatusFilter] = useState("Open");
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [assigneeFilter, setAssigneeFilter] = useState("All");
  const [teamFilter, setTeamFilter] = useState(presetTeam || "All");
  const [sortBy, setSortBy] = useState("due");
  const [showMore, setShowMore] = useState(false);
  const [showFollow, setShowFollow] = useState(true);
  const blank = () => ({
    title: "",
    type: "Task",
    priority: "Normal",
    dueDate: todayISO(),
    ownerId: defaultOwnerId || "",
    teamId: "",
    link: "",
    notes: ""
  });
  const [draft, setDraft] = useState(blank);
  const [edit, setEdit] = useState(null);
  useEffect(() => {
    setTeamFilter(presetTeam || "All");
    if (presetTeam) setStatusFilter("Open");
  }, [presetTeam]);
  const teamsById = {};
  teams.forEach((t) => {
    teamsById[t.id] = t;
  });
  const inputCls = `px-3 py-2 rounded-xl border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`;
  const muted = "text-zinc-400";
  const parseLink = (val) => {
    if (!val) return null;
    const idx = val.indexOf(":");
    const kind = val.slice(0, idx);
    const id = val.slice(idx + 1);
    if (kind === "deal") {
      const d = deals.find((x) => String(x.id) === id);
      return { type: "deal", id, label: d ? `${d.company}${d.title ? " \u2014 " + d.title : ""}` : id };
    }
    return { type: "company", id, label: id };
  };
  const linkValue = (l) => l && (l.type === "deal" || l.type === "company") ? `${l.type}:${l.id}` : "";
  const rows = useMemo(
    () => tasks.map((t) => ({
      t,
      bucket: taskBucket(t),
      due: taskDueISO(t)
    })),
    [tasks]
  );
  const counts = { Open: 0, Overdue: 0, Today: 0, Upcoming: 0, "No date": 0, Done: 0, All: rows.length };
  rows.forEach((r) => {
    counts[r.bucket] += 1;
    if (r.bucket !== "Done") counts.Open += 1;
  });
  const weekAgo = addDaysISO(-7);
  const doneThisWeek = rows.filter((r) => r.t.done && (r.t.completedAt || "").slice(0, 10) >= weekAgo).length;
  const completionRate = rows.length ? Math.round(counts.Done / rows.length * 100) : 0;
  const needle = q.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (statusFilter === "Open" && r.bucket === "Done") return false;
    if (statusFilter !== "Open" && statusFilter !== "All" && r.bucket !== statusFilter) return false;
    if (typeFilter !== "All" && (r.t.type || "Task") !== typeFilter) return false;
    if (assigneeFilter === "Mine" && r.t.ownerId !== defaultOwnerId) return false;
    if (assigneeFilter === "Unassigned" && r.t.ownerId) return false;
    if (assigneeFilter !== "All" && assigneeFilter !== "Mine" && assigneeFilter !== "Unassigned" && r.t.ownerId !== assigneeFilter) return false;
    if (teamFilter !== "All" && r.t.teamId !== teamFilter) return false;
    if (needle) {
      const hay = [r.t.title, r.t.notes, r.t.link && r.t.link.label, (repsById[r.t.ownerId] || {}).name].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  }).sort((a, b) => {
    const pa = PRIORITY_RANK[a.t.priority] ?? 2;
    const pb = PRIORITY_RANK[b.t.priority] ?? 2;
    if (sortBy === "priority") return pa - pb || (a.due || "9999").localeCompare(b.due || "9999");
    if (sortBy === "newest") return String(b.t.createdAt || b.t.id).localeCompare(String(a.t.createdAt || a.t.id));
    return (a.due || "9999").localeCompare(b.due || "9999") || pa - pb;
  });
  const groups = BUCKET_ORDER.map((b) => ({
    bucket: b,
    items: filtered.filter((r) => r.bucket === b).sort((x, y) => b === "Done" ? String(y.t.completedAt || "").localeCompare(String(x.t.completedAt || "")) : 0)
  })).filter((g) => g.items.length > 0);
  const bucketTone = {
    Overdue: "text-red-600",
    Today: "text-[#2B875E]",
    Upcoming: dark ? "text-zinc-300" : "text-zinc-600",
    "No date": muted,
    Done: muted
  };
  const handleCreate = (e) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    onAddTask({
      title: draft.title.trim(),
      type: draft.type,
      priority: draft.priority,
      dueDate: draft.dueDate,
      ownerId: draft.ownerId,
      teamId: draft.teamId,
      link: parseLink(draft.link),
      notes: draft.notes.trim()
    });
    setDraft({ ...blank(), type: draft.type, ownerId: draft.ownerId });
  };
  const openFollowUps = followUps.filter(
    (f) => !tasks.some((t) => !t.done && t.link && t.link.type === "invoice" && t.link.id === f.inv.id)
  );
  const createFollowUp = (f) => onAddTask(
    {
      title: `Follow up ${f.inv.customer || "customer"} \u2014 invoice ${f.inv.number || ""}`.trim(),
      type: "Follow-up",
      priority: "High",
      dueDate: todayISO(),
      ownerId: f.ownerId || "",
      teamId: "",
      link: { type: "invoice", id: f.inv.id, label: `${f.inv.customer} \xB7 ${f.inv.number}` },
      notes: `Outstanding ${invBalanceText(f.inv)} on invoice ${f.inv.number} (dated ${f.inv.date}).`
    },
    true
  );
  const typeTone = (type) => type === "Call" ? "bg-sky-50 text-sky-700" : type === "Meeting" ? "bg-violet-50 text-violet-700" : type === "Email" ? "bg-amber-50 text-amber-800" : type === "Follow-up" ? "bg-rose-50 text-rose-700" : type === "Demo" ? "bg-indigo-50 text-indigo-700" : dark ? "bg-zinc-800 text-zinc-300" : "bg-zinc-100 text-zinc-600";
  const statCards = [
    { key: "Open", label: "Open", value: counts.Open, tone: "" },
    { key: "Overdue", label: "Overdue", value: counts.Overdue, tone: counts.Overdue ? "text-red-600" : "" },
    { key: "Today", label: "Due today", value: counts.Today, tone: "text-[#2B875E]" },
    { key: "Done", label: `Done \xB7 ${doneThisWeek} this week`, value: `${completionRate}%`, tone: "" }
  ];
  const field = (label, node) => /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, label), node);
  return /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col gap-4 animate-fade-up min-h-0" }, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 lg:grid-cols-4 gap-3" }, statCards.map((s) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: s.key,
      type: "button",
      onClick: () => setStatusFilter(s.key),
      className: `text-left p-4 rounded-2xl border cursor-pointer transition-colors ${statusFilter === s.key ? dark ? "border-zinc-500 bg-zinc-900" : "border-[#141514] bg-white" : dark ? "border-zinc-800 bg-[#181919]" : "border-[#E6E8E5] bg-white"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, s.label),
    /* @__PURE__ */ React.createElement("div", { className: `text-2xl font-bold tabular-nums mt-0.5 ${s.tone}` }, s.value)
  ))), openFollowUps.length > 0 && /* @__PURE__ */ React.createElement("div", { className: `rounded-2xl border p-4 ${dark ? "bg-[#181919] border-zinc-800" : "bg-[#FFFBF2] border-[#F3E3BC]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between gap-3" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setShowFollow((v) => !v), className: "text-xs font-bold cursor-pointer text-left" }, openFollowUps.length, " overdue invoice", openFollowUps.length === 1 ? "" : "s", " from Acacia Books need a follow-up ", showFollow ? "\u25BE" : "\u25B8"), showFollow && openFollowUps.length > 1 && /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => openFollowUps.slice(0, 10).forEach((f) => createFollowUp(f)),
      className: "px-3 py-1 rounded-full bg-[#141514] text-white text-[11px] font-medium cursor-pointer shrink-0"
    },
    "Create all",
    openFollowUps.length > 10 ? " (first 10)" : ""
  )), showFollow && /* @__PURE__ */ React.createElement("div", { className: "mt-3 space-y-2" }, openFollowUps.slice(0, 6).map((f) => /* @__PURE__ */ React.createElement("div", { key: f.inv.id, className: "flex items-center justify-between gap-3 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, f.inv.customer || "Customer"), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, " \xB7 ", f.inv.number, " \xB7 ", invBalanceText(f.inv), " due")), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: () => createFollowUp(f),
      className: `px-3 py-1 rounded-full border text-[11px] font-medium cursor-pointer shrink-0 ${dark ? "border-zinc-700 text-zinc-200" : "border-zinc-300 text-zinc-700 bg-white"}`
    },
    "+ Follow-up task"
  ))), openFollowUps.length > 6 && /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "+ ", openFollowUps.length - 6, " more overdue invoices"))), /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-6 flex flex-col min-h-0 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("form", { onSubmit: handleCreate, className: "mb-5 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "text",
      value: draft.title,
      onChange: (e) => setDraft({ ...draft, title: e.target.value }),
      placeholder: "Add a call, meeting, follow-up or action item...",
      className: `flex-1 min-w-[180px] ${inputCls}`
    }
  ), /* @__PURE__ */ React.createElement("select", { value: draft.type, onChange: (e) => setDraft({ ...draft, type: e.target.value }), "aria-label": "Type", className: inputCls }, TASK_TYPES.map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, t))), /* @__PURE__ */ React.createElement("input", { type: "date", value: draft.dueDate, onChange: (e) => setDraft({ ...draft, dueDate: e.target.value }), "aria-label": "Due date", className: inputCls }), /* @__PURE__ */ React.createElement("select", { value: draft.ownerId, onChange: (e) => setDraft({ ...draft, ownerId: e.target.value }), "aria-label": "Assignee", className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Unassigned"), reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "px-4 py-2 rounded-xl bg-[#141514] text-white font-medium cursor-pointer shrink-0" }, "+ Add")), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setShowMore((v) => !v), className: "mt-2 text-zinc-400 hover:underline cursor-pointer" }, showMore ? "Fewer details \u25B4" : "More details (priority, team, link, notes) \u25BE"), showMore && /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3" }, field("Priority", /* @__PURE__ */ React.createElement("select", { value: draft.priority, onChange: (e) => setDraft({ ...draft, priority: e.target.value }), className: `w-full ${inputCls}` }, TASK_PRIORITIES.map((p) => /* @__PURE__ */ React.createElement("option", { key: p, value: p }, p)))), field("Team", /* @__PURE__ */ React.createElement("select", { value: draft.teamId, onChange: (e) => setDraft({ ...draft, teamId: e.target.value }), className: `w-full ${inputCls}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "No team"), teams.map((t) => /* @__PURE__ */ React.createElement("option", { key: t.id, value: t.id }, t.name)))), field("Linked to", /* @__PURE__ */ React.createElement("select", { value: draft.link, onChange: (e) => setDraft({ ...draft, link: e.target.value }), className: `w-full ${inputCls}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Nothing"), deals.length > 0 && /* @__PURE__ */ React.createElement("optgroup", { label: "Deals" }, deals.map((d) => /* @__PURE__ */ React.createElement("option", { key: d.id, value: `deal:${d.id}` }, d.company, d.title ? ` \u2014 ${d.title}` : ""))), companies.length > 0 && /* @__PURE__ */ React.createElement("optgroup", { label: "Companies" }, companies.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: `company:${c.name}` }, c.name))))), /* @__PURE__ */ React.createElement("div", { className: "sm:col-span-2 lg:col-span-4" }, field("Notes", /* @__PURE__ */ React.createElement("textarea", { rows: 2, value: draft.notes, onChange: (e) => setDraft({ ...draft, notes: e.target.value }), placeholder: "Details, what to say, outcome expected...", className: `w-full ${inputCls}` }))))), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 mb-4 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5" }, ["Open", "Overdue", "Today", "Upcoming", "No date", "Done", "All"].map((b) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: b,
      type: "button",
      onClick: () => setStatusFilter(b),
      className: `px-3 py-1 rounded-full font-medium cursor-pointer ${statusFilter === b ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
    },
    b,
    " ",
    /* @__PURE__ */ React.createElement("span", { className: "opacity-60" }, counts[b])
  ))), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 ml-auto" }, /* @__PURE__ */ React.createElement("input", { type: "text", value: q, onChange: (e) => setQ(e.target.value), placeholder: "Search tasks...", className: `w-36 ${inputCls}` }), /* @__PURE__ */ React.createElement("select", { value: typeFilter, onChange: (e) => setTypeFilter(e.target.value), "aria-label": "Filter by type", className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "All" }, "All types"), TASK_TYPES.map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, t))), /* @__PURE__ */ React.createElement("select", { value: assigneeFilter, onChange: (e) => setAssigneeFilter(e.target.value), "aria-label": "Filter by assignee", className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "All" }, "Everyone"), defaultOwnerId && /* @__PURE__ */ React.createElement("option", { value: "Mine" }, "My tasks"), /* @__PURE__ */ React.createElement("option", { value: "Unassigned" }, "Unassigned"), reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))), teams.length > 0 && /* @__PURE__ */ React.createElement("select", { value: teamFilter, onChange: (e) => setTeamFilter(e.target.value), "aria-label": "Filter by team", className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "All" }, "All teams"), teams.map((t) => /* @__PURE__ */ React.createElement("option", { key: t.id, value: t.id }, t.name))), /* @__PURE__ */ React.createElement("select", { value: sortBy, onChange: (e) => setSortBy(e.target.value), "aria-label": "Sort", className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "due" }, "Sort: due date"), /* @__PURE__ */ React.createElement("option", { value: "priority" }, "Sort: priority"), /* @__PURE__ */ React.createElement("option", { value: "newest" }, "Sort: newest")))), groups.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "flex-1 flex flex-col items-center justify-center py-12 text-center" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold" }, tasks.length === 0 ? "No Tasks in Queue" : "No tasks match these filters"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-1" }, tasks.length === 0 ? "Add a call, meeting or follow-up above to start your action queue." : "Try another status or clear the search.")) : /* @__PURE__ */ React.createElement("div", { className: "flex-1 overflow-y-auto space-y-5" }, groups.map((g) => /* @__PURE__ */ React.createElement("div", { key: g.bucket }, /* @__PURE__ */ React.createElement("div", { className: `text-[11px] font-bold uppercase tracking-wide mb-2 ${bucketTone[g.bucket]}` }, g.bucket, " ", /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400 font-medium" }, "\xB7 ", g.items.length)), /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, g.items.map(({ t: task }) => {
    const owner = repsById[task.ownerId];
    const team = teamsById[task.teamId];
    const overdue = !task.done && taskBucket(task) === "Overdue";
    return /* @__PURE__ */ React.createElement(
      "div",
      {
        key: task.id,
        className: `flex items-start justify-between gap-3 p-3.5 rounded-xl border transition-colors ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}`
      },
      /* @__PURE__ */ React.createElement("div", { className: "flex items-start gap-3 min-w-0" }, /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "checkbox",
          checked: !!task.done,
          onChange: () => onToggleTask(task.id),
          "aria-label": "Mark done",
          className: "w-4 h-4 mt-0.5 rounded accent-[#141514] cursor-pointer shrink-0"
        }
      ), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 cursor-pointer", onClick: () => setEdit({ ...task, linkVal: linkValue(task.link), dueDate: taskDueISO(task) || "" }) }, /* @__PURE__ */ React.createElement("div", { className: `text-xs font-semibold ${task.done ? "line-through text-zinc-400" : ""}` }, task.title), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5 mt-1" }, /* @__PURE__ */ React.createElement("span", { className: `text-[10px] font-semibold px-2 py-0.5 rounded-full ${typeTone(task.type || "Task")}` }, task.type || "Task"), task.link && task.link.label && /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] text-zinc-400 truncate max-w-[220px]", title: task.link.label }, task.link.type === "deal" ? "Deal" : task.link.type === "invoice" ? "Invoice" : "Company", ": ", task.link.label), task.notes && /* @__PURE__ */ React.createElement("span", { className: "text-[10.5px] text-zinc-400 truncate max-w-[260px]", title: task.notes }, "\xB7 ", task.notes)))),
      /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 shrink-0 flex-wrap justify-end" }, /* @__PURE__ */ React.createElement("span", { className: `text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${task.priority === "Urgent" ? "bg-red-50 text-red-700" : task.priority === "High" ? "bg-amber-50 text-amber-800" : dark ? "bg-zinc-800 text-zinc-300" : "bg-zinc-100 text-zinc-600"}` }, task.priority || "Normal"), team && /* @__PURE__ */ React.createElement("span", { className: `text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${dark ? "bg-zinc-800 text-zinc-300" : "bg-[#EAF8F1] text-[#2B875E]"}` }, team.name), /* @__PURE__ */ React.createElement("span", { className: `text-[11px] tabular-nums ${overdue ? "text-red-600 font-semibold" : "text-zinc-400"}` }, dueLabel(task)), owner && /* @__PURE__ */ React.createElement(Avatar, { name: owner.name, initials: owner.initials, sizeClass: "w-6 h-6 text-[10px]" }), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setEdit({ ...task, linkVal: linkValue(task.link), dueDate: taskDueISO(task) || "" }), className: "text-[11px] text-zinc-400 hover:text-zinc-700 cursor-pointer" }, "Edit"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => onDeleteTask(task.id), "aria-label": "Delete task", className: "p-1 text-zinc-400 hover:text-red-500 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Trash, null)))
    );
  })))))), edit && /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-center justify-center p-4" }, /* @__PURE__ */ React.createElement("div", { onClick: () => setEdit(null), className: "fixed inset-0 bg-black/30" }), /* @__PURE__ */ React.createElement(
    "form",
    {
      onSubmit: (e) => {
        e.preventDefault();
        if (!edit.title.trim()) return;
        const keepLink = edit.link && edit.link.type === "invoice" ? edit.link : parseLink(edit.linkVal);
        onUpdateTask(edit.id, {
          title: edit.title.trim(),
          type: edit.type || "Task",
          priority: edit.priority || "Normal",
          dueDate: edit.dueDate || "",
          due: edit.dueDate ? "" : edit.due,
          ownerId: edit.ownerId || "",
          teamId: edit.teamId || "",
          link: keepLink,
          notes: (edit.notes || "").trim()
        });
        setEdit(null);
      },
      className: `relative z-10 w-full max-w-lg rounded-2xl border p-6 text-xs space-y-3 max-h-[90vh] overflow-y-auto ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between" }, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-semibold tracking-tight" }, "Edit task"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setEdit(null), className: "p-1.5 text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))),
    field("Title *", /* @__PURE__ */ React.createElement("input", { type: "text", required: true, autoFocus: true, value: edit.title, onChange: (e) => setEdit({ ...edit, title: e.target.value }), className: `w-full ${inputCls}` })),
    /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, field("Type", /* @__PURE__ */ React.createElement("select", { value: edit.type || "Task", onChange: (e) => setEdit({ ...edit, type: e.target.value }), className: `w-full ${inputCls}` }, TASK_TYPES.map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, t)))), field("Priority", /* @__PURE__ */ React.createElement("select", { value: edit.priority === "Medium" ? "Normal" : edit.priority || "Normal", onChange: (e) => setEdit({ ...edit, priority: e.target.value }), className: `w-full ${inputCls}` }, TASK_PRIORITIES.map((p) => /* @__PURE__ */ React.createElement("option", { key: p, value: p }, p)))), field("Due date", /* @__PURE__ */ React.createElement("input", { type: "date", value: edit.dueDate || "", onChange: (e) => setEdit({ ...edit, dueDate: e.target.value }), className: `w-full ${inputCls}` })), field("Assignee", /* @__PURE__ */ React.createElement("select", { value: edit.ownerId || "", onChange: (e) => setEdit({ ...edit, ownerId: e.target.value }), className: `w-full ${inputCls}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Unassigned"), reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))))),
    teams.length > 0 && field("Team", /* @__PURE__ */ React.createElement("select", { value: edit.teamId || "", onChange: (e) => setEdit({ ...edit, teamId: e.target.value }), className: `w-full ${inputCls}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "No team"), teams.map((t) => /* @__PURE__ */ React.createElement("option", { key: t.id, value: t.id }, t.name)))),
    edit.link && edit.link.type === "invoice" ? field("Linked to", /* @__PURE__ */ React.createElement("div", { className: "text-zinc-400" }, "Invoice: ", edit.link.label)) : field("Linked to", /* @__PURE__ */ React.createElement("select", { value: edit.linkVal || "", onChange: (e) => setEdit({ ...edit, linkVal: e.target.value }), className: `w-full ${inputCls}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Nothing"), deals.length > 0 && /* @__PURE__ */ React.createElement("optgroup", { label: "Deals" }, deals.map((d) => /* @__PURE__ */ React.createElement("option", { key: d.id, value: `deal:${d.id}` }, d.company, d.title ? ` \u2014 ${d.title}` : ""))), companies.length > 0 && /* @__PURE__ */ React.createElement("optgroup", { label: "Companies" }, companies.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: `company:${c.name}` }, c.name))))),
    field("Notes", /* @__PURE__ */ React.createElement("textarea", { rows: 3, value: edit.notes || "", onChange: (e) => setEdit({ ...edit, notes: e.target.value }), className: `w-full ${inputCls}` })),
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between pt-1" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
      onDeleteTask(edit.id);
      setEdit(null);
    }, className: "px-4 py-2 rounded-full border border-red-200 text-red-600 cursor-pointer" }, "Delete"), /* @__PURE__ */ React.createElement("div", { className: "flex gap-2" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setEdit(null), className: "px-4 py-2 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "px-5 py-2 rounded-full bg-[#141514] text-white font-semibold cursor-pointer" }, "Save")))
  )));
}
function repForMember(m, reps) {
  return reps.find((r) => r.employeeKey && r.employeeKey === m.key) || m.email && reps.find((r) => (r.userEmail || "").toLowerCase() === String(m.email).toLowerCase()) || reps.find((r) => (r.name || "").trim().toLowerCase() === (m.name || "").trim().toLowerCase()) || null;
}
function teamStats(team, reps, tasks) {
  const members = (team.members || []).map((m) => {
    const rep = repForMember(m, reps);
    const mine = rep ? tasks.filter((t) => t.ownerId === rep.id && !t.done) : [];
    return {
      m,
      rep,
      open: mine.length,
      overdue: mine.filter((t) => taskBucket(t) === "Overdue").length
    };
  });
  const linked = members.filter((x) => x.rep);
  const revenueK = linked.reduce((s, x) => s + (x.rep.closedWonK || 0), 0);
  const quotaK = linked.reduce((s, x) => s + (x.rep.quotaK || 0), 0);
  const teamTasks = tasks.filter((t) => t.teamId === team.id);
  return {
    members,
    linkedCount: linked.length,
    revenueK,
    quotaK,
    attainment: quotaK > 0 ? Math.round(revenueK / quotaK * 100) : 0,
    open: teamTasks.filter((t) => !t.done).length,
    overdue: teamTasks.filter((t) => taskBucket(t) === "Overdue").length,
    done: teamTasks.filter((t) => t.done).length,
    teamTasks
  };
}
function TeamsModule({
  teams,
  employees,
  empState,
  reps = [],
  tasks = [],
  periodLabel = "",
  onSaveTeam,
  onDeleteTeam,
  onReloadEmployees,
  onAddTask,
  onViewTasks,
  dark
}) {
  const [editingId, setEditingId] = useState(null);
  const [viewId, setViewId] = useState(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [leadKey, setLeadKey] = useState("");
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState("");
  const [deptFilter, setDeptFilter] = useState("All");
  const [teamQ, setTeamQ] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDate, setQuickDate] = useState(todayISO());
  const inputCls = `w-full px-3 py-2 rounded-xl border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`;
  const card = `rounded-2xl border p-5 sm:p-7 animate-fade-up ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}`;
  const tile = `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}`;
  const rowBox = `p-4 rounded-xl border ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}`;
  const startNew = () => {
    setName("");
    setDescription("");
    setLeadKey("");
    setPicked([]);
    setQ("");
    setDeptFilter("All");
    setEditingId("new");
  };
  const startEdit = (team) => {
    setName(team.name);
    setDescription(team.description || "");
    setLeadKey(team.leadKey || "");
    setPicked((team.members || []).map((m) => m.key));
    setQ("");
    setDeptFilter("All");
    setEditingId(team.id);
  };
  const toggle = (key) => setPicked((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]);
  const editingTeam = teams.find((t) => t.id === editingId) || null;
  const pool = (() => {
    const byKey = {};
    employees.forEach((e) => {
      byKey[e.key] = e;
    });
    const extra = (editingTeam && editingTeam.members || []).filter((m) => !byKey[m.key]);
    return [...employees, ...extra];
  })();
  const departments = Array.from(new Set(pool.map((e) => e.department).filter(Boolean)));
  const needle = q.trim().toLowerCase();
  const visible = pool.filter(
    (e) => (deptFilter === "All" || e.department === deptFilter) && (!needle || (e.name || "").toLowerCase().includes(needle) || (e.position || "").toLowerCase().includes(needle) || (e.department || "").toLowerCase().includes(needle))
  );
  const handleSave = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const byKey = {};
    pool.forEach((emp) => {
      byKey[emp.key] = emp;
    });
    const members = picked.filter((k) => byKey[k]).map((k) => ({
      key: k,
      name: byKey[k].name,
      position: byKey[k].position || "",
      department: byKey[k].department || "",
      email: byKey[k].email || ""
    }));
    onSaveTeam({
      id: editingTeam ? editingTeam.id : `team-${Date.now()}`,
      name: name.trim(),
      description: description.trim(),
      leadKey: picked.includes(leadKey) ? leadKey : "",
      members,
      createdAt: editingTeam ? editingTeam.createdAt : (/* @__PURE__ */ new Date()).toISOString()
    });
    setEditingId(null);
  };
  if (editingId) {
    const pickedMembers = pool.filter((e) => picked.includes(e.key));
    return /* @__PURE__ */ React.createElement("div", { className: `flex-1 ${card}` }, /* @__PURE__ */ React.createElement("form", { onSubmit: handleSave, className: "space-y-4 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between" }, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, editingTeam ? "Edit team" : "New team"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setEditingId(null), className: "text-zinc-400 hover:text-zinc-600 cursor-pointer" }, "Cancel")), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Team name *"), /* @__PURE__ */ React.createElement("input", { type: "text", required: true, autoFocus: true, value: name, onChange: (e) => setName(e.target.value), placeholder: "Sales team", className: inputCls })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Team lead"), /* @__PURE__ */ React.createElement("select", { value: picked.includes(leadKey) ? leadKey : "", onChange: (e) => setLeadKey(e.target.value), className: inputCls }, /* @__PURE__ */ React.createElement("option", { value: "" }, "No lead"), pickedMembers.map((e) => /* @__PURE__ */ React.createElement("option", { key: e.key, value: e.key }, e.name))))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "What does this team do?"), /* @__PURE__ */ React.createElement("textarea", { rows: 2, value: description, onChange: (e) => setDescription(e.target.value), placeholder: "e.g. Nairobi retail accounts and walk-in sales", className: inputCls })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-1" }, /* @__PURE__ */ React.createElement("label", { className: "font-medium text-zinc-400" }, "Members (from Acacia Books employees)"), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, picked.length, " selected")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 mb-2" }, /* @__PURE__ */ React.createElement("input", { type: "text", value: q, onChange: (e) => setQ(e.target.value), placeholder: "Search employees...", className: `${inputCls} flex-1 min-w-[160px]` }), visible.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setPicked((prev) => Array.from(/* @__PURE__ */ new Set([...prev, ...visible.map((v) => v.key)]))), className: "px-3 py-1.5 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Select shown"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setPicked([]), className: "px-3 py-1.5 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Clear"))), departments.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-1.5 mb-2" }, ["All", ...departments].map((d) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: d,
        type: "button",
        onClick: () => setDeptFilter(d),
        className: `px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${deptFilter === d ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
      },
      d
    ))), empState === "loading" && /* @__PURE__ */ React.createElement("p", { className: "text-zinc-400 py-3" }, "Loading employees from Books\u2026"), empState === "none" && /* @__PURE__ */ React.createElement("p", { className: "text-zinc-400 py-3" }, "Sign in to load your Books employees."), empState === "error" && /* @__PURE__ */ React.createElement("p", { className: "text-red-500 py-3" }, "Could not load employees from Books.", " ", /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onReloadEmployees, className: "underline cursor-pointer" }, "Try again")), empState === "ok" && pool.length === 0 && /* @__PURE__ */ React.createElement("p", { className: "text-zinc-400 py-3" }, "No employees found. Add them in Acacia Books under Employees, then", " ", /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onReloadEmployees, className: "underline cursor-pointer" }, "reload"), "."), pool.length > 0 && /* @__PURE__ */ React.createElement("div", { className: `max-h-72 overflow-y-auto rounded-xl border divide-y ${dark ? "border-zinc-800 divide-zinc-800" : "border-[#ECEEED] divide-[#F1F2F1]"}` }, visible.length === 0 && /* @__PURE__ */ React.createElement("div", { className: "p-3 text-zinc-400" }, "No employee matches."), visible.map((emp) => /* @__PURE__ */ React.createElement("label", { key: emp.key, className: `flex items-center gap-3 px-3 py-2 cursor-pointer ${dark ? "hover:bg-zinc-900" : "hover:bg-[#F7F8F6]"}` }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", checked: picked.includes(emp.key), onChange: () => toggle(emp.key), className: "w-4 h-4 accent-[#141514]" }), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, emp.name), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400 truncate" }, [emp.position, emp.department].filter(Boolean).join(" \xB7 ")))))), /* @__PURE__ */ React.createElement("div", { className: "flex justify-end gap-2 pt-1" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setEditingId(null), className: "px-4 py-2 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "px-5 py-2 rounded-full bg-[#141514] text-white font-semibold cursor-pointer" }, "Save team"))));
  }
  const viewTeam = teams.find((t) => t.id === viewId) || null;
  if (viewTeam) {
    const st = teamStats(viewTeam, reps, tasks);
    const lead = (viewTeam.members || []).find((m) => m.key === viewTeam.leadKey);
    const openTeamTasks = st.teamTasks.filter((t) => !t.done).sort((a, b) => (taskDueISO(a) || "9999").localeCompare(taskDueISO(b) || "9999")).slice(0, 8);
    const attColor = st.attainment >= 100 ? "bg-[#44B684]" : st.attainment >= 60 ? "bg-amber-400" : "bg-zinc-400";
    return /* @__PURE__ */ React.createElement("div", { className: `flex-1 ${card} space-y-5` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-start justify-between gap-3" }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setViewId(null), className: "text-xs text-zinc-400 hover:underline cursor-pointer mb-1" }, "\u2190 All teams"), /* @__PURE__ */ React.createElement("h2", { className: "text-lg font-semibold tracking-tight" }, viewTeam.name), viewTeam.description && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, viewTeam.description), lead && /* @__PURE__ */ React.createElement("p", { className: "text-xs mt-1" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Lead:"), " ", /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, lead.name))), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 text-xs" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => startEdit(viewTeam), className: "px-3 py-1.5 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Edit"), confirmDeleteId === viewTeam.id ? /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
      onDeleteTeam(viewTeam.id);
      setConfirmDeleteId(null);
      setViewId(null);
    }, className: "px-3 py-1.5 rounded-full bg-red-600 text-white cursor-pointer" }, "Confirm delete") : /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setConfirmDeleteId(viewTeam.id), className: "px-3 py-1.5 rounded-full border border-red-200 text-red-600 cursor-pointer" }, "Delete"))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 lg:grid-cols-4 gap-3" }, /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Sales \xB7 ", periodLabel), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold tabular-nums mt-0.5" }, CUR.sym, fmtK(st.revenueK)), st.quotaK > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "h-1.5 rounded-full bg-zinc-200/70 dark:bg-zinc-800 mt-2 overflow-hidden" }, /* @__PURE__ */ React.createElement("div", { className: `h-full ${attColor}`, style: { width: `${Math.min(100, st.attainment)}%` } })), /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400 mt-1" }, st.attainment, "% of ", CUR.sym, fmtK(st.quotaK), " quota"))), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Members"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, (viewTeam.members || []).length), /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400 mt-1" }, st.linkedCount, " with a sales profile")), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Open team tasks"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, st.open), /* @__PURE__ */ React.createElement("div", { className: `text-[10.5px] mt-1 ${st.overdue ? "text-red-600 font-semibold" : "text-zinc-400"}` }, st.overdue, " overdue")), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Completed"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, st.done), /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400 mt-1" }, "team tasks done"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", { className: "text-sm font-semibold mb-2" }, "Members"), (viewTeam.members || []).length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400" }, "No members yet. Edit the team to add employees from Books.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "text-left text-zinc-400 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("th", { className: "py-2 pr-3 font-medium" }, "Member"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Sales"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Quota"), /* @__PURE__ */ React.createElement("th", { className: "py-2 px-3 font-medium text-right" }, "Open tasks"), /* @__PURE__ */ React.createElement("th", { className: "py-2 pl-3 font-medium text-right" }, "Overdue"))), /* @__PURE__ */ React.createElement("tbody", null, st.members.map(({ m, rep, open, overdue }) => /* @__PURE__ */ React.createElement("tr", { key: m.key, className: "border-b border-zinc-100 dark:border-zinc-900" }, /* @__PURE__ */ React.createElement("td", { className: "py-2.5 pr-3" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement(Avatar, { name: m.name, sizeClass: "w-7 h-7 text-[10px]" }), /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, m.name, m.key === viewTeam.leadKey && /* @__PURE__ */ React.createElement("span", { className: "ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, "Lead")), /* @__PURE__ */ React.createElement("div", { className: "text-[10.5px] text-zinc-400" }, [m.position, m.department].filter(Boolean).join(" \xB7 ") || "\u2014")))), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, rep ? `${CUR.sym}${fmtK(rep.closedWonK)}` : /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "No sales profile")), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, rep ? `${rep.attainment}%` : "\u2014"), /* @__PURE__ */ React.createElement("td", { className: "py-2.5 px-3 text-right tabular-nums" }, rep ? open : "\u2014"), /* @__PURE__ */ React.createElement("td", { className: `py-2.5 pl-3 text-right tabular-nums ${overdue ? "text-red-600 font-semibold" : ""}` }, rep ? overdue : "\u2014"))))))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-sm font-semibold" }, "Team tasks"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => onViewTasks(viewTeam.id), className: "text-xs text-zinc-400 hover:underline cursor-pointer" }, "Open in Tasks \u2192")), /* @__PURE__ */ React.createElement(
      "form",
      {
        onSubmit: (e) => {
          e.preventDefault();
          if (!quickTitle.trim()) return;
          onAddTask({ title: quickTitle.trim(), teamId: viewTeam.id, dueDate: quickDate, type: "Task", priority: "Normal", ownerId: "" });
          setQuickTitle("");
        },
        className: "flex flex-wrap gap-2 mb-3"
      },
      /* @__PURE__ */ React.createElement("input", { type: "text", value: quickTitle, onChange: (e) => setQuickTitle(e.target.value), placeholder: `Add a task for ${viewTeam.name}...`, className: `${inputCls} flex-1 min-w-[160px]` }),
      /* @__PURE__ */ React.createElement("input", { type: "date", value: quickDate, onChange: (e) => setQuickDate(e.target.value), className: `${inputCls} w-auto` }),
      /* @__PURE__ */ React.createElement("button", { type: "submit", className: "px-4 py-2 rounded-xl bg-[#141514] text-white text-xs font-medium cursor-pointer" }, "+ Add")
    ), openTeamTasks.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400" }, "No open tasks for this team.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, openTeamTasks.map((t) => /* @__PURE__ */ React.createElement("div", { key: t.id, className: `flex items-center justify-between gap-3 text-xs ${rowBox} !p-3` }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold truncate" }, t.title), /* @__PURE__ */ React.createElement("span", { className: `shrink-0 tabular-nums ${taskBucket(t) === "Overdue" ? "text-red-600 font-semibold" : "text-zinc-400"}` }, dueLabel(t)))))));
  }
  const tn = teamQ.trim().toLowerCase();
  const shown = teams.filter(
    (t) => !tn || (t.name || "").toLowerCase().includes(tn) || (t.description || "").toLowerCase().includes(tn) || (t.members || []).some((m) => (m.name || "").toLowerCase().includes(tn))
  );
  const allStats = teams.map((t) => teamStats(t, reps, tasks));
  const uniqueMembers = /* @__PURE__ */ new Set();
  teams.forEach((t) => (t.members || []).forEach((m) => uniqueMembers.add(m.key)));
  const totalOpen = allStats.reduce((s, x) => s + x.open, 0);
  const totalOverdue = allStats.reduce((s, x) => s + x.overdue, 0);
  const totalRevenue = allStats.reduce((s, x) => s + x.revenueK, 0);
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 ${card}` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-3 mb-5" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "text-base font-semibold tracking-tight" }, "Teams"), /* @__PURE__ */ React.createElement("p", { className: "text-xs mt-0.5 text-zinc-400" }, "Group your Acacia Books employees into teams, track their sales and workload, and assign tasks to a team.")), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, teams.length > 3 && /* @__PURE__ */ React.createElement("input", { type: "text", value: teamQ, onChange: (e) => setTeamQ(e.target.value), placeholder: "Search teams...", className: `${inputCls} w-40` }), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: startNew, className: "px-4 py-2 rounded-xl bg-[#141514] text-white text-xs font-medium cursor-pointer" }, "+ New team"))), teams.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "py-12 text-center" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold" }, "No teams yet"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-1" }, "Create a team and pick its members from your employees.")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5" }, /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Teams"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, teams.length)), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "People in teams"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, uniqueMembers.size)), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Open team tasks"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, totalOpen), /* @__PURE__ */ React.createElement("div", { className: `text-[10.5px] mt-1 ${totalOverdue ? "text-red-600 font-semibold" : "text-zinc-400"}` }, totalOverdue, " overdue")), /* @__PURE__ */ React.createElement("div", { className: tile }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Team sales \xB7 ", periodLabel), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold tabular-nums mt-0.5" }, CUR.sym, fmtK(totalRevenue)))), shown.length === 0 && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 py-6 text-center" }, "No team matches \u201C", teamQ, "\u201D."), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 xl:grid-cols-2 gap-3" }, shown.map((team) => {
    const st = teamStats(team, reps, tasks);
    const members = team.members || [];
    const lead = members.find((m) => m.key === team.leadKey);
    return /* @__PURE__ */ React.createElement("div", { key: team.id, className: rowBox }, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-3" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setViewId(team.id), className: "min-w-0 text-left cursor-pointer" }, /* @__PURE__ */ React.createElement("div", { className: "text-sm font-semibold truncate" }, team.name), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, members.length, " member", members.length === 1 ? "" : "s", lead ? ` \xB7 Lead: ${lead.name}` : ""), team.description && /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 mt-1 line-clamp-2" }, team.description)), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 shrink-0 text-xs" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setViewId(team.id), className: "px-3 py-1 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Open"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => startEdit(team), className: "px-3 py-1 rounded-full border border-zinc-300 text-zinc-600 cursor-pointer" }, "Edit"), confirmDeleteId === team.id ? /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
      onDeleteTeam(team.id);
      setConfirmDeleteId(null);
    }, className: "px-3 py-1 rounded-full bg-red-600 text-white cursor-pointer" }, "Confirm") : /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setConfirmDeleteId(team.id), className: "px-3 py-1 rounded-full border border-red-200 text-red-600 cursor-pointer" }, "Delete"))), members.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5 mt-3" }, members.slice(0, 6).map((m) => /* @__PURE__ */ React.createElement("span", { key: m.key, title: [m.position, m.department].filter(Boolean).join(" \xB7 "), className: `text-[11px] px-2.5 py-1 rounded-full ${dark ? "bg-zinc-800 text-zinc-200" : "bg-white border border-[#E5E7E5] text-zinc-700"}` }, m.name, m.key === team.leadKey ? " \u2605" : "")), members.length > 6 && /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, "+", members.length - 6, " more")), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-zinc-200/60 dark:border-zinc-800 text-[11px]" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-zinc-400" }, "Sales"), /* @__PURE__ */ React.createElement("div", { className: "font-bold tabular-nums" }, CUR.sym, fmtK(st.revenueK)), st.quotaK > 0 && /* @__PURE__ */ React.createElement("div", { className: "text-zinc-400" }, st.attainment, "% of quota")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-zinc-400" }, "Open tasks"), /* @__PURE__ */ React.createElement("div", { className: "font-bold tabular-nums" }, st.open), /* @__PURE__ */ React.createElement("div", { className: st.overdue ? "text-red-600 font-semibold" : "text-zinc-400" }, st.overdue, " overdue")), /* @__PURE__ */ React.createElement("div", { className: "text-right" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => onViewTasks(team.id), className: "text-zinc-400 hover:underline cursor-pointer" }, "Tasks \u2192"))));
  }))));
}
function CalendarModule({ events, onOpenSchedule, onDeleteEvent, dark }) {
  const [typeFilter, setTypeFilter] = useState("All");
  if (events.length === 0) {
    return /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Calendar,
        title: "No Revenue Events Scheduled",
        description: "Schedule pipeline reviews, QBRs, product demos, and 1:1 rep coaching sessions in your Acacia calendar.",
        actionLabel: "Schedule Event",
        onAction: onOpenSchedule,
        dark
      }
    );
  }
  const visible = events.filter((e) => typeFilter === "All" || e.type === typeFilter);
  return /* @__PURE__ */ React.createElement("div", { className: `flex-1 rounded-2xl border p-5 sm:p-7 animate-fade-up flex flex-col ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-3 mb-5" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5" }, ["All", "Deal Review", "QBR", "Demo", "Coaching"].map((t) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: t,
      type: "button",
      onClick: () => setTypeFilter(t),
      className: `px-3 py-1 rounded-full text-xs font-medium cursor-pointer ${typeFilter === t ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
    },
    t
  ))), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      onClick: onOpenSchedule,
      className: "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
    },
    /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
    /* @__PURE__ */ React.createElement("span", null, "Schedule Event")
  )), /* @__PURE__ */ React.createElement("div", { className: "space-y-3 flex-1 overflow-y-auto" }, visible.map((ev) => /* @__PURE__ */ React.createElement(
    "div",
    {
      key: ev.id,
      className: `flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "flex items-start sm:items-center gap-3.5" }, /* @__PURE__ */ React.createElement("span", { className: "w-1.5 h-10 rounded-full shrink-0 bg-[#8BE0B0]" }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold text-[#2B875E]" }, ev.day), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, "\xB7 ", ev.time)), /* @__PURE__ */ React.createElement("div", { className: "text-sm font-bold mt-0.5" }, ev.title), /* @__PURE__ */ React.createElement("div", { className: "text-xs text-zinc-400 mt-0.5" }, ev.attendee))),
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 self-start sm:self-center" }, /* @__PURE__ */ React.createElement("span", { className: `text-[11px] font-semibold px-2.5 py-1 rounded-full ${dark ? "bg-zinc-800 text-zinc-200" : "bg-white border border-[#E5E7E5] text-zinc-700"}` }, ev.type), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => onDeleteEvent(ev.id),
        "aria-label": "Remove event",
        className: "p-1.5 text-zinc-400 hover:text-red-500 cursor-pointer"
      },
      /* @__PURE__ */ React.createElement(Icons.Trash, null)
    ))
  ))));
}
function DetailDrawer({ drawerState, repsById, deals, onDeleteRep, onClose, dark }) {
  if (!drawerState) return null;
  return /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex justify-end" }, /* @__PURE__ */ React.createElement("div", { onClick: onClose, className: "fixed inset-0 bg-black/25 backdrop-blur-[1px]" }), /* @__PURE__ */ React.createElement("aside", { className: `relative z-10 w-full max-w-md h-full overflow-y-auto border-l p-6 shadow-xl animate-drawer-in ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, drawerState.type === "rep" && (() => {
    const { rep, rank } = drawerState;
    const repDeals = deals.filter((d) => d.ownerId === rep.id);
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-4 pb-5 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3.5" }, /* @__PURE__ */ React.createElement(Avatar, { name: rep.name, initials: rep.initials, avatarBg: rep.avatarBg, sizeClass: "w-12 h-12 text-sm" }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, rep.name), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF8F1] text-[#28825A]" }, "#", rank)), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, rep.role, " \xB7 ", rep.region, " Territory"))), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onClose, className: "p-2 rounded-lg text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3 my-5" }, /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Closed Won"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold tabular-nums mt-0.5" }, CUR.sym, fmtK(rep.closedWonK))), /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Quota Attainment"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold tabular-nums mt-0.5" }, rep.attainment, "%")), /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Assigned Quota"), /* @__PURE__ */ React.createElement("div", { className: "text-base font-semibold tabular-nums mt-0.5" }, CUR.sym, fmtK(rep.quotaK))), /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Win Rate \xB7 Won"), /* @__PURE__ */ React.createElement("div", { className: "text-base font-semibold tabular-nums mt-0.5" }, rep.winRate, "% \xB7 ", rep.wonCount, " deals"))), /* @__PURE__ */ React.createElement("div", { className: "mb-5" }, /* @__PURE__ */ React.createElement("h4", { className: "text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3" }, "Assigned Deals (", repDeals.length, ")"), repDeals.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400" }, "No pipeline deals linked to ", rep.name, " yet.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-2.5" }, repDeals.map((deal) => /* @__PURE__ */ React.createElement("div", { key: deal.id, className: `flex items-center justify-between p-3 rounded-xl border ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold" }, deal.company), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 mt-0.5" }, deal.title, " \xB7 ", deal.stage)), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-bold tabular-nums text-[#2B875E] bg-[#EAF8F1] px-2.5 py-1 rounded-full" }, CUR.sym, fmtK(deal.valueK)))))), /* @__PURE__ */ React.createElement("div", { className: "pt-4 border-t border-zinc-200/70 dark:border-zinc-800 flex justify-end" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          onDeleteRep(rep.id);
          onClose();
        },
        className: "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-red-200 text-red-600 hover:bg-red-50 text-xs font-medium cursor-pointer"
      },
      /* @__PURE__ */ React.createElement(Icons.Trash, null),
      /* @__PURE__ */ React.createElement("span", null, "Remove Account Executive")
    )));
  })(), drawerState.type === "contact" && (() => {
    const { contact } = drawerState;
    const owner = repsById[contact.ownerId];
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between pb-5 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, contact.name), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, contact.title, " at ", contact.company)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onClose, className: "p-2 rounded-lg text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("div", { className: "space-y-3 my-5 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2 border-b border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Buying Role"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, contact.badge)), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2 border-b border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Email"), /* @__PURE__ */ React.createElement("span", { className: "font-medium" }, contact.email)), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2 border-b border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Direct Phone"), /* @__PURE__ */ React.createElement("span", { className: "font-medium" }, contact.phone || "\u2014")), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Account Owner"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, owner?.name || "Unassigned"))));
  })(), drawerState.type === "company" && (() => {
    const { company } = drawerState;
    const owner = repsById[company.ownerId];
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between pb-5 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, company.name), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-0.5" }, company.industry)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onClose, className: "p-2 rounded-lg text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3 my-5" }, /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Current ARR"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold mt-0.5" }, CUR.sym, fmtK(company.arrK))), /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Account Health"), /* @__PURE__ */ React.createElement("div", { className: "text-lg font-bold text-[#2B875E] mt-0.5" }, company.health, "%"))), /* @__PURE__ */ React.createElement("div", { className: "space-y-2.5 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2 border-b border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Segment Tier"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, company.tier)), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Owner"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, owner?.name || "Unassigned"))), company.fromBooks && company.invoiceList && /* @__PURE__ */ React.createElement("div", { className: "mt-5" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-bold mb-2" }, "Invoices from Acacia Books"), /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, company.invoiceList.slice().sort((a, b) => (b.date || "").localeCompare(a.date || "")).map((inv) => {
      const foreign = inv.currency !== inv.baseCurrency;
      return /* @__PURE__ */ React.createElement("div", { key: inv.id, className: `p-3 rounded-xl border text-xs ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F7F8F6] border-[#EAECEB]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex justify-between gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, inv.number || "Invoice"), /* @__PURE__ */ React.createElement("span", { className: "tabular-nums font-semibold" }, foreign ? fmtInvMoney(inv.totalOriginal, inv.currency, false) : fmtInvMoney(inv.total, inv.currency, true))), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between gap-2 text-zinc-400 mt-0.5" }, /* @__PURE__ */ React.createElement("span", null, inv.date, inv.status ? ` \xB7 ${inv.status}` : ""), foreign && /* @__PURE__ */ React.createElement("span", { className: "tabular-nums" }, "\u2248 ", fmtInvMoney(inv.total, inv.currency, true))), inv.items.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "text-zinc-400 mt-1" }, inv.items.join(", ")));
    }))));
  })()));
}
function App() {
  const [dark, setDark] = useState(false);
  const [activeNav, setActiveNav] = useState("Team Performance");
  const [periodKey, setPeriodKey] = useState("last30");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [activeTab, setActiveTab] = useState("Leaderboard");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [fontSettings, setFontSettings] = useState(() => loadSavedFontSettings());
  const [showFontPopover, setShowFontPopover] = useState(false);
  const [fontCategoryFilter, setFontCategoryFilter] = useState("All");
  const [fontSearchQuery, setFontSearchQuery] = useState("");
  const [appState, setAppState] = useState(() => loadSavedAppState());
  useEffect(() => {
    saveAppState(appState);
  }, [appState]);
  useEffect(() => {
    const onRemote = () => setAppState(loadSavedAppState());
    window.addEventListener("acx-team-remote", onRemote);
    return () => window.removeEventListener("acx-team-remote", onRemote);
  }, []);
  const [employees, setEmployees] = useState([]);
  const [empState, setEmpState] = useState("loading");
  const [invoices, setInvoices] = useState([]);
  const [baseCurrency, setBaseCurrency] = useState("KES");
  CUR.code = baseCurrency;
  CUR.sym = currencySymbol(baseCurrency);
  const [taskTeamPreset, setTaskTeamPreset] = useState("");
  const loadEmployees = () => {
    const sync = window.AcxTeamSync;
    if (!sync || typeof sync.employees !== "function") {
      setEmpState("none");
      return;
    }
    setEmpState("loading");
    sync.employees().then((list) => {
      setEmployees(list);
      setEmpState("ok");
    }).catch(() => setEmpState("error"));
    if (typeof sync.currency === "function") {
      sync.currency().then((c) => setBaseCurrency(c.base)).catch(() => {
      });
    }
    if (typeof sync.invoices === "function") {
      sync.invoices().then((list) => setInvoices(list)).catch(() => {
      });
    }
  };
  useEffect(() => {
    loadEmployees();
    window.addEventListener("focus", loadEmployees);
    const timer = setInterval(loadEmployees, 3e4);
    return () => {
      window.removeEventListener("focus", loadEmployees);
      clearInterval(timer);
    };
  }, []);
  const [drawerState, setDrawerState] = useState(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [showAlertsPopover, setShowAlertsPopover] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [createModalType, setCreateModalType] = useState(null);
  const [reportPreview, setReportPreview] = useState(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [confirmResetWorkspace, setConfirmResetWorkspace] = useState(false);
  const [fName, setFName] = useState("");
  const [fSecondary, setFSecondary] = useState("");
  const [fEmployeeKey, setFEmployeeKey] = useState("");
  const [fRegionOrCategory, setFRegionOrCategory] = useState("East");
  const [fQuotaOrValue, setFQuotaOrValue] = useState("");
  const [fClosedWon, setFClosedWon] = useState("");
  const [fWonCount, setFWonCount] = useState("");
  const [fWinRate, setFWinRate] = useState("");
  const [fOwnerId, setFOwnerId] = useState("");
  const [fTeamId, setFTeamId] = useState("");
  const [fStageOrStatus, setFStageOrStatus] = useState("Discovery");
  const [fDateOrPhone, setFDateOrPhone] = useState("");
  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3e3);
  };
  const openCreateModal = (type) => {
    setFName("");
    setFSecondary("");
    setFEmployeeKey("");
    setFRegionOrCategory(
      type === "Add Rep" ? "East" : type === "Add Contact" ? "Champion" : type === "Add Company" ? "Enterprise" : type === "Create Task" ? "High" : type === "Schedule Event" ? "Deal Review" : "Outbound"
    );
    setFQuotaOrValue("");
    setFClosedWon("");
    setFWonCount("");
    setFWinRate("");
    setFOwnerId(
      type === "Create Task" ? myRepId || appState.reps[0]?.id || "" : appState.reps[0]?.id || ""
    );
    setFTeamId("");
    setFStageOrStatus(type === "New Sequence" ? "Active" : "Discovery");
    setFDateOrPhone("");
    setCreateModalType(type);
  };
  const activeBodyFont = useMemo(
    () => FONT_OPTIONS.find((f) => f.id === fontSettings.bodyFontId) || FONT_OPTIONS[0],
    [fontSettings.bodyFontId]
  );
  const activeHeadingFont = useMemo(() => {
    if (fontSettings.headingFontId === "match-body") return activeBodyFont;
    return FONT_OPTIONS.find((f) => f.id === fontSettings.headingFontId) || activeBodyFont;
  }, [fontSettings.headingFontId, activeBodyFont]);
  const activeScale = useMemo(
    () => FONT_SCALES.find((s) => s.id === fontSettings.scaleId) || FONT_SCALES[1],
    [fontSettings.scaleId]
  );
  const filteredFontOptions = useMemo(() => {
    const q = fontSearchQuery.trim().toLowerCase();
    return FONT_OPTIONS.filter((f) => {
      const matchesCat = fontCategoryFilter === "All" || f.category === fontCategoryFilter;
      const matchesQuery = !q || f.name.toLowerCase().includes(q) || f.tag.toLowerCase().includes(q) || f.category.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [fontCategoryFilter, fontSearchQuery]);
  const groupedFontOptions = useMemo(() => {
    return fontLetterGroups(filteredFontOptions).map((g) => ({ category: g.letter, fonts: g.fonts }));
  }, [filteredFontOptions]);
  useEffect(() => {
    try {
      const rootEl = document.documentElement;
      rootEl.style.setProperty("--acacia-font-sans", activeBodyFont.cssFamily);
      rootEl.style.setProperty("--acacia-font-heading", activeHeadingFont.cssFamily);
      rootEl.style.setProperty("--acacia-scale", String(activeScale.scale));
      saveFontSettings(fontSettings);
    } catch (_err) {
    }
  }, [fontSettings, activeBodyFont, activeHeadingFont, activeScale]);
  const updateFontSetting = (patch) => {
    setFontSettings((prev) => ({ ...prev, ...patch }));
  };
  const resetFontSettings = () => {
    setFontSettings({
      bodyFontId: "inter",
      headingFontId: "match-body",
      scaleId: "default"
    });
    setFontCategoryFilter("All");
    setFontSearchQuery("");
    showToast("Font settings reset to Inter");
  };
  const handleResetWorkspace = () => {
    setAppState(INITIAL_APP_STATE);
    try {
      window.localStorage.removeItem(APP_STORAGE_KEY);
    } catch (_err) {
    }
    setConfirmResetWorkspace(false);
    setShowHelpModal(false);
    setDrawerState(null);
    showToast("Acacia workspace cleared to a clean slate");
  };
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        setCommandQuery("");
      } else if (e.key === "Escape") {
        setDrawerState(null);
        setShowCommandPalette(false);
        setShowAlertsPopover(false);
        setShowFontPopover(false);
        setShowHelpModal(false);
        setCreateModalType(null);
        setReportPreview(null);
        setShowProfileMenu(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
  const periodRange = useMemo(
    () => computePeriodRange(periodKey, customFrom, customTo),
    [periodKey, customFrom, customTo]
  );
  const timeframe = periodKey === "custom" ? periodRange.from && periodRange.to ? `${periodRange.from} to ${periodRange.to}` : "custom range" : (PERIOD_PRESETS.find((p) => p.key === periodKey) || PERIOD_PRESETS[7]).label;
  const timeframeFactor = Math.max(periodRange.days / 91.25, 0.01);
  const me = window.AcxTeamSync && window.AcxTeamSync.user ? window.AcxTeamSync.user() : null;
  const isManager = !me || /admin|owner|manager|director|head|ceo|founder/i.test(me.role || "");
  const myRepId = me ? (appState.reps.find((r) => (r.userEmail || "").toLowerCase() === (me.email || "").toLowerCase()) || {}).id : null;
  const canEditRep = (rep) => !me || isManager || rep.id === myRepId;
  const savePlan = (repId, period, plan) => {
    const rep = appState.reps.find((r) => r.id === repId);
    if (!rep) return;
    const entry = { ...plan, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), updatedBy: me ? me.email : "" };
    setAppState((prev) => ({
      ...prev,
      reps: prev.reps.map(
        (r) => r.id === repId ? {
          ...r,
          plan: { ...r.plan || {}, [period.key]: entry },
          quotaK: period.current && plan.revenueK > 0 ? Math.max(1, Math.round(plan.revenueK)) : r.quotaK
        } : r
      ),
      notifications: [
        {
          id: `n-${Date.now()}`,
          category: "Quotas",
          title: `${rep.name} planned ${period.label} targets`,
          desc: `${CUR.sym}${fmtK(plan.revenueK)} revenue \xB7 ${plan.deals} deals \xB7 ${CUR.sym}${fmtK(plan.pipelineK)} new pipeline`,
          time: "Just now",
          unread: true,
          repId
        },
        ...prev.notifications
      ]
    }));
    showToast(`Saved ${period.label} plan for ${rep.name}`);
  };
  const createMyProfile = ({ name, role, region }) => {
    if (!me) return;
    const id = `rep-${Date.now()}`;
    const newRep = {
      id,
      name,
      initials: getInitials(name),
      avatarBg: AVATAR_GRADIENTS[appState.reps.length % AVATAR_GRADIENTS.length],
      role: role || "Account Executive",
      region: region || "East",
      quotaK: 500,
      closedWonK: 0,
      wonCount: 0,
      winRate: 0,
      calls: 0,
      emails: 0,
      demos: 0,
      userEmail: me.email
    };
    setAppState((prev) => ({ ...prev, reps: [...prev.reps, newRep] }));
    showToast(`Welcome, ${name} \u2014 plan your targets below`);
  };
  const linkMyProfile = (repId) => {
    if (!me) return;
    setAppState((prev) => ({
      ...prev,
      reps: prev.reps.map((r) => r.id === repId ? { ...r, userEmail: me.email } : r)
    }));
    showToast("Linked to your profile");
  };
  const invoiceSales = useMemo(() => {
    const byRep = {};
    const unmatchedMap = {};
    let matchedCount = 0;
    let matchedK = 0;
    invoices.forEach((inv) => {
      if (!inv.salesPerson) return;
      if (periodRange.from && inv.date && inv.date < periodRange.from) return;
      if (periodRange.to && inv.date && inv.date > periodRange.to) return;
      const { rep, emp, label } = matchInvoiceToRep(inv, appState.reps, employees);
      const k = (inv.total || 0) / 1e3;
      if (rep) {
        const cur = byRep[rep.id] || { k: 0, count: 0 };
        cur.k += k;
        cur.count += 1;
        byRep[rep.id] = cur;
        matchedCount += 1;
        matchedK += k;
      } else if (label) {
        const key = label.toLowerCase();
        const cur = unmatchedMap[key] || { label, emp, k: 0, count: 0 };
        cur.k += k;
        cur.count += 1;
        unmatchedMap[key] = cur;
      }
    });
    return { byRep, unmatched: Object.values(unmatchedMap), matchedCount, matchedK };
  }, [invoices, employees, appState.reps, periodRange.from, periodRange.to]);
  const pipelineInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (!inv.isPaid) return true;
      if (periodRange.from && inv.date && inv.date < periodRange.from) return false;
      if (periodRange.to && inv.date && inv.date > periodRange.to) return false;
      return true;
    }).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  }, [invoices, periodRange.from, periodRange.to]);
  const companiesWithBooks = useMemo(
    () => mergeCompaniesWithInvoices(appState.companies, invoices),
    [appState.companies, invoices, baseCurrency]
  );
  const computedReps = useMemo(() => {
    return appState.reps.map((rep) => {
      const pipelineWonK = appState.deals.filter((d) => d.ownerId === rep.id && d.stage === "Closed Won").reduce((s, d) => s + (d.valueK || 0), 0);
      const pipelineWonCount = appState.deals.filter(
        (d) => d.ownerId === rep.id && d.stage === "Closed Won"
      ).length;
      const baseQuarterWonK = (rep.closedWonK || 0) + pipelineWonK;
      const baseQuarterQuotaK = rep.quotaK || 100;
      const fromInvoices = invoiceSales.byRep[rep.id] || { k: 0, count: 0 };
      const closedWonK = baseQuarterWonK * timeframeFactor + fromInvoices.k;
      const quotaK = Math.max(1, Math.round(baseQuarterQuotaK * timeframeFactor));
      const wonCount = Math.max(pipelineWonCount, Math.round((rep.wonCount || 0) * timeframeFactor)) + fromInvoices.count;
      const attainment = quotaK > 0 ? Math.round(closedWonK / quotaK * 100) : 0;
      return {
        ...rep,
        closedWonK,
        quotaK,
        wonCount,
        attainment
      };
    }).sort((a, b) => b.closedWonK - a.closedWonK || b.attainment - a.attainment);
  }, [appState.reps, appState.deals, timeframeFactor, invoiceSales]);
  const taskFollowUps = useMemo(
    () => invoices.filter((inv) => !inv.isPaid && invoiceOverdue(inv)).sort((a, b) => (a.date || "").localeCompare(b.date || "")).map((inv) => ({ inv, ownerId: (matchInvoiceToRep(inv, appState.reps, employees).rep || {}).id || "" })),
    [invoices, appState.reps, employees]
  );
  const addTask = (fields, silent) => {
    const task = {
      id: newTaskId(),
      title: fields.title,
      type: fields.type || "Task",
      priority: fields.priority || "Normal",
      dueDate: fields.dueDate || "",
      due: "",
      bucket: "",
      ownerId: fields.ownerId || "",
      teamId: fields.teamId || "",
      link: fields.link || null,
      notes: fields.notes || "",
      done: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    setAppState((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
    if (!silent) showToast("Task added to queue");
  };
  const updateTask = (id, patch) => {
    setAppState((prev) => ({ ...prev, tasks: prev.tasks.map((t) => t.id === id ? { ...t, ...patch } : t) }));
    showToast("Task updated");
  };
  useEffect(() => {
    if (activeNav !== "Tasks & Activities") setTaskTeamPreset("");
  }, [activeNav]);
  const repsById = useMemo(() => {
    const map = {};
    computedReps.forEach((r) => {
      map[r.id] = r;
    });
    return map;
  }, [computedReps]);
  const filteredReps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return computedReps;
    return computedReps.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.region || "").toLowerCase().includes(q)
    );
  }, [computedReps, searchQuery]);
  const teamSummary = useMemo(() => {
    const aeCount = computedReps.length;
    if (aeCount === 0) {
      return {
        attainmentPct: 0,
        attainmentSub: "0 of quota",
        aeCount: 0,
        periodLabel: `Closed won \xB7 ${timeframe.toLowerCase()}`
      };
    }
    const totalWon = computedReps.reduce((s, r) => s + r.closedWonK, 0);
    const totalQuota = computedReps.reduce((s, r) => s + r.quotaK, 0);
    const attainmentPct = totalQuota > 0 ? Math.round(totalWon / totalQuota * 100) : 0;
    const atQuotaCount = computedReps.filter((r) => r.attainment >= 100).length;
    return {
      attainmentPct,
      attainmentSub: `${atQuotaCount} of quota`,
      aeCount,
      periodLabel: `Closed won \xB7 ${timeframe.toLowerCase()}`
    };
  }, [computedReps, timeframe]);
  const unreadCount = useMemo(
    () => appState.notifications.filter((n) => n.unread).length,
    [appState.notifications]
  );
  const openRepDrawer = (rep) => {
    const idx = computedReps.findIndex((r) => r.id === rep.id);
    setDrawerState({ type: "rep", rep, rank: idx >= 0 ? idx + 1 : 1 });
  };
  const handleQuickCreateSubmit = (e) => {
    e.preventDefault();
    if (!fName.trim()) return;
    if (createModalType === "Add Rep") {
      const id = `rep-${Date.now()}`;
      const newRep = {
        id,
        name: fName.trim(),
        initials: getInitials(fName),
        avatarBg: AVATAR_GRADIENTS[appState.reps.length % AVATAR_GRADIENTS.length],
        role: fSecondary.trim() || "Account Executive",
        region: fRegionOrCategory || "East",
        quotaK: Math.max(1, parseFloat(fQuotaOrValue) || 500),
        closedWonK: Math.max(0, parseFloat(fClosedWon) || 0),
        wonCount: Math.max(0, parseInt(fWonCount, 10) || 0),
        winRate: Math.min(100, Math.max(0, parseInt(fWinRate, 10) || 0)),
        calls: 0,
        emails: 0,
        demos: 0,
        employeeKey: fEmployeeKey || ""
      };
      setAppState((prev) => ({
        ...prev,
        reps: [...prev.reps, newRep],
        notifications: [
          {
            id: `n-${Date.now()}`,
            category: "Quotas",
            title: `Added ${newRep.name} (${newRep.region})`,
            desc: `Assigned ${CUR.sym}${fmtK(newRep.quotaK)} quarterly quota target.`,
            time: "Just now",
            unread: true,
            repId: id
          },
          ...prev.notifications
        ]
      }));
      setActiveNav("Team Performance");
      showToast(`Added ${newRep.name} to Acacia`);
    } else if (createModalType === "New Deal") {
      const valK = Math.max(0, parseFloat(fQuotaOrValue) || 0);
      const stage = fStageOrStatus || "Discovery";
      const newDeal = {
        id: `d-${Date.now()}`,
        title: fName.trim(),
        company: fSecondary.trim() || "New Account",
        valueK: valK,
        stage,
        prob: stage === "Closed Won" ? 100 : stage === "Negotiation" ? 80 : stage === "Proposal" ? 60 : 30,
        ownerId: fOwnerId || appState.reps[0]?.id || "",
        closeDate: fDateOrPhone.trim() || "This Quarter"
      };
      setAppState((prev) => ({
        ...prev,
        deals: [newDeal, ...prev.deals],
        notifications: [
          {
            id: `n-${Date.now()}`,
            category: "Deals",
            title: `Deal created: ${newDeal.company} (${CUR.sym}${fmtK(newDeal.valueK)})`,
            desc: `${newDeal.title} added in ${newDeal.stage}.`,
            time: "Just now",
            unread: true,
            repId: newDeal.ownerId
          },
          ...prev.notifications
        ]
      }));
      setActiveNav("Deals Pipeline");
      showToast(`Created deal "${newDeal.company}" (${CUR.sym}${fmtK(newDeal.valueK)})`);
    } else if (createModalType === "Add Contact") {
      const newContact = {
        id: `c-${Date.now()}`,
        name: fName.trim(),
        title: fSecondary.trim() || "Stakeholder",
        company: fQuotaOrValue.trim() || "Account",
        email: fDateOrPhone.trim() || "contact@company.com",
        phone: "",
        badge: fRegionOrCategory || "Champion",
        lastActivity: "Just now",
        ownerId: fOwnerId || appState.reps[0]?.id || ""
      };
      setAppState((prev) => ({
        ...prev,
        contacts: [newContact, ...prev.contacts]
      }));
      setActiveNav("Contacts");
      showToast(`Added contact "${newContact.name}"`);
    } else if (createModalType === "Add Company") {
      const newCo = {
        id: `co-${Date.now()}`,
        name: fName.trim(),
        industry: fSecondary.trim() || "Technology",
        tier: fRegionOrCategory || "Enterprise",
        arrK: Math.max(0, parseFloat(fQuotaOrValue) || 0),
        health: Math.min(100, Math.max(1, parseInt(fWinRate, 10) || 90)),
        ownerId: fOwnerId || appState.reps[0]?.id || ""
      };
      setAppState((prev) => ({
        ...prev,
        companies: [newCo, ...prev.companies]
      }));
      setActiveNav("Companies");
      showToast(`Added company "${newCo.name}"`);
    } else if (createModalType === "Create Task") {
      const dueRaw = fDateOrPhone.trim();
      const newTask = {
        id: newTaskId(),
        title: fName.trim(),
        type: "Task",
        priority: fRegionOrCategory || "High",
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : /^tomorrow$/i.test(dueRaw) ? addDaysISO(1) : todayISO(),
        due: "",
        bucket: "",
        ownerId: fOwnerId || appState.reps[0]?.id || "",
        teamId: fTeamId || "",
        notes: "",
        link: null,
        done: false,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      setAppState((prev) => ({
        ...prev,
        tasks: [newTask, ...prev.tasks]
      }));
      setActiveNav("Tasks & Activities");
      showToast(`Created task "${newTask.title}"`);
    } else if (createModalType === "Schedule Event") {
      const newEvent = {
        id: `ev-${Date.now()}`,
        day: fDateOrPhone.trim() || "Today",
        time: fSecondary.trim() || "10:00 AM \u2013 10:45 AM",
        title: fName.trim(),
        type: fRegionOrCategory || "Deal Review",
        attendee: fQuotaOrValue.trim() || "Revenue Team"
      };
      setAppState((prev) => ({
        ...prev,
        events: [newEvent, ...prev.events]
      }));
      setActiveNav("Calendar");
      showToast(`Scheduled "${newEvent.title}"`);
    } else if (createModalType === "New Sequence") {
      const newSeq = {
        id: `seq-${Date.now()}`,
        name: fName.trim(),
        segment: fRegionOrCategory || "Outbound",
        status: fStageOrStatus || "Active",
        enrolled: Math.max(0, parseInt(fQuotaOrValue, 10) || 0),
        openRate: Math.min(100, Math.max(0, parseFloat(fClosedWon) || 0)),
        replyRate: Math.min(100, Math.max(0, parseFloat(fWinRate) || 0)),
        meetings: Math.max(0, parseInt(fWonCount, 10) || 0)
      };
      setAppState((prev) => ({
        ...prev,
        sequences: [newSeq, ...prev.sequences]
      }));
      setActiveNav("Email Performance");
      showToast(`Created sequence "${newSeq.name}"`);
    }
    setCreateModalType(null);
  };
  const handleExportCsv = (report) => {
    let csvContent = "";
    if (report.id === "rep-quota") {
      csvContent = `Name,Role,Region,Quota (${CUR.code} k),Closed Won (${CUR.code} k),Attainment (%),Deals Won,Win Rate (%)
`;
      csvContent += computedReps.map((r) => `"${r.name}","${r.role}","${r.region}",${r.quotaK},${r.closedWonK},${r.attainment},${r.wonCount},${r.winRate}`).join("\n");
    } else if (report.id === "rep-pipeline") {
      csvContent = `Company,Deal Title,Stage,Value (${CUR.code} k),Probability (%),Close Date
`;
      csvContent += appState.deals.map((d) => `"${d.company}","${d.title}","${d.stage}",${d.valueK},${d.prob},"${d.closeDate}"`).join("\n");
    } else {
      csvContent = `Company,Industry,Tier,ARR (${CUR.code} k),Health (%)
`;
      csvContent += appState.companies.map((c) => `"${c.name}","${c.industry}","${c.tier}",${c.arrK},${c.health}`).join("\n");
    }
    try {
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "acacia-report.csv");
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (_err) {
    }
    showToast("Exported acacia-report.csv");
  };
  const commandResults = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    const moduleItems = [
      "Overview",
      "Notifications",
      "Contacts",
      "Companies",
      "Deals Pipeline",
      "Sales Analytics",
      "Email Performance",
      "Team Performance",
      "Reports",
      "Tasks & Activities",
      "Teams",
      "Calendar"
    ].filter((m) => !q || m.toLowerCase().includes(q)).map((m) => ({
      kind: "Module",
      label: m,
      sub: "Jump to workspace view",
      action: () => {
        setActiveNav(m);
        setShowCommandPalette(false);
      }
    }));
    const repItems = computedReps.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.region || "").toLowerCase().includes(q)).slice(0, 4).map((r) => ({
      kind: "Rep",
      label: r.name,
      sub: `${r.region} \xB7 ${CUR.sym}${fmtK(r.closedWonK)} (${r.attainment}%)`,
      action: () => {
        openRepDrawer(r);
        setShowCommandPalette(false);
      }
    }));
    const dealItems = appState.deals.filter((d) => !q || d.company.toLowerCase().includes(q) || d.title.toLowerCase().includes(q)).slice(0, 3).map((d) => ({
      kind: "Deal",
      label: `${d.company} \u2014 ${d.title}`,
      sub: `${d.stage} \xB7 ${CUR.sym}${fmtK(d.valueK)}`,
      action: () => {
        setActiveNav("Deals Pipeline");
        setShowCommandPalette(false);
      }
    }));
    return [...repItems, ...dealItems, ...moduleItems].slice(0, 9);
  }, [commandQuery, computedReps, appState.deals]);
  const moduleMeta = {
    "Overview": { section: "Workspace", title: "Executive Overview", leaf: "Command Center" },
    "Notifications": { section: "Workspace", title: "Notifications", leaf: `${unreadCount} Unread` },
    "Contacts": { section: "Records", title: "Contacts Directory", leaf: "All Contacts" },
    "Companies": { section: "Records", title: "Accounts & Companies", leaf: "Portfolio" },
    "Deals Pipeline": { section: "Records", title: "Deals Pipeline", leaf: "Board View" },
    "Sales Analytics": { section: "Intelligence", title: "Sales Analytics", leaf: "Revenue & Velocity" },
    "Email Performance": { section: "Intelligence", title: "Email Performance", leaf: "Sequences" },
    "Team Performance": { section: "Intelligence", title: "Team Performance", leaf: activeTab },
    "Reports": { section: "Intelligence", title: "Reports Hub", leaf: "Live Reports" },
    "Tasks & Activities": { section: "Execution", title: "Tasks & Activities", leaf: "Action Queue" },
    "Teams": { section: "Execution", title: "Teams", leaf: "Members from Books" },
    "Calendar": { section: "Execution", title: "Revenue Calendar", leaf: "Agenda" }
  }[activeNav] || { section: "Intelligence", title: activeNav, leaf: "Overview" };
  const navSections = [
    {
      label: "WORKSPACE",
      items: [
        { name: "Overview", icon: Icons.Grid },
        { name: "Notifications", icon: Icons.Bell, badge: unreadCount > 0 ? unreadCount : null }
      ]
    },
    {
      label: "RECORDS",
      items: [
        { name: "Contacts", icon: Icons.Users },
        { name: "Companies", icon: Icons.Building },
        { name: "Deals Pipeline", icon: Icons.Filter }
      ]
    },
    {
      label: "INTELLIGENCE",
      items: [
        { name: "Sales Analytics", icon: Icons.TrendUp },
        { name: "Email Performance", icon: Icons.Mail },
        { name: "Team Performance", icon: Icons.Users },
        { name: "Reports", icon: Icons.FileText }
      ]
    },
    {
      label: "EXECUTION",
      items: [
        { name: "Tasks & Activities", icon: Icons.CheckSquare },
        { name: "Teams", icon: Icons.Users },
        { name: "Calendar", icon: Icons.Calendar }
      ]
    }
  ];
  return /* @__PURE__ */ React.createElement(
    "div",
    {
      className: `w-full min-h-screen lg:h-screen lg:overflow-hidden transition-colors duration-200 ${dark ? "bg-[#0F1010] text-zinc-100" : "bg-[#F4F5F2] text-[#141514]"}`
    },
    /* @__PURE__ */ React.createElement("div", { className: "w-full h-full p-3 sm:p-4 flex flex-col lg:flex-row gap-4 lg:gap-5 items-stretch" }, /* @__PURE__ */ React.createElement(
      "aside",
      {
        className: `w-full lg:w-[248px] lg:h-[calc(100vh-32px)] shrink-0 rounded-2xl border p-3.5 flex flex-col justify-between lg:overflow-y-auto transition-colors ${dark ? "bg-[#181919] border-zinc-800 text-zinc-200" : "bg-[#FBFBFB] border-[#E7E9E6] text-[#141514]"}`
      },
      /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between px-1.5 pt-0.5 pb-3" }, /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: () => setActiveNav("Team Performance"),
          className: "flex items-center gap-2.5 cursor-pointer"
        },
        /* @__PURE__ */ React.createElement(AcaciaLogoMark, null),
        /* @__PURE__ */ React.createElement("span", { className: "text-[16px] font-bold tracking-tight" }, "Acacia")
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: () => setMobileNavOpen((prev) => !prev),
          className: "lg:hidden p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60",
          "aria-label": "Toggle navigation menu"
        },
        /* @__PURE__ */ React.createElement(Icons.More, null)
      )), /* @__PURE__ */ React.createElement("div", { className: "relative mb-4" }, /* @__PURE__ */ React.createElement("span", { className: "absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" }, /* @__PURE__ */ React.createElement(Icons.Search, { className: "w-3.5 h-3.5" })), /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "text",
          value: searchQuery,
          onFocus: () => {
            setShowCommandPalette(true);
            setCommandQuery(searchQuery);
          },
          onChange: (e) => setSearchQuery(e.target.value),
          placeholder: "Search everything",
          className: `w-full pl-8 pr-11 py-1.5 text-xs rounded-lg border outline-none transition-colors ${dark ? "bg-zinc-900 border-zinc-800 text-zinc-100 placeholder:text-zinc-500" : "bg-white border-[#E5E7E4] text-[#141514] placeholder:text-zinc-400"}`
        }
      ), /* @__PURE__ */ React.createElement(
        "span",
        {
          className: `absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium px-1.5 py-0.5 rounded border pointer-events-none ${dark ? "bg-zinc-800 border-zinc-700 text-zinc-400" : "bg-[#F4F5F2] border-[#E4E6E3] text-zinc-500"}`
        },
        "\u2318K"
      )), /* @__PURE__ */ React.createElement("nav", { className: `${mobileNavOpen ? "block" : "hidden"} lg:block space-y-4` }, navSections.map((section) => /* @__PURE__ */ React.createElement("div", { key: section.label }, /* @__PURE__ */ React.createElement("div", { className: "px-2.5 mb-1 text-[10px] font-semibold tracking-[0.06em] uppercase text-zinc-400" }, section.label), /* @__PURE__ */ React.createElement("ul", { className: "space-y-0.5" }, section.items.map((item) => {
        const IconComp = item.icon;
        const isActive = activeNav === item.name;
        return /* @__PURE__ */ React.createElement("li", { key: item.name }, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            onClick: () => {
              setActiveNav(item.name);
              setMobileNavOpen(false);
            },
            className: `w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${isActive ? "bg-[#141514] text-white" : dark ? "text-zinc-300 hover:bg-zinc-800/80" : "text-zinc-600 hover:bg-[#EFEFED] hover:text-[#141514]"}`
          },
          /* @__PURE__ */ React.createElement("span", { className: "flex items-center gap-2.5 min-w-0" }, /* @__PURE__ */ React.createElement(IconComp, { className: `w-3.5 h-3.5 shrink-0 ${isActive ? "text-white" : "text-zinc-400"}` }), /* @__PURE__ */ React.createElement("span", { className: "truncate" }, item.name)),
          item.badge !== null && item.badge !== void 0 && /* @__PURE__ */ React.createElement(
            "span",
            {
              className: `text-[10px] font-semibold px-1.5 py-0.2 rounded-full tabular-nums ${isActive ? "bg-emerald-400/20 text-emerald-300" : "bg-[#EAF8F1] text-[#2B875E]"}`
            },
            item.badge
          )
        ));
      })))))),
      /* @__PURE__ */ React.createElement("div", { className: `relative mt-5 pt-3 border-t ${mobileNavOpen ? "block" : "hidden"} lg:block ${dark ? "border-zinc-800" : "border-[#ECEEED]"}` }, showProfileMenu && /* @__PURE__ */ React.createElement("div", { className: `absolute bottom-14 left-0 right-0 rounded-xl border p-2 shadow-lg z-30 text-xs animate-fade-up ${dark ? "bg-zinc-900 border-zinc-700 text-zinc-100" : "bg-white border-[#E5E7E4] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "px-2.5 py-1.5 text-[10.5px] font-semibold text-zinc-400 uppercase" }, "Acacia Workspace"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
        setShowProfileMenu(false);
        showToast("Active workspace: Acacia Revenue");
      }, className: "w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium cursor-pointer flex items-center justify-between" }, /* @__PURE__ */ React.createElement("span", null, "Acacia Revenue HQ"), /* @__PURE__ */ React.createElement("span", { className: "w-2 h-2 rounded-full bg-[#44B684]" })), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
        setShowProfileMenu(false);
        setDark((p) => !p);
      }, className: "w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer" }, "Switch to ", dark ? "Light" : "Dark", " Theme"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
        setShowProfileMenu(false);
        setShowHelpModal(true);
      }, className: "w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer" }, "Workspace & Font Settings"), window.AcxTeamSync && /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
        setShowProfileMenu(false);
        window.AcxTeamSync.logout();
      }, className: "w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer" }, "Sign out", window.AcxTeamSync.user() ? " (" + (window.AcxTeamSync.user().email || "") + ")" : "")), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: () => setShowProfileMenu((prev) => !prev),
          className: `w-full flex items-center justify-between p-2 rounded-xl border text-left cursor-pointer transition-colors ${dark ? "bg-zinc-900/80 border-zinc-800 hover:border-zinc-700" : "bg-white border-[#E7E9E6] hover:border-zinc-300"}`
        },
        /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5 min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "w-8 h-8 rounded-full bg-[#EAF8F1] text-[#2B875E] text-xs font-bold flex items-center justify-center shrink-0" }, "AC"), /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-semibold truncate" }, "Acacia Workspace"), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 truncate" }, "Revenue Operations"))),
        /* @__PURE__ */ React.createElement(Icons.More, { className: "w-3.5 h-3.5 text-zinc-400 shrink-0" })
      ))
    ), /* @__PURE__ */ React.createElement("div", { className: "flex-1 min-w-0 lg:h-[calc(100vh-32px)] flex flex-col lg:overflow-y-auto pr-0.5" }, /* @__PURE__ */ React.createElement("header", { className: "flex flex-wrap items-center justify-between gap-3 pb-4 shrink-0" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5 text-xs" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, moduleMeta.section), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-300" }, "/"), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, moduleMeta.title), /* @__PURE__ */ React.createElement("span", { className: "text-zinc-300" }, "/"), /* @__PURE__ */ React.createElement("span", { className: `font-semibold ${dark ? "text-white" : "text-[#141514]"}` }, moduleMeta.leaf)), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: periodKey,
        onChange: (e) => {
          const k = e.target.value;
          if (k === "custom" && !customFrom && !customTo) {
            setCustomFrom(periodRange.from);
            setCustomTo(periodRange.to);
          }
          setPeriodKey(k);
        },
        "aria-label": "Period",
        className: `px-3 py-1.5 rounded-full border text-xs font-medium cursor-pointer outline-none ${dark ? "bg-[#181919] border-zinc-800 text-zinc-200" : "bg-white border-[#E5E7E4] text-[#141514]"}`
      },
      PERIOD_PRESETS.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.key, value: p.key }, p.label))
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "date",
        value: periodKey === "custom" ? customFrom : periodRange.from,
        onChange: (e) => {
          if (periodKey !== "custom") setCustomTo(periodRange.to);
          setCustomFrom(e.target.value);
          setPeriodKey("custom");
        },
        "aria-label": "From date",
        className: `px-2.5 py-1 rounded-full border text-xs outline-none ${dark ? "bg-[#181919] border-zinc-800 text-zinc-200" : "bg-white border-[#E5E7E4] text-[#141514]"}`
      }
    ), /* @__PURE__ */ React.createElement("span", { className: "text-xs text-zinc-400" }, "to"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "date",
        value: periodKey === "custom" ? customTo : periodRange.to,
        onChange: (e) => {
          if (periodKey !== "custom") setCustomFrom(periodRange.from);
          setCustomTo(e.target.value);
          setPeriodKey("custom");
        },
        "aria-label": "To date",
        className: `px-2.5 py-1 rounded-full border text-xs outline-none ${dark ? "bg-[#181919] border-zinc-800 text-zinc-200" : "bg-white border-[#E5E7E4] text-[#141514]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          setShowAlertsPopover((prev) => !prev);
          setShowFontPopover(false);
          setShowHelpModal(false);
        },
        className: `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${dark ? "bg-[#181919] border-zinc-800 text-zinc-200 hover:bg-zinc-800" : "bg-white border-[#E5E7E4] text-[#141514] hover:bg-zinc-50"}`
      },
      /* @__PURE__ */ React.createElement("span", null, "Alerts"),
      /* @__PURE__ */ React.createElement("span", { className: "text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-[#EAF8F1] text-[#2B875E] tabular-nums" }, unreadCount)
    ), showAlertsPopover && /* @__PURE__ */ React.createElement("div", { className: `absolute right-0 mt-2 w-80 rounded-2xl border p-3.5 shadow-lg z-40 animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between pb-2 mb-2 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold" }, "Workspace Alerts"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
      setShowAlertsPopover(false);
      setActiveNav("Notifications");
    }, className: "text-[11px] font-medium text-[#2B875E] hover:underline cursor-pointer" }, "View all")), appState.notifications.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "py-6 text-center text-xs text-zinc-400" }, "No alerts yet. Activity notifications will appear here as you add reps and deals.") : /* @__PURE__ */ React.createElement("div", { className: "space-y-1.5 max-h-60 overflow-y-auto" }, appState.notifications.slice(0, 4).map((n) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: n.id,
        type: "button",
        onClick: () => {
          setShowAlertsPopover(false);
          if (n.repId && repsById[n.repId]) openRepDrawer(repsById[n.repId]);
        },
        className: `w-full text-left p-2 rounded-lg text-xs cursor-pointer ${dark ? "hover:bg-zinc-800/70" : "hover:bg-[#F7F8F6]"}`
      },
      /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, n.title),
      /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 mt-0.5" }, n.desc)
    ))))), /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          setShowFontPopover((prev) => !prev);
          setShowAlertsPopover(false);
          setShowHelpModal(false);
        },
        title: "Customize dashboard font family and size",
        "aria-label": "Font customization settings",
        className: `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${showFontPopover ? "bg-[#141514] text-white border-[#141514]" : dark ? "bg-[#181919] border-zinc-800 text-zinc-200 hover:bg-zinc-800" : "bg-white border-[#E5E7E4] text-[#141514] hover:bg-zinc-50"}`
      },
      /* @__PURE__ */ React.createElement("span", { className: "font-semibold tracking-tight" }, "Aa"),
      /* @__PURE__ */ React.createElement("span", { className: "hidden sm:inline" }, "Font")
    ), showFontPopover && /* @__PURE__ */ React.createElement(
      "div",
      {
        className: `fixed sm:absolute right-3 sm:right-0 left-3 sm:left-auto mt-2 sm:w-[430px] rounded-2xl border p-4 shadow-xl z-40 animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}`
      },
      /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between pb-2.5 mb-3 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-xs font-bold" }, "Typography & Scale (", FONT_OPTIONS.length, " Fonts)"), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, "Filter by category or search \xB7 Saved in browser")), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: resetFontSettings,
          className: "text-[11px] font-medium text-[#2B875E] hover:underline cursor-pointer"
        },
        "Reset"
      )),
      /* @__PURE__ */ React.createElement("div", { className: "mb-3 space-y-2" }, /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement("span", { className: "absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" }, /* @__PURE__ */ React.createElement(Icons.Search, { className: "w-3.5 h-3.5" })), /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "text",
          value: fontSearchQuery,
          onChange: (e) => setFontSearchQuery(e.target.value),
          placeholder: "Search font name, style, or category...",
          className: `w-full pl-8 pr-7 py-1.5 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white placeholder:text-zinc-500" : "bg-[#FAFBF9] border-[#E5E7E5] text-[#141514] placeholder:text-zinc-400"}`
        }
      ), fontSearchQuery && /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: () => setFontSearchQuery(""),
          "aria-label": "Clear font search",
          className: "absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
        },
        /* @__PURE__ */ React.createElement(Icons.Close, { className: "w-3 h-3" })
      )), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1" }, FONT_CATEGORIES.map((cat) => {
        const activeCat = fontCategoryFilter === cat;
        return /* @__PURE__ */ React.createElement(
          "button",
          {
            key: cat,
            type: "button",
            onClick: () => setFontCategoryFilter(cat),
            className: `px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${activeCat ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400 hover:text-white" : "bg-[#F4F5F2] text-zinc-600 hover:text-[#141514]"}`
          },
          cat
        );
      }))),
      /* @__PURE__ */ React.createElement("div", { className: "mb-3 max-h-52 overflow-y-auto pr-0.5 space-y-3" }, groupedFontOptions.length === 0 ? /* @__PURE__ */ React.createElement("div", { className: "py-6 text-center text-xs text-zinc-400" }, "No fonts match \u201C", fontSearchQuery, "\u201D in ", fontCategoryFilter, ".") : groupedFontOptions.map((group) => /* @__PURE__ */ React.createElement("div", { key: group.category }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5" }, /* @__PURE__ */ React.createElement("span", null, group.category), /* @__PURE__ */ React.createElement("span", null, group.fonts.length)), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-1.5" }, group.fonts.map((font) => {
        const selected = fontSettings.bodyFontId === font.id;
        return /* @__PURE__ */ React.createElement(
          "button",
          {
            key: font.id,
            type: "button",
            onClick: () => updateFontSetting({ bodyFontId: font.id }),
            style: { fontFamily: font.cssFamily },
            className: `p-2 rounded-xl border text-left transition-all cursor-pointer ${selected ? "bg-[#141514] text-white border-[#141514]" : dark ? "bg-zinc-900/80 border-zinc-800 hover:border-zinc-700" : "bg-[#FAFBF9] border-[#ECEEED] hover:border-zinc-300"}`
          },
          /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between gap-1" }, /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold truncate" }, font.name), selected && /* @__PURE__ */ React.createElement("span", { className: "w-1.5 h-1.5 rounded-full bg-[#8BE0B0] shrink-0" })),
          /* @__PURE__ */ React.createElement("div", { className: `text-[10px] truncate mt-0.5 ${selected ? "text-zinc-300" : "text-zinc-400"}` }, font.tag)
        );
      }))))),
      /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-2.5 mb-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 mb-1" }, "Heading Pairing"), /* @__PURE__ */ React.createElement(
        "select",
        {
          value: fontSettings.headingFontId,
          onChange: (e) => updateFontSetting({ headingFontId: e.target.value }),
          className: `w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
        },
        /* @__PURE__ */ React.createElement("option", { value: "match-body" }, "Match Body Font"),
        fontOptionGroups(FONT_OPTIONS)
      )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 mb-1" }, "Font Scale"), /* @__PURE__ */ React.createElement("div", { className: `grid grid-cols-3 p-0.5 rounded-lg border ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#F4F5F2] border-[#E5E7E5]"}` }, FONT_SCALES.map((sc) => {
        const activeSc = fontSettings.scaleId === sc.id;
        return /* @__PURE__ */ React.createElement(
          "button",
          {
            key: sc.id,
            type: "button",
            onClick: () => updateFontSetting({ scaleId: sc.id }),
            className: `py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${activeSc ? "bg-[#141514] text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`
          },
          sc.label
        );
      })))),
      /* @__PURE__ */ React.createElement(
        "div",
        {
          className: `p-3 rounded-xl border ${dark ? "bg-zinc-900/90 border-zinc-800" : "bg-[#F8FAF9] border-[#E6EAE8]"}`
        },
        /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-400 mb-1" }, /* @__PURE__ */ React.createElement("span", null, "Live Preview \xB7 ", activeBodyFont.category), /* @__PURE__ */ React.createElement("span", null, activeScale.label, " (", activeScale.badge, ")")),
        /* @__PURE__ */ React.createElement(
          "div",
          {
            style: { fontFamily: activeHeadingFont.cssFamily },
            className: "text-sm font-bold leading-snug tabular-nums"
          },
          "Acacia Team Performance \xB7 ",
          CUR.sym,
          "0k (0%)"
        ),
        /* @__PURE__ */ React.createElement(
          "div",
          {
            style: { fontFamily: activeBodyFont.cssFamily },
            className: "text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums"
          },
          "0123456789 \xB7 ",
          activeBodyFont.name
        )
      )
    )), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => setDark((prev) => !prev),
        "aria-label": "Toggle Light/Dark Mode",
        className: `w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${dark ? "bg-[#181919] border-zinc-800 text-zinc-300 hover:bg-zinc-800" : "bg-white border-[#E5E7E4] text-zinc-600 hover:bg-zinc-50"}`
      },
      dark ? /* @__PURE__ */ React.createElement(Icons.Moon, { className: "w-3.5 h-3.5" }) : /* @__PURE__ */ React.createElement(Icons.Sun, { className: "w-3.5 h-3.5" })
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          setShowHelpModal(true);
          setShowFontPopover(false);
          setShowAlertsPopover(false);
          setConfirmResetWorkspace(false);
        },
        "aria-label": "Workspace settings and guide",
        className: `w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${dark ? "bg-[#181919] border-zinc-800 text-zinc-300 hover:bg-zinc-800" : "bg-white border-[#E5E7E4] text-zinc-600 hover:bg-zinc-50"}`
      },
      /* @__PURE__ */ React.createElement(Icons.Help, { className: "w-3.5 h-3.5" })
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => openCreateModal("Add Rep"),
        className: "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#141514] hover:bg-[#27272A] text-white text-xs font-medium transition-colors cursor-pointer"
      },
      /* @__PURE__ */ React.createElement(Icons.Plus, { className: "w-3.5 h-3.5" }),
      /* @__PURE__ */ React.createElement("span", null, "Create")
    ), /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "w-8 h-8 rounded-full bg-[#141514] text-white text-xs font-bold flex items-center justify-center shrink-0 select-none",
        title: "Acacia Workspace"
      },
      "AC"
    ))), /* @__PURE__ */ React.createElement("div", { className: "flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4 shrink-0" }, /* @__PURE__ */ React.createElement("h1", { className: "text-2xl sm:text-[28px] font-bold tracking-tight" }, moduleMeta.title), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-5 sm:gap-7" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement("div", { className: `w-9 h-9 rounded-xl border flex items-center justify-center ${dark ? "bg-[#181919] border-zinc-800 text-zinc-300" : "bg-white border-[#E6E8E5] text-zinc-600"}` }, /* @__PURE__ */ React.createElement(Icons.Target, { className: "w-4 h-4" })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, /* @__PURE__ */ React.createElement("span", { className: "text-sm font-bold tabular-nums" }, teamSummary.attainmentPct, "%"), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, teamSummary.attainmentSub)), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 leading-tight mt-0.5" }, "Team attainment"))), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement("div", { className: `w-9 h-9 rounded-xl border flex items-center justify-center ${dark ? "bg-[#181919] border-zinc-800 text-zinc-300" : "bg-white border-[#E6E8E5] text-zinc-600"}` }, /* @__PURE__ */ React.createElement(Icons.Users, { className: "w-4 h-4" })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "text-sm font-bold tabular-nums" }, teamSummary.aeCount), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400 leading-tight mt-0.5" }, "Account executives"))))), activeNav === "Team Performance" && /* @__PURE__ */ React.createElement("div", { className: `flex items-center gap-6 border-b mb-5 shrink-0 ${dark ? "border-zinc-800" : "border-[#E5E7E4]"}` }, ["Leaderboard", "Quotas", "My Targets", "Activity"].map((tab) => {
      const isTabActive = activeTab === tab;
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: tab,
          type: "button",
          onClick: () => setActiveTab(tab),
          className: `pb-2.5 text-xs sm:text-[13px] font-medium relative transition-colors cursor-pointer ${isTabActive ? dark ? "text-white font-semibold" : "text-[#141514] font-semibold" : "text-zinc-400 hover:text-zinc-600"}`
        },
        tab,
        isTabActive && /* @__PURE__ */ React.createElement("span", { className: `absolute left-0 right-0 -bottom-[1px] h-[2px] rounded-full ${dark ? "bg-white" : "bg-[#141514]"}` })
      );
    })), activeNav === "Team Performance" && (invoiceSales.matchedCount > 0 || invoiceSales.unmatched.length > 0) && /* @__PURE__ */ React.createElement("div", { className: `mb-4 p-3.5 rounded-2xl border text-xs shrink-0 ${dark ? "bg-[#181919] border-zinc-800" : "bg-white border-[#E6E8E5]"}` }, /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, "Books invoices \xB7 ", timeframe, ": ", invoiceSales.matchedCount, " invoice", invoiceSales.matchedCount === 1 ? "" : "s", ", ", CUR.sym, fmtK(invoiceSales.matchedK), " credited to reps as closed won"), invoiceSales.unmatched.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Sales persons without a rep:"), invoiceSales.unmatched.map((u) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: u.label,
        type: "button",
        onClick: () => {
          const id = `rep-${Date.now()}-${Math.floor(Math.random() * 1e3)}`;
          setAppState((prev) => ({
            ...prev,
            reps: [
              ...prev.reps,
              {
                id,
                name: u.label,
                initials: getInitials(u.label),
                avatarBg: AVATAR_GRADIENTS[prev.reps.length % AVATAR_GRADIENTS.length],
                role: u.emp && u.emp.position || "Sales",
                region: "East",
                quotaK: 500,
                closedWonK: 0,
                wonCount: 0,
                winRate: 0,
                calls: 0,
                emails: 0,
                demos: 0,
                employeeKey: u.emp && u.emp.key || ""
              }
            ]
          }));
          showToast(`Added ${u.label} as a rep`);
        },
        className: `px-2.5 py-1 rounded-full border cursor-pointer ${dark ? "border-zinc-700 text-zinc-200" : "border-[#E5E7E4] text-zinc-700 hover:bg-zinc-50"}`
      },
      "+ ",
      u.label,
      " (",
      u.count,
      " \xB7 ",
      CUR.sym,
      fmtK(u.k),
      ")"
    )))), activeNav === "Team Performance" && activeTab === "Leaderboard" && (computedReps.length === 0 ? /* @__PURE__ */ React.createElement(
      EmptyStateCard,
      {
        icon: Icons.Users,
        title: "No Account Executives in Acacia Yet",
        description: "Add your sales team members with their quota targets and closed-won performance to populate the Top Performers Podium and Ranking leaderboard.",
        actionLabel: "Add Account Executive",
        onAction: () => openCreateModal("Add Rep"),
        dark
      }
    ) : /* @__PURE__ */ React.createElement("div", { className: "flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(360px,0.88fr)_1.32fr] gap-5 items-stretch animate-fade-up" }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex flex-col" }, /* @__PURE__ */ React.createElement(
      PodiumCard,
      {
        reps: computedReps,
        onSelectRep: openRepDrawer,
        onAddRep: () => openCreateModal("Add Rep"),
        dark
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex flex-col" }, /* @__PURE__ */ React.createElement(
      RankingCard,
      {
        reps: filteredReps,
        periodLabel: teamSummary.periodLabel,
        onSelectRep: openRepDrawer,
        onAddRep: () => openCreateModal("Add Rep"),
        dark
      }
    )))), activeNav === "Team Performance" && activeTab === "Quotas" && /* @__PURE__ */ React.createElement(
      QuotasView,
      {
        reps: filteredReps,
        timeframe,
        onUpdateQuota: (repId, newPeriodQuotaK) => {
          const normalizedQuarterQuota = Math.max(1, Math.round(newPeriodQuotaK / timeframeFactor));
          setAppState((prev) => ({
            ...prev,
            reps: prev.reps.map((r) => r.id === repId ? { ...r, quotaK: normalizedQuarterQuota } : r)
          }));
          showToast("Updated territory quota target");
        },
        onSelectRep: openRepDrawer,
        onAddRep: () => openCreateModal("Add Rep"),
        dark,
        canEditRep
      }
    ), activeNav === "Team Performance" && activeTab === "My Targets" && /* @__PURE__ */ React.createElement(
      MyTargetsView,
      {
        reps: appState.reps,
        deals: appState.deals,
        me,
        isManager,
        dark,
        onSavePlan: savePlan,
        onCreateProfile: createMyProfile,
        onLinkProfile: linkMyProfile
      }
    ), activeNav === "Team Performance" && activeTab === "Activity" && /* @__PURE__ */ React.createElement(
      ActivityView,
      {
        reps: filteredReps,
        deals: appState.deals,
        repsById,
        onSelectRep: openRepDrawer,
        onAddRep: () => openCreateModal("Add Rep"),
        dark
      }
    ), activeNav === "Overview" && /* @__PURE__ */ React.createElement(
      OverviewModule,
      {
        reps: computedReps,
        deals: appState.deals,
        companies: appState.companies,
        onNavigate: setActiveNav,
        onSelectRep: openRepDrawer,
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Notifications" && /* @__PURE__ */ React.createElement(
      NotificationsModule,
      {
        notifications: appState.notifications,
        onMarkAllRead: () => {
          setAppState((prev) => ({
            ...prev,
            notifications: prev.notifications.map((n) => ({ ...n, unread: false }))
          }));
          showToast("All notifications marked as read");
        },
        onToggleRead: (id) => setAppState((prev) => ({
          ...prev,
          notifications: prev.notifications.map((n) => n.id === id ? { ...n, unread: !n.unread } : n)
        })),
        onDismiss: (id) => setAppState((prev) => ({
          ...prev,
          notifications: prev.notifications.filter((n) => n.id !== id)
        })),
        onOpenRep: (repId) => repsById[repId] && openRepDrawer(repsById[repId]),
        dark
      }
    ), activeNav === "Contacts" && /* @__PURE__ */ React.createElement(
      ContactsModule,
      {
        contacts: appState.contacts,
        repsById,
        onSelectContact: (contact) => setDrawerState({ type: "contact", contact }),
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Companies" && /* @__PURE__ */ React.createElement(
      CompaniesModule,
      {
        companies: companiesWithBooks,
        repsById,
        onSelectCompany: (company) => setDrawerState({ type: "company", company }),
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Deals Pipeline" && /* @__PURE__ */ React.createElement(
      DealsPipelineModule,
      {
        deals: appState.deals,
        invoices: pipelineInvoices,
        repsById,
        onAdvanceStage: (dealId, nextStage) => {
          setAppState((prev) => ({
            ...prev,
            deals: prev.deals.map(
              (d) => d.id === dealId ? { ...d, stage: nextStage, prob: nextStage === "Closed Won" ? 100 : Math.min(90, d.prob + 20) } : d
            )
          }));
          showToast(`Moved deal to ${nextStage}`);
        },
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Sales Analytics" && /* @__PURE__ */ React.createElement(
      SalesAnalyticsModule,
      {
        reps: computedReps,
        deals: appState.deals,
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Email Performance" && /* @__PURE__ */ React.createElement(
      EmailPerformanceModule,
      {
        sequences: appState.sequences,
        onToggleSequence: (id) => setAppState((prev) => ({
          ...prev,
          sequences: prev.sequences.map(
            (s) => s.id === id ? { ...s, status: s.status === "Active" ? "Paused" : "Active" } : s
          )
        })),
        onOpenCreate: openCreateModal,
        dark
      }
    ), activeNav === "Reports" && /* @__PURE__ */ React.createElement(
      ReportsModule,
      {
        reps: computedReps,
        deals: appState.deals,
        companies: appState.companies,
        onRunReport: (rep) => setReportPreview(rep),
        onExportCsv: handleExportCsv,
        dark
      }
    ), activeNav === "Tasks & Activities" && /* @__PURE__ */ React.createElement(
      TasksModule,
      {
        tasks: appState.tasks,
        repsById,
        reps: appState.reps,
        teams: appState.teams,
        deals: appState.deals,
        companies: companiesWithBooks,
        followUps: taskFollowUps,
        defaultOwnerId: myRepId || "",
        presetTeam: taskTeamPreset,
        onToggleTask: (id) => setAppState((prev) => ({
          ...prev,
          tasks: prev.tasks.map(
            (t) => t.id === id ? { ...t, done: !t.done, completedAt: !t.done ? (/* @__PURE__ */ new Date()).toISOString() : "" } : t
          )
        })),
        onAddTask: addTask,
        onUpdateTask: updateTask,
        onDeleteTask: (id) => setAppState((prev) => ({
          ...prev,
          tasks: prev.tasks.filter((t) => t.id !== id)
        })),
        dark
      }
    ), activeNav === "Teams" && /* @__PURE__ */ React.createElement(
      TeamsModule,
      {
        teams: appState.teams,
        employees,
        empState,
        reps: computedReps,
        tasks: appState.tasks,
        periodLabel: timeframe,
        onAddTask: addTask,
        onViewTasks: (teamId) => {
          setTaskTeamPreset(teamId);
          setActiveNav("Tasks & Activities");
        },
        onReloadEmployees: loadEmployees,
        onSaveTeam: (team) => {
          setAppState((prev) => {
            const exists = prev.teams.some((t) => t.id === team.id);
            return {
              ...prev,
              teams: exists ? prev.teams.map((t) => t.id === team.id ? team : t) : [team, ...prev.teams]
            };
          });
          showToast(`Saved team "${team.name}"`);
        },
        onDeleteTeam: (id) => {
          setAppState((prev) => ({
            ...prev,
            teams: prev.teams.filter((t) => t.id !== id),
            tasks: prev.tasks.map((t) => t.teamId === id ? { ...t, teamId: "" } : t)
          }));
          showToast("Team deleted");
        },
        dark
      }
    ), activeNav === "Calendar" && /* @__PURE__ */ React.createElement(
      CalendarModule,
      {
        events: appState.events,
        onOpenSchedule: () => openCreateModal("Schedule Event"),
        onDeleteEvent: (id) => setAppState((prev) => ({
          ...prev,
          events: prev.events.filter((ev) => ev.id !== id)
        })),
        dark
      }
    ))),
    /* @__PURE__ */ React.createElement(
      DetailDrawer,
      {
        drawerState,
        repsById,
        deals: appState.deals,
        onDeleteRep: (repId) => {
          setAppState((prev) => ({
            ...prev,
            reps: prev.reps.filter((r) => r.id !== repId)
          }));
          showToast("Removed Account Executive");
        },
        onClose: () => setDrawerState(null),
        dark
      }
    ),
    showCommandPalette && /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-start justify-center pt-20 p-4" }, /* @__PURE__ */ React.createElement("div", { onClick: () => setShowCommandPalette(false), className: "fixed inset-0 bg-black/30 backdrop-blur-[1px]" }), /* @__PURE__ */ React.createElement("div", { className: `relative z-10 w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3 px-4 py-3 border-b border-zinc-200/70 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement(Icons.Search, { className: "w-4 h-4 text-zinc-400" }), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: commandQuery,
        onChange: (e) => setCommandQuery(e.target.value),
        placeholder: "Jump to rep, deal, or Acacia workspace module...",
        className: "flex-1 bg-transparent text-sm outline-none",
        autoFocus: true
      }
    ), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setShowCommandPalette(false), className: "text-[11px] px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-400 cursor-pointer" }, "ESC")), /* @__PURE__ */ React.createElement("div", { className: "max-h-80 overflow-y-auto p-2 space-y-1" }, commandResults.map((res, idx) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: idx,
        type: "button",
        onClick: res.action,
        className: `w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-xs cursor-pointer ${dark ? "hover:bg-zinc-800" : "hover:bg-[#F4F5F2]"}`
      },
      /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "font-semibold" }, res.label), /* @__PURE__ */ React.createElement("div", { className: "text-[11px] text-zinc-400" }, res.sub)),
      /* @__PURE__ */ React.createElement("span", { className: `text-[10.5px] font-medium px-2 py-0.5 rounded-full ${dark ? "bg-zinc-800 text-zinc-300" : "bg-white border border-[#E5E7E4] text-zinc-600"}` }, res.kind)
    ))))),
    createModalType && /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-center justify-center p-4" }, /* @__PURE__ */ React.createElement("div", { onClick: () => setCreateModalType(null), className: "fixed inset-0 bg-black/30 backdrop-blur-[1px]" }), /* @__PURE__ */ React.createElement("div", { className: `relative z-10 w-full max-w-lg rounded-2xl border p-6 shadow-xl animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-4" }, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, "Add to Acacia Workspace"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setCreateModalType(null), className: "p-1 text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-1.5 mb-4" }, ["Add Rep", "New Deal", "Add Contact", "Add Company", "Create Task", "Schedule Event", "New Sequence"].map((type) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: type,
        type: "button",
        onClick: () => openCreateModal(type),
        className: `px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${createModalType === type ? "bg-[#141514] text-white" : dark ? "bg-zinc-900 text-zinc-400" : "bg-[#F4F5F2] text-zinc-600"}`
      },
      type
    ))), /* @__PURE__ */ React.createElement("form", { onSubmit: handleQuickCreateSubmit, className: "space-y-3 text-xs" }, createModalType === "Add Rep" && /* @__PURE__ */ React.createElement(React.Fragment, null, employees.length > 0 && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Pick from Books employees"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fEmployeeKey,
        onChange: (e) => {
          const emp = employees.find((x) => x.key === e.target.value);
          setFEmployeeKey(e.target.value);
          if (emp) {
            setFName(emp.name);
            if (emp.position) setFSecondary(emp.position);
          }
        },
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "Type a name instead"),
      employees.map((emp) => /* @__PURE__ */ React.createElement("option", { key: emp.key, value: emp.key }, emp.name, emp.position ? ` \xB7 ${emp.position}` : ""))
    )), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Full Name *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "e.g. Jordan Vance",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Role / Title"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fSecondary,
        onChange: (e) => setFSecondary(e.target.value),
        placeholder: "Account Executive",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Region / Territory"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["East", "West", "Central", "South", "North", "EMEA", "APAC"].map((reg) => /* @__PURE__ */ React.createElement("option", { key: reg, value: reg }, reg))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Quarterly Quota (", CUR.code, " k) *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        required: true,
        min: "1",
        step: "any",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "e.g. 500",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Closed Won (", CUR.code, " k)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        step: "any",
        value: fClosedWon,
        onChange: (e) => setFClosedWon(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Deals Won"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        value: fWonCount,
        onChange: (e) => setFWonCount(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Win Rate (%)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        max: "100",
        value: fWinRate,
        onChange: (e) => setFWinRate(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )))), createModalType === "New Deal" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Deal Title *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "e.g. Enterprise Annual License",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Company *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fSecondary,
        onChange: (e) => setFSecondary(e.target.value),
        placeholder: "e.g. Acme Corp",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Value (", CUR.code, " k) *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        required: true,
        min: "0",
        step: "any",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "120",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Stage"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fStageOrStatus,
        onChange: (e) => setFStageOrStatus(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["Discovery", "Qualification", "Proposal", "Negotiation", "Closed Won"].map((st) => /* @__PURE__ */ React.createElement("option", { key: st, value: st }, st))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Close Date"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fDateOrPhone,
        onChange: (e) => setFDateOrPhone(e.target.value),
        placeholder: "e.g. Dec 30",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Owner Rep"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fOwnerId,
        onChange: (e) => setFOwnerId(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "Unassigned"),
      appState.reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name, " (", r.region, ")"))
    ))), createModalType === "Add Contact" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Contact Name *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "Full name",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Job Title"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fSecondary,
        onChange: (e) => setFSecondary(e.target.value),
        placeholder: "VP of Revenue",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Company"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "Company name",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Email"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "email",
        value: fDateOrPhone,
        onChange: (e) => setFDateOrPhone(e.target.value),
        placeholder: "name@company.com",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Buying Role"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["Champion", "Economic Buyer", "Decision Maker", "Evaluator"].map((role) => /* @__PURE__ */ React.createElement("option", { key: role, value: role }, role))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Owner Rep"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fOwnerId,
        onChange: (e) => setFOwnerId(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "Unassigned"),
      appState.reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))
    )))), createModalType === "Add Company" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Company Name *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "Company name",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Industry"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fSecondary,
        onChange: (e) => setFSecondary(e.target.value),
        placeholder: "e.g. FinTech",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Tier"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["Enterprise", "Mid-Market", "Growth"].map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, t))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "ARR (", CUR.code, " k)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Health (%)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "1",
        max: "100",
        value: fWinRate,
        onChange: (e) => setFWinRate(e.target.value),
        placeholder: "90",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )))), createModalType === "Create Task" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Task Title *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "e.g. Send revised enterprise proposal",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Priority"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["Urgent", "High", "Normal", "Low"].map((p) => /* @__PURE__ */ React.createElement("option", { key: p, value: p }, p))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Due Date"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "date",
        value: fDateOrPhone,
        onChange: (e) => setFDateOrPhone(e.target.value),
        placeholder: "Today",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Assignee"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fOwnerId,
        onChange: (e) => setFOwnerId(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "Unassigned"),
      appState.reps.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.name))
    ))), appState.teams.length > 0 && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Team"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fTeamId,
        onChange: (e) => setFTeamId(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "No team"),
      appState.teams.map((t) => /* @__PURE__ */ React.createElement("option", { key: t.id, value: t.id }, t.name))
    ))), createModalType === "Schedule Event" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Event Title *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "e.g. Weekly Pipeline Review",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Type"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      },
      ["Deal Review", "QBR", "Demo", "Coaching"].map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, t))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Date"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fDateOrPhone,
        onChange: (e) => setFDateOrPhone(e.target.value),
        placeholder: "Today",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Time"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fSecondary,
        onChange: (e) => setFSecondary(e.target.value),
        placeholder: "10:00 AM",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Attendees"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "e.g. Sales Leadership & Account Executives",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), createModalType === "New Sequence" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Sequence Name *"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        required: true,
        value: fName,
        onChange: (e) => setFName(e.target.value),
        placeholder: "e.g. Enterprise Outbound",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`,
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Target Segment"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: fRegionOrCategory,
        onChange: (e) => setFRegionOrCategory(e.target.value),
        placeholder: "Enterprise / Mid-Market",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-3 gap-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Enrolled"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        value: fQuotaOrValue,
        onChange: (e) => setFQuotaOrValue(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Open Rate (%)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        max: "100",
        step: "any",
        value: fClosedWon,
        onChange: (e) => setFClosedWon(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block font-medium text-zinc-400 mb-1" }, "Reply Rate (%)"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "0",
        max: "100",
        step: "any",
        value: fWinRate,
        onChange: (e) => setFWinRate(e.target.value),
        placeholder: "0",
        className: `w-full px-3 py-2 rounded-xl border outline-none ${dark ? "bg-zinc-900 border-zinc-800 text-white" : "bg-[#FAFBF9] border-[#E5E7E5]"}`
      }
    )))), /* @__PURE__ */ React.createElement("div", { className: "pt-2 flex justify-end gap-2" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setCreateModalType(null), className: "px-4 py-2 rounded-full text-zinc-400 cursor-pointer" }, "Cancel"), /* @__PURE__ */ React.createElement("button", { type: "submit", className: "px-5 py-2 rounded-full bg-[#141514] text-white font-semibold cursor-pointer" }, "Save to Acacia"))))),
    showHelpModal && /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-center justify-center p-4" }, /* @__PURE__ */ React.createElement("div", { onClick: () => setShowHelpModal(false), className: "fixed inset-0 bg-black/30 backdrop-blur-[1px]" }), /* @__PURE__ */ React.createElement("div", { className: `relative z-10 w-full max-w-md rounded-2xl border p-6 shadow-xl animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-3" }, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold" }, "Acacia Workspace & Font Settings"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setShowHelpModal(false), className: "p-1 text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 leading-relaxed mb-4" }, "All records you create in ", /* @__PURE__ */ React.createElement("strong", null, "Acacia"), " are stored locally in your browser. Customize your typography below or reset your workspace anytime."), /* @__PURE__ */ React.createElement("div", { className: `p-3.5 rounded-xl border mb-4 space-y-3 ${dark ? "bg-zinc-900/70 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold uppercase tracking-wider text-zinc-400" }, "Font & Appearance (", FONT_OPTIONS.length, " Fonts)"), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: resetFontSettings,
        className: "text-[11px] font-medium text-[#2B875E] hover:underline cursor-pointer"
      },
      "Reset default"
    )), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1" }, FONT_CATEGORIES.map((cat) => {
      const activeCat = fontCategoryFilter === cat;
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: cat,
          type: "button",
          onClick: () => setFontCategoryFilter(cat),
          className: `px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors cursor-pointer ${activeCat ? "bg-[#141514] text-white" : dark ? "bg-zinc-800 text-zinc-400 hover:text-white" : "bg-white border border-[#E5E7E5] text-zinc-600 hover:text-[#141514]"}`
        },
        cat
      );
    })), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block text-[11px] text-zinc-400 mb-1" }, "Body Font"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fontSettings.bodyFontId,
        onChange: (e) => updateFontSetting({ bodyFontId: e.target.value }),
        className: `w-full px-2 py-1.5 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-white border-[#E5E7E5]"}`
      },
      fontOptionGroups(fontCategoryFilter === "All" ? FONT_OPTIONS : FONT_OPTIONS.filter((f) => f.category === fontCategoryFilter))
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block text-[11px] text-zinc-400 mb-1" }, "Heading Font"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fontSettings.headingFontId,
        onChange: (e) => updateFontSetting({ headingFontId: e.target.value }),
        className: `w-full px-2 py-1.5 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-white border-[#E5E7E5]"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "match-body" }, "Match Body"),
      fontOptionGroups(FONT_OPTIONS)
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "block text-[11px] text-zinc-400 mb-1" }, "Scale"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: fontSettings.scaleId,
        onChange: (e) => updateFontSetting({ scaleId: e.target.value }),
        className: `w-full px-2 py-1.5 rounded-lg border text-xs outline-none ${dark ? "bg-zinc-900 border-zinc-700 text-white" : "bg-white border-[#E5E7E5]"}`
      },
      FONT_SCALES.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.id, value: s.id }, s.label, " (", s.badge, ")"))
    )))), /* @__PURE__ */ React.createElement("div", { className: "space-y-2 text-xs mb-4" }, /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-1.5 border-b border-zinc-200/60 dark:border-zinc-800" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Global Command Search"), /* @__PURE__ */ React.createElement("kbd", { className: "px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]" }, "\u2318K / Ctrl+K")), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between py-1.5" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Close Active Drawer / Modal"), /* @__PURE__ */ React.createElement("kbd", { className: "px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]" }, "ESC"))), /* @__PURE__ */ React.createElement("div", { className: "pt-3 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-zinc-400" }, "Clear all saved workspace records"), confirmResetWorkspace ? /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => setConfirmResetWorkspace(false),
        className: "px-2.5 py-1 rounded-full text-[11px] text-zinc-500 cursor-pointer"
      },
      "Cancel"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: handleResetWorkspace,
        className: "px-3 py-1 rounded-full bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
      },
      "Confirm Reset"
    )) : /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => setConfirmResetWorkspace(true),
        className: "px-3 py-1 rounded-full border border-zinc-200 dark:border-zinc-700 text-[11px] font-medium text-zinc-500 hover:text-red-600 hover:border-red-200 cursor-pointer transition-colors"
      },
      "Reset Workspace"
    )))),
    reportPreview && /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-center justify-center p-4" }, /* @__PURE__ */ React.createElement("div", { onClick: () => setReportPreview(null), className: "fixed inset-0 bg-black/30 backdrop-blur-[1px]" }), /* @__PURE__ */ React.createElement("div", { className: `relative z-10 w-full max-w-lg rounded-2xl border p-6 shadow-xl animate-fade-up ${dark ? "bg-[#181919] border-zinc-800 text-zinc-100" : "bg-white border-[#E6E8E5] text-[#141514]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between mb-2" }, /* @__PURE__ */ React.createElement("span", { className: "text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#EAF8F1] text-[#2B875E]" }, reportPreview.category), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setReportPreview(null), className: "p-1 text-zinc-400 cursor-pointer" }, /* @__PURE__ */ React.createElement(Icons.Close, null))), /* @__PURE__ */ React.createElement("h3", { className: "text-lg font-bold" }, reportPreview.title), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-zinc-400 mt-1" }, reportPreview.summary), /* @__PURE__ */ React.createElement("div", { className: `mt-4 p-4 rounded-xl border text-xs space-y-2 ${dark ? "bg-zinc-900 border-zinc-800" : "bg-[#FAFBF9] border-[#ECEEED]"}` }, /* @__PURE__ */ React.createElement("div", { className: "flex justify-between" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Scope"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, reportPreview.rows)), /* @__PURE__ */ React.createElement("div", { className: "flex justify-between" }, /* @__PURE__ */ React.createElement("span", { className: "text-zinc-400" }, "Team Quota Attainment"), /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-[#2B875E]" }, teamSummary.attainmentPct, "% (", teamSummary.attainmentSub, ")"))), /* @__PURE__ */ React.createElement("div", { className: "mt-5 flex justify-end gap-2" }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setReportPreview(null), className: "px-4 py-1.5 rounded-full text-xs text-zinc-400 cursor-pointer" }, "Close"), /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          handleExportCsv(reportPreview);
          setReportPreview(null);
        },
        className: "px-4 py-1.5 rounded-full bg-[#141514] text-white text-xs font-medium cursor-pointer"
      },
      "Download acacia-report.csv"
    )))),
    toastMsg && /* @__PURE__ */ React.createElement("div", { className: "fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full bg-[#141514] text-white text-xs font-medium shadow-lg flex items-center gap-2 animate-fade-up" }, /* @__PURE__ */ React.createElement("span", { className: "w-2 h-2 rounded-full bg-[#8BE0B0]" }), /* @__PURE__ */ React.createElement("span", null, toastMsg))
  );
}
window.acxStartApp = function() {
  if (window.__acxTeamRoot) return;
  window.__acxTeamRoot = ReactDOM.createRoot(document.getElementById("root"));
  window.__acxTeamRoot.render(/* @__PURE__ */ React.createElement(App, null));
};
if (!window.AcxTeamSync) window.acxStartApp();
