import { CHAIN_NAME, explorerAddress, units, wallet } from "./market-data.js";

// The wallet button and its dialog. With a Privy app id the dialog offers one sign-in (email, passkey, Google or a wallet);
// without one it lists the browser wallets the page can see.
const $ = (selector) => document.querySelector(selector);
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

let dialog;
let body;
let note;

function build() {
  dialog = node("dialog", undefined, "contract-dialog wallet-dialog");
  dialog.setAttribute("aria-labelledby", "wallet-title");
  const head = node("header");
  const title = node("h2", "Wallet");
  title.id = "wallet-title";
  const close = node("button", "×", "icon-control");
  close.type = "button";
  close.setAttribute("aria-label", "Close wallet");
  head.append(title, close);
  body = node("div", undefined, "wallet-body");
  note = node("p", "", "wallet-note");
  note.setAttribute("role", "status");
  note.hidden = true;
  dialog.append(head, body, note);
  document.body.append(dialog);
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
}

function say(text) {
  note.textContent = text || "";
  note.hidden = !text;
}

async function attempt(work) {
  say("");
  try {
    await work();
  } catch (error) {
    say(error?.shortMessage || error?.message || "That did not work. Try again.");
  }
}

function draw() {
  const s = wallet.state;
  const items = [];
  if (!s.ready) {
    items.push(node("p", "Loading wallet options…", "wallet-line"));
  } else if (!s.isConnected) {
    items.push(node("p", "Connect a wallet to deposit USDC and trade. Nothing is sent until you confirm in your wallet.", "wallet-line"));
    if (wallet.usesPrivy) {
      const go = node("button", s.privy ? "Sign in" : "Loading sign-in…", "minor-button");
      go.type = "button";
      go.disabled = !s.privy;
      go.addEventListener("click", () => attempt(async () => { dialog.close(); await wallet.login(); }));
      items.push(go);
    } else if (s.choices.length) {
      for (const choice of s.choices) {
        const b = node("button", choice.name, "minor-button");
        b.type = "button";
        b.addEventListener("click", () => attempt(async () => { await wallet.connectWith(choice); dialog.close(); }));
        items.push(b);
      }
    } else {
      items.push(node("p", "No browser wallet was found. Install MetaMask, Rabby or Coinbase Wallet, then reload this page.", "wallet-line"));
    }
  } else {
    const list = node("dl");
    const add = (label, value) => { const row = node("div"); row.append(node("dt", label), value instanceof Node ? (() => { const dd = node("dd"); dd.append(value); return dd; })() : node("dd", value)); list.append(row); };
    add("Address", Object.assign(node("a", s.address), { href: explorerAddress(s.address), target: "_blank", rel: "noopener noreferrer" }));
    add("Wallet", s.connectorName ?? "Connected");
    add("Network", s.wrongNetwork ? "Wrong network. Switch to " + CHAIN_NAME + "." : CHAIN_NAME);
    items.push(list);
    if (s.wrongNetwork) {
      const sw = node("button", "Switch network", "minor-button");
      sw.type = "button";
      sw.addEventListener("click", () => attempt(() => wallet.switchNetwork()));
      items.push(sw);
    }
    const out = node("button", "Disconnect", "minor-button");
    out.type = "button";
    out.addEventListener("click", () => attempt(async () => { await wallet.logout(); dialog.close(); }));
    items.push(out);
  }
  body.replaceChildren(...items);
}

export function openWalletDialog() {
  if (!dialog) build();
  wallet.start();
  draw();
  if (!dialog.open) dialog.showModal();
}

/** Keeps the nav button in step with the wallet and opens the dialog on click. */
export function setupWallet(button) {
  if (!dialog) build();
  const paint = () => {
    const s = wallet.state;
    button.textContent = !s.isConnected ? (wallet.usesPrivy ? "Sign in" : "Connect wallet") : s.wrongNetwork ? "Wrong network" : units.shortAddress(s.address);
    button.dataset.state = s.isConnected ? (s.wrongNetwork ? "wrong-network" : "connected") : "disconnected";
    button.setAttribute("aria-haspopup", "dialog");
    if (dialog.open) draw();
  };
  button.addEventListener("click", openWalletDialog);
  wallet.subscribe(paint);
  paint();
  wallet.start();
}
