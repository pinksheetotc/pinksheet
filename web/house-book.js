import { live, units } from "./market-data.js";
import { apiGet } from "/live/pink.js";

// The Counter dialog: the listing rule, the liquidity pool and the price rules, all read from the backend.
const dialog = document.querySelector("#house-dialog");
const tabs = [...dialog.querySelectorAll("[data-book]")];
function selectPanel(name) {
  for (const tab of tabs) {
    const selected = tab.dataset.book === name;
    tab.setAttribute("aria-pressed", String(selected));
    document.querySelector("#book-" + tab.dataset.book).hidden = !selected;
  }
}
const $ = (selector) => document.querySelector(selector);
function item(label, value) {
  const li = document.createElement("li"), b = document.createElement("b"), span = document.createElement("span");
  b.textContent = label;
  span.textContent = value;
  li.append(b, span);
  return li;
}
// The listing rule the backend enforces (packages/core/src/eligibility.ts).
const RULE = [
  ["Size", "Small: market cap under $2B. Smid: $2B to $5B when listed. Above $10B for 20 sessions, a market takes no new positions."],
  ["Price floor", "At least $1"],
  ["Liquidity", "At least $2M of average daily dollar volume"],
  ["Data", "Market data on file no older than 14 days"],
  ["Open interest", "Capped at 1% of daily dollar volume per market"],
];
const usd = (value) => "$" + units.money(Number(value) / 1e6, 2);
function drawPool() {
  const c = live.counter();
  const set = (id, text) => { $(id).textContent = text; };
  if (!c) {
    for (const id of ["#book-nav", "#book-cash", "#book-free", "#book-share", "#book-state"]) set(id, "—");
    $("#cap-basis").textContent = "The pool could not be read right now.";
    return;
  }
  set("#book-nav", usd(c.navUsdc));
  set("#book-cash", usd(c.cashUsdc));
  set("#book-free", usd(c.freeCashUsdc));
  set("#book-share", "$" + units.formatE18(c.navPerShareE18, 6));
  set("#book-state", c.deleveraging ? "Deleveraging: new positions are stopped" : "Normal");
  $("#cap-basis").textContent = "Pool value is cash minus what is owed to traders (their unrealized profit and payout claims). Free cash is what is not backing open positions.";
}
async function drawEligibility() {
  $("#rule-list").replaceChildren(...RULE.map(([a, b]) => item(a, b)));
  const list = $("#eligibility-list");
  try {
    const rows = await apiGet("/v1/eligibility");
    list.replaceChildren(
      ...rows.map((r) =>
        item(
          r.symbol,
          r.eligible === null ? "Not checked yet" : r.eligible ? "Passes" + (r.warnings.length ? ": " + r.warnings.join("; ") : "") : "Fails: " + (r.reasons.join("; ") || "see listing rule"),
        ),
      ),
    );
  } catch {
    list.replaceChildren(item("Markets", "The per-market check could not be loaded right now."));
  }
}
document.querySelector("#open-house").addEventListener("click", () => {
  drawPool();
  drawEligibility();
  dialog.showModal();
});
for (const tab of tabs) tab.addEventListener("click", () => selectPanel(tab.dataset.book));
