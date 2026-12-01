import { markets, quote, change, compact, live, history as priceHistory } from "./market-data.js";
import { setupWallet } from "./wallet-ui.js";
import { setupLp } from "./lp-ui.js";
const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const storageKey = "pinksheets.watchlist.v1";
function readSaved() {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return new Set(
      Array.isArray(entries) ? entries.filter((id) => live.market(id)) : [],
    );
  } catch {
    return new Set();
  }
}
let saved = readSaved();
const query = new URLSearchParams(location.search);
let view = query.get("view") || "all";
if (!["all", "movers", "saved"].includes(view)) view = "all";
let sortKey = view === "movers" ? "daily" : "name";
let ascending = sortKey === "name";
let active = null;
let range = "1D";
let points = [];
let opener = null;
let lastSig = "";
const search = $("#market-search"),
  tier = $("#tier"),
  price = $("#price"),
  volume = $("#volume");
search.value = (query.get("q") || "").slice(0, 80);
tier.value = query.get("tier") || "";
price.value = query.get("max") || "";
volume.value = query.get("minvol") || "";
for (const input of [price, volume]) {
  if (!input.validity.valid) input.value = "";
  input.addEventListener("input", () => {
    input.setAttribute("aria-invalid", String(!input.validity.valid));
    if (!input.validity.valid) input.reportValidity();
  });
}
const detail = $("#detail-dialog");
function node(tag, text = "", className = "") {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function issuerLogo(m, prominent = false) {
  const img = node("img", "", prominent ? "issuer-logo issuer-logo-detail" : "issuer-logo");
  img.src = m.logo;
  img.alt = "";
  img.width = img.height = prominent ? 44 : 34;
  return img;
}
function detailUrl(id) {
  const url = new URL(location.href);
  url.searchParams.set("symbol", id);
  return url;
}
function syncUrl() {
  const url = new URL(location.href);
  for (const [key, val] of Object.entries({
    view: view === "all" ? "" : view,
    q: search.value.trim(),
    tier: tier.value,
    max: validFilter(price),
    minvol: validFilter(volume),
  })) {
    if (val) url.searchParams.set(key, val);
    else url.searchParams.delete(key);
  }
  history.replaceState(history.state, "", url);
}
function toggleSave(id) {
  // Apply the intent against storage again, so saves from another open tab survive.
  const want = !saved.has(id);
  saved = readSaved();
  if (want) saved.add(id);
  else saved.delete(id);
  try {
    localStorage.setItem(storageKey, JSON.stringify([...saved]));
  } catch {}
  draw();
  if (active) updateSaveButton();
}
function updateSaveButton() {
  $("#detail-save").textContent = saved.has(active.id)
    ? "Remove from watchlist"
    : "Save to watchlist";
}
function row(m) {
  const tr = node("tr");
  const star = node("button", saved.has(m.id) ? "★" : "☆", "star");
  star.type = "button";
  star.dataset.save = m.id;
  star.setAttribute("aria-pressed", String(saved.has(m.id)));
  star.setAttribute(
    "aria-label",
    (saved.has(m.id) ? "Remove " : "Save ") + m.name,
  );
  const first = node("td");
  first.append(star);
  tr.append(first);
  const security = node("td");
  const inner = node("a", "", "security");
  inner.href = "/perp.html?symbol=" + encodeURIComponent(m.id);
  inner.dataset.issuer = m.id;
  inner.setAttribute("aria-label", "Open " + m.name + " perps terminal");
  const coin = issuerLogo(m);
  const meta = node("div");
  meta.append(node("strong", m.name), node("small", m.id));
  inner.append(coin, meta);
  security.append(inner);
  tr.append(security);
  const t = node("td", "", "tier-cell");
  const badge = node("span", m.tier, "tier");
  badge.title = "Market class";
  t.append(badge);
  tr.append(
    t,
    node("td", m.quoteLast > 0 ? quote(m.quoteLast) : "—"),
    node("td", m.hasChange ? change(m.daily) : "—", m.daily >= 0 ? "positive" : "negative"),
    node("td", change(m.five), "five-cell " + (m.five === null ? "" : "negative")),
    node("td", m.volume ? compact(m.volume) : "—", "vol-cell"),
  );
  const action = node("td");
  action.className = "market-actions";
  const trade = node("a", "Perps ↗", "minor-button");
  trade.href = inner.href;
  trade.dataset.perp = m.id;
  trade.setAttribute("aria-label", "Perps terminal for " + m.name);
  const button = node("a", "Research", "research-link");
  button.href = detailUrl(m.id).href;
  button.dataset.detail = m.id;
  button.setAttribute("aria-label", "Details for " + m.name);
  action.append(trade, button);
  tr.append(action);
  return tr;
}
function validFilter(input) {
  if (input.value === "" || !input.validity.valid) return "";
  return input.value;
}
function draw() {
  const maxPrice = validFilter(price);
  const minVolume = validFilter(volume);
  const term = search.value.trim().toLowerCase();
  const list = markets.filter(
    (m) =>
      (view !== "saved" || saved.has(m.id)) &&
      (!term || (m.name + " " + m.id).toLowerCase().includes(term)) &&
      (!tier.value || m.tier === tier.value) &&
      (maxPrice === "" || m.quoteLast <= Number(maxPrice)) &&
      (minVolume === "" || m.volume >= Number(minVolume)),
  );
  list.sort((a, b) => {
    const result =
      sortKey === "name"
        ? a.name.localeCompare(b.name)
        : (a[sortKey] ?? -Infinity) - (b[sortKey] ?? -Infinity);
    return ascending ? result : -result;
  });
  // The page refreshes with every poll. Rows are rebuilt only when something they show changed, so focus is not lost.
  const sig = JSON.stringify([view, term, tier.value, maxPrice, minVolume, sortKey, ascending, [...saved], list.map((m) => [m.id, m.quoteLast, m.daily, m.five, m.volume])]);
  if (sig !== lastSig) {
    lastSig = sig;
    $("#market-rows").replaceChildren(...list.map(row));
  }
  $("#result-count").textContent =
    list.length + " of " + markets.length + " markets";
  $("#empty").hidden = !!list.length;
  $("#empty p").textContent =
    view === "saved" && !saved.size
      ? "Save a market with the star beside its name."
      : markets.length
        ? "Try another search or clear the filters."
        : live.status.error
          ? "The markets could not be loaded. Reload the page to try again."
          : "No markets are available right now.";
  $("#metric-names").textContent = markets.length;
  $("#metric-up").textContent = markets.filter((m) => m.hasChange && m.daily > 0).length;
  $("#metric-down").textContent = markets.filter((m) => m.hasChange && m.daily < 0).length;
  $("#metric-volume").textContent = compact(
    markets.reduce((sum, m) => sum + (m.volume || 0), 0),
  );
  $("#metric-saved").textContent = saved.size;
  $("#markets").dataset.view = view;
  $("#list-heading").textContent = {
    all: "Market sheet",
    movers: "Session movers",
    saved: "Your watchlist",
  }[view];
  all("[data-view]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.view === view)),
  );
  $("#nav-markets").toggleAttribute("aria-current", view !== "saved");
  $("#nav-saved").toggleAttribute("aria-current", view === "saved");
  (view === "saved" ? $("#nav-saved") : $("#nav-markets")).setAttribute(
    "aria-current",
    "page",
  );
  all("[data-sort]").forEach((b) => {
    if (b.dataset.sort === sortKey)
      b.parentElement.setAttribute(
        "aria-sort",
        ascending ? "ascending" : "descending",
      );
    else b.parentElement.removeAttribute("aria-sort");
  });
  drawStatus();
  if (active) drawDetailFigures();
}
// The Counter strip and the data-source dialog, from the same polls.
function drawStatus() {
  const counter = live.counter();
  $("#counter-nav").textContent = counter ? "$" + compact(Number(counter.navUsdc) / 1e6) : "—";
  $("#listing-rule").textContent = "Cap under $2B";
  $("#listing-rule").title = "Listed markets need a market cap under $2B, a price of at least $1 and at least $2M of daily dollar volume.";
  const status = $("#source-status");
  status.replaceChildren(node("i", "", "dot"), document.createTextNode(
    live.status.error
      ? " Disconnected: " + live.status.error
      : " Live · marks updated " + new Date(live.status.updatedAt).toLocaleTimeString() + (live.scannerAt() ? " · session data " + new Date(live.scannerAt()).toLocaleTimeString() : ""),
  ));
  const problem = live.status.chainMismatch || (live.status.error ? "The markets could not be loaded: " + live.status.error : "");
  banner.textContent = problem;
  banner.hidden = !problem;
}
document.querySelector("#loading-note")?.remove();
const banner = node("p", "", "data-banner");
banner.setAttribute("role", "status");
banner.hidden = true;
$("#markets").before(banner);
function setView(next) {
  view = next;
  sortKey = view === "movers" ? "daily" : "name";
  ascending = sortKey === "name";
  syncUrl();
  draw();
}
all("[data-view]").forEach((b) =>
  b.addEventListener("click", () => setView(b.dataset.view)),
);
all("[data-sort]").forEach((b) =>
  b.addEventListener("click", () => {
    const key = b.dataset.sort;
    ascending = sortKey === key ? !ascending : key === "name";
    sortKey = key;
    draw();
  }),
);
[search, tier, price, volume].forEach((input) =>
  input.addEventListener("input", () => {
    syncUrl();
    draw();
  }),
);
function clearFilters() {
  search.value = "";
  price.value = "";
  volume.value = "";
  price.removeAttribute("aria-invalid");
  volume.removeAttribute("aria-invalid");
  tier.value = "";
  $("#symbol-error")?.remove();
  $(".filter-box").open = false;
  syncUrl();
  draw();
}
$("#clear").addEventListener("click", clearFilters);
$("#reset-view").addEventListener("click", () => {
  clearFilters();
  setView("all");
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".filter-box")) $(".filter-box").open = false;
});
$("#market-rows").addEventListener("click", (event) => {
  const b = event.target.closest("button, a[data-detail]");
  if (!b || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (b.dataset.save) {
    toggleSave(b.dataset.save);
    (
      $('#market-rows [data-save="' + b.dataset.save + '"]') || $("#reset-view")
    ).focus();
  }
  if (b.dataset.detail) {
    event.preventDefault();
    openMarket(b.dataset.detail, b);
  }
});
window.addEventListener("storage", (e) => {
  if (e.key === storageKey || e.key === null) {
    saved = readSaved();
    draw();
    if (active) updateSaveButton();
  }
});
// The price service's own readiness (GET /v1/status): whether each market has a confirmed mark, and how fresh the feeds are.
async function drawService() {
  const list = $("#service-list");
  const row = (label, value) => {
    const li = node("li"), b = node("b", label), span = node("span", value);
    li.append(b, span);
    return li;
  };
  try {
    const { markets: rows, feeds } = await live.priceService();
    const age = (ms) => (Number.isFinite(ms) ? Math.round(ms / 1000) + " s old" : "unknown");
    list.replaceChildren(
      row("Price service", (feeds?.ok ? "Running" : "Not answering") + " · stock quotes " + age(feeds?.robinhoodAgeMs) + " · Chainlink feeds " + age(feeds?.chainlinkAgeMs)),
      ...rows.map((m) => row(m.symbol, (m.status ? m.status : "no price yet") + (m.reason ? " · " + m.reason : "") + (m.eligible === false ? " · listing rule: " + (m.eligibilityReasons || []).join("; ") : ""))),
    );
  } catch {
    list.replaceChildren(row("Price service", "Its status could not be loaded right now."));
  }
}
$("#data-status").addEventListener("click", () => {
  $("#source-dialog").showModal();
  void drawService();
});
all(".close-dialog").forEach((b) =>
  b.addEventListener("click", () => b.closest("dialog").close()),
);
all("dialog").forEach((d) =>
  d.addEventListener("click", (e) => {
    const rect = d.getBoundingClientRect();
    if (
      e.target === d &&
      (e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom)
    )
      d.close();
  }),
);
const usd = (n) => (Number.isFinite(n) && n > 0 ? "$" + compact(n) : "—");
function drawDetailFigures() {
  const m = active;
  $("#detail-price").textContent = m.quoteLast > 0 ? quote(m.quoteLast) : "—";
  const amount = $("#detail-change");
  amount.textContent = m.hasChange ? change(m.daily) + " session" : "";
  amount.className = m.daily >= 0 ? "positive" : "negative";
  $("#detail-five").textContent = change(m.five);
  $("#detail-volume").textContent = m.volume ? m.volume.toLocaleString("en-US") : "—";
  $("#detail-cap").textContent = usd(m.scan?.marketCap);
  const lo = m.scan?.low52, hi = m.scan?.high52;
  $("#detail-range").textContent = lo && hi ? quote(lo) + " – " + quote(hi) : "—";
}
function openMarket(id, trigger, push = true) {
  const m = live.market(id);
  if (!m) return;
  $("#symbol-error")?.remove();
  if (push && new URL(location.href).searchParams.get("symbol") !== id) {
    history.pushState({ ...history.state, pinkMarketDetail: true }, "", detailUrl(id));
  }
  active = m;
  opener = trigger;
  range = "1D";
  $("#detail-name").replaceChildren(issuerLogo(m, true), node("span", m.name));
  const tierSource = node("a", m.tier, "tier-source");
  tierSource.href = m.source;
  tierSource.target = "_blank";
  tierSource.rel = "noopener noreferrer";
  tierSource.title = "The market's Stock Token on the explorer";
  $("#detail-meta").replaceChildren(m.id + " · ", tierSource, m.sourceDate ? " · Mark updated " + m.sourceDate : "");
  let sampleAsOf = $("#sample-as-of");
  if (!sampleAsOf) {
    sampleAsOf = node("p", "", "sample-as-of");
    sampleAsOf.id = "sample-as-of";
    $("#detail-meta").after(sampleAsOf);
  }
  sampleAsOf.textContent = m.scan?.marketDate ? "Session data · " + m.scan.marketDate : "Live mark";
  drawDetailFigures();
  updateSaveButton();
  drawChart();
  if (!detail.open) detail.showModal();
}
function restoreSymbol() {
  const url = new URL(location.href);
  const symbol = url.searchParams.get("symbol")?.toUpperCase();
  $("#symbol-error")?.remove();
  if (live.market(symbol)) {
    openMarket(symbol, null, false);
    return;
  }
  if (detail.open) detail.close();
  if (symbol) {
    const error = node("p", "This symbol is not a listed market.");
    error.id = "symbol-error";
    error.setAttribute("role", "status");
    $(".table-frame").before(error);
    url.searchParams.delete("symbol");
    history.replaceState(history.state, "", url);
  }
}
window.addEventListener("popstate", restoreSymbol);
detail.addEventListener("close", () => {
  const url = new URL(location.href);
  if (url.searchParams.has("symbol")) {
    if (history.state?.pinkMarketDetail) history.back();
    else {
      url.searchParams.delete("symbol");
      history.replaceState(history.state, "", url);
    }
  }
  active = null;
  if (opener?.isConnected) opener.focus();
  else if (opener?.dataset.detail)
    (
      $('#market-rows [data-detail="' + opener.dataset.detail + '"]') ||
      $("#reset-view")
    ).focus();
});
$("#detail-save").addEventListener("click", () => {
  if (active) toggleSave(active.id);
});
all("[data-range]").forEach((b) =>
  b.addEventListener("click", () => {
    range = b.dataset.range;
    drawChart();
  }),
);
const ns = "http://www.w3.org/2000/svg";
function shape(tag, attributes) {
  const el = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes))
    el.setAttribute(key, String(value));
  return el;
}
let chartX = [],
  chartY = [],
  cursorIndex = 0;
function showPoint(i) {
  cursorIndex = i;
  $("#chart-value").textContent =
    points[i].label +
    "  ·  " +
    quote(points[i].price) +
    "  ·  " +
    compact(points[i].volume) +
    " shares";
  $("#chart-marker").setAttribute(
    "transform",
    "translate(" + chartX[i] + " " + chartY[i] + ")",
  );
  $("#chart-guide").setAttribute("x1", chartX[i]);
  $("#chart-guide").setAttribute("x2", chartX[i]);
}
// The line and volume are the underlying stock's real history, from the site's own server (the exchange keeps no price history).
const ET = { timeZone: "America/New_York" };
const stamp = (t) => range === "1D" || range === "5D"
  ? new Date(t).toLocaleString("en-US", { ...ET, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " ET"
  : new Date(t).toLocaleDateString("en-US", { ...ET, month: "short", day: "numeric", year: "numeric" });
let drawn = 0;
async function drawChart() {
  const ticket = ++drawn, who = active.id, wanted = range;
  const svg = $("#chart");
  all("[data-range]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.range === range)),
  );
  const say = (text) => {
    svg.replaceChildren();
    const note = shape("text", { x: 300, y: 100, "text-anchor": "middle", fill: "#a990a2", "font-size": 13 });
    note.textContent = text;
    svg.append(note);
    points = [];
    $("#chart-value").textContent = "";
    $("#chart-start").textContent = "";
    $("#chart-end").textContent = "";
  };
  say("Loading price history…");
  let candles = null;
  try {
    candles = await priceHistory(who, wanted);
  } catch {
    /* shown below */
  }
  if (ticket !== drawn || !active || active.id !== who) return;
  if (!candles) return say("Price history is unavailable right now.");
  points = candles.map((c) => ({ label: stamp(c.t), price: c.close, volume: c.volume }));
  if (points.length < 2) return say("No trades in this range.");
  svg.replaceChildren();
  const values = points.map((p) => p.price);
  const lo = Math.min(...values),
    hi = Math.max(...values);
  chartX = points.map((_, i) => 7 + (586 * i) / (points.length - 1));
  chartY = values.map((v) => 18 + (115 * (hi - v)) / (hi - lo || 1));
  [22, 62, 102, 142].forEach((y) =>
    svg.append(shape("line", { x1: 0, x2: 600, y1: y, y2: y, stroke: "#373137", "stroke-dasharray": "3 5" })),
  );
  const peak = Math.max(1, ...points.map((p) => p.volume)),
    barWidth = Math.min(7, 560 / points.length);
  points.forEach((p, i) => {
    const h = (32 * p.volume) / peak;
    svg.append(shape("rect", { x: chartX[i] - barWidth / 2, y: 194 - h, width: barWidth, height: h, fill: "#677d77" }));
  });
  svg.append(
    shape("polyline", {
      points: chartX.map((x, i) => x + "," + chartY[i]).join(" "),
      fill: "none",
      stroke: "#ff9dd3",
      "stroke-linejoin": "round",
      "stroke-width": 2.5,
    }),
  );
  svg.append(
    shape("line", { id: "chart-guide", y1: 8, y2: 193, stroke: "#a990a2", "stroke-dasharray": "2 4" }),
    shape("circle", { id: "chart-marker", r: 4, fill: "#97fce4" }),
  );
  $("#chart-start").textContent = points[0].label;
  $("#chart-end").textContent = points.at(-1).label;
  svg.setAttribute("tabindex", "0");
  svg.setAttribute("aria-label", range + " price and share volume chart. Use left and right arrows to inspect points.");
  for (const [value, y] of [[hi, 20], [lo, 134]]) {
    const label = shape("text", { x: 594, y, "text-anchor": "end", fill: "#d9d0d7", stroke: "#171518", "stroke-width": 3, "paint-order": "stroke", "font-size": 12 });
    label.textContent = quote(value);
    svg.append(label);
  }
  showPoint(points.length - 1);
}
$("#chart").addEventListener("pointermove", (event) => {
  if (points.length < 2) return;
  const rect = event.currentTarget.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 600;
  showPoint(
    Math.max(
      0,
      Math.min(
        points.length - 1,
        Math.round(((x - 7) / 586) * (points.length - 1)),
      ),
    ),
  );
});
$("#chart").addEventListener("keydown", (e) => {
  if (points.length < 2) return;
  if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? points.length - 1
          : cursorIndex + (e.key === "ArrowRight" ? 1 : -1);
    showPoint(Math.max(0, Math.min(next, points.length - 1)));
  }
});
setupWallet($("#wallet-button"));
setupLp($("#house-dialog"));
draw();
syncUrl();
restoreSymbol();
live.subscribe(() => {
  draw();
});
