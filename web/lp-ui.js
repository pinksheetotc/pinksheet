import { actions, explorerTx, friendlyError, live, lp, units, wallet } from "./market-data.js";
import { openWalletDialog } from "./wallet-ui.js";

// "Provide liquidity" in the Counter dialog (Pool tab): deposit USDC into the Counter, ask for it back, and watch what is pending.
// A deposit is an approval and a deposit request; it becomes shares when the pool settles (the keeper does this; anyone may, so there is a
// button for it). A withdrawal request is paid from free cash and is never cancelled. See contracts/src/CounterVault.sol.
const $ = (selector) => document.querySelector(selector);
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
const usdc = (raw, dp = 2) => units.formatUsdc(raw, dp) + " USDC";
const ago = (sec) => {
  const s = Math.max(0, Math.round(Date.now() / 1000 - sec));
  return s < 90 ? s + " s ago" : s < 5400 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago";
};

export function setupLp(dialog) {
  const panel = $("#lp-panel");
  if (!panel) return;
  const amount = $("#lp-amount"), status = $("#lp-status"), form = $("#lp-form"), review = $("#lp-review");
  let mode = "deposit", step = "form", busy = false, timer = 0, frozen = null;

  const say = (text, kind = "") => {
    status.textContent = text || "";
    status.hidden = !text;
    status.dataset.kind = kind;
  };
  const parsed = () => lp.parseAmount(amount.value);

  function problem(state) {
    const value = parsed();
    return mode === "deposit"
      ? (!state.loaded ? "Wallet balance is still loading. Try again shortly." : lp.depositProblem({ amount: value, walletUsdc: state.walletUsdc, paused: state.paused }))
      : lp.withdrawProblem({ amount: value, shares: state.shares, npsE18: state.npsE18 });
  }

  function pendingRows(state) {
    return state.pending.map((r) => {
      const li = node("li"), b = node("b", r.kind === "deposit" ? "Deposit" : "Withdrawal"), span = node("span");
      span.textContent = r.kind === "deposit"
        ? usdc(r.amount) + " · requested " + ago(r.requestedAt) + " · waiting for the pool to settle"
        : lp.sharesText(r.amount) + " shares" + (r.filled > 0n ? " (" + lp.sharesText(r.filled) + " paid)" : "") + " · requested " + ago(r.requestedAt) + " · paid as cash frees up";
      li.append(b, span);
      return li;
    });
  }

  function draw() {
    const state = live.lp();
    const open = state.connected;
    $("#lp-connect").hidden = open;
    $("#lp-account").hidden = !open;
    if (!open) return;
    $("#lp-shares").textContent = state.loaded ? lp.sharesText(state.shares) : "—";
    $("#lp-value").textContent = state.loaded ? usdc(state.sharesValue) : "—";
    $("#lp-wallet").textContent = state.loaded ? usdc(state.walletUsdc) : "—";
    const rows = pendingRows(state);
    $("#lp-pending").replaceChildren(...rows);
    $("#lp-pending").hidden = rows.length === 0;
    $("#lp-settle").hidden = rows.length === 0;
    document.querySelectorAll("[data-lp-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lpMode === mode)));
    amount.disabled = busy || step !== "form";
    $("#lp-review-button").textContent = mode === "deposit" ? "Review deposit" : "Review withdrawal";
    $("#lp-review-button").disabled = busy || Boolean(problem(state)) || wallet.state.wrongNetwork;
    $("#lp-max").hidden = false;
    form.hidden = step !== "form";
    review.hidden = step !== "review";
    $("#lp-intro-state").textContent = state.deleveraging
      ? "The Counter is deleveraging: a withdrawal has waited over 72 hours, so new positions are stopped until the queue clears."
      : state.paused
        ? "New deposits are paused. Withdrawals still work."
        : "";
    if (!busy && step === "form") {
      const text = amount.value === "" ? "" : problem(state);
      $("#lp-hint").textContent = text || "";
      $("#lp-hint").hidden = !text;
    }
  }

  function showReview(state) {
    const value = parsed();
    const rows = [];
    if (mode === "deposit") {
      const approved = state.allowance >= value;
      rows.push(["Deposit", usdc(value, 2)], ["Approval", approved ? "Already approved" : "One extra wallet confirmation to approve USDC"],
        ["Shares at today's price", "≈ " + lp.sharesText(lp.sharesFor(value, state.npsE18)) + " shares"]);
      $("#lp-review-note").textContent = "The deposit becomes shares when the pool settles after the next price update, at the worse of the price when you asked and the price at settlement. You pay gas in HYPE.";
    } else {
      const shares = lp.withdrawShares({ amount: value, shares: state.shares, npsE18: state.npsE18 });
      rows.push(["Withdraw", "≈ " + usdc(lp.assetsFor(shares, state.npsE18))], ["Shares", lp.sharesText(shares) + (shares === state.shares ? " (everything)" : "")],
        ["Free cash in the pool now", usdc(state.freeCash)]);
      $("#lp-review-note").textContent = "A withdrawal is a request: it is paid from the pool's free cash, in proportion to others when cash is short, and cannot be cancelled. The Counter backs traders' positions, so cash can be tied up for a while. You pay gas in HYPE.";
    }
    const dl = $("#lp-review-lines");
    dl.replaceChildren(...rows.map(([k, v]) => {
      const row = node("div"), dt = node("dt", k), dd = node("dd", v);
      row.append(dt, dd);
      return row;
    }));
    frozen = { mode, value, state };
    step = "review";
    say("");
    draw();
  }

  async function confirm() {
    if (!frozen || busy) return;
    if (!wallet.state.isConnected) return openWalletDialog();
    busy = true;
    $("#lp-confirm").disabled = true;
    $("#lp-back").disabled = true;
    const { mode: what, value, state } = frozen;
    const result = what === "deposit"
      ? await actions.lpDeposit(value)
      : await actions.lpWithdraw(lp.withdrawShares({ amount: value, shares: state.shares, npsE18: state.npsE18 }));
    busy = false;
    $("#lp-confirm").disabled = false;
    $("#lp-back").disabled = false;
    if (result.ok) {
      amount.value = "";
      step = "form";
      frozen = null;
      say(what === "deposit" ? "Deposit requested. It becomes shares when the pool settles." : "Withdrawal requested. It is paid as the pool's cash allows.", "ok");
      if (result.hash) {
        const link = node("a", " View transaction ↗");
        link.href = explorerTx(result.hash);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        status.append(link);
      }
    } else {
      say(result.message, "error");
    }
    draw();
  }

  async function settle() {
    if (busy) return;
    if (!wallet.state.isConnected) return openWalletDialog();
    busy = true;
    $("#lp-settle").disabled = true;
    say("");
    const result = await actions.lpSettle();
    busy = false;
    $("#lp-settle").disabled = false;
    say(result.ok ? "Settlement sent. Requests that may settle now are processed; the rest wait for the next price update." : result.message, result.ok ? "ok" : "error");
    draw();
  }

  document.querySelectorAll("[data-lp-mode]").forEach((b) => b.addEventListener("click", () => {
    if (busy) return;
    mode = b.dataset.lpMode;
    step = "form";
    amount.value = "";
    say("");
    draw();
  }));
  amount.addEventListener("input", () => { say(""); draw(); });
  $("#lp-max").addEventListener("click", () => {
    const state = live.lp();
    amount.value = units.formatUsdc(mode === "deposit" ? state.walletUsdc : lp.assetsFor(state.shares, state.npsE18), 6).replace(/\.?0+$/, "") || "0";
    say("");
    draw();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const state = live.lp();
    if (busy || problem(state)) return draw();
    showReview(state);
  });
  $("#lp-back").addEventListener("click", () => { if (!busy) { step = "form"; frozen = null; draw(); } });
  $("#lp-confirm").addEventListener("click", confirm);
  $("#lp-settle").addEventListener("click", settle);
  $("#lp-connect-button").addEventListener("click", openWalletDialog);

  // While the dialog is open the pending list is re-read every 15 seconds (it comes from the vault contract, not the API).
  const refresh = () => { void live.refreshLp(); };
  $("#open-house").addEventListener("click", () => { step = "form"; frozen = null; say(""); draw(); refresh(); clearInterval(timer); timer = setInterval(refresh, 15_000); });
  dialog.addEventListener("close", () => clearInterval(timer));
  // The strip's "Provide liquidity" button opens the dialog straight on the Pool tab.
  $("#open-lp").addEventListener("click", () => { $("#open-house").click(); document.querySelector('[data-book="limits"]').click(); });
  live.subscribe(draw);
  wallet.subscribe(() => { if (busy) { const text = wallet.STEP_TEXT[wallet.state.step]; if (text) say(text); } draw(); });
  draw();
}
