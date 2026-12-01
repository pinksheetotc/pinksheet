# Frontend migration audit

Replaces the React/Vite site in `web/` with the PinkSheetsOTC frontend from `new_web_new_frontend/`, wired to the existing Plankton backend. The backend is not changed. The new design is not changed except where the backend forces it.

This file has two halves: the **baseline** written before any code (sections 1 to 5) and the **closing comparison** written after the work (section 6).

## Update: the Elysium backend

Sections 1 to 6 were written against the earlier backend on chain 4663 with USDG. While this work was being prepared, the repository moved to an Elysium backend (`backend/`, chain id 99901, settlement in USDC, gas in HYPE, Robinhood Chain kept only as a read-only price and token source) and the old `web/` was removed. The frontend was rebased onto that layout and changed to match. Everything below that mentions USDG, permits or chain 4663 is superseded by this table.

| Topic | Before | Now (this frontend) |
| --- | --- | --- |
| Chain | 4663 | 99901 (`VITE_CHAIN_ID`), name Elysium, RPC `https://rpc.elysium.kinetiq.xyz`, explorer `https://elysium.kinetiq.xyz/explorer`, gas token HYPE |
| Collateral | USDG, EIP-2612 permit | USDC, ERC-20 approval. Elysium USDC has no `nonces`, so there is no permit anywhere in the site |
| Deposit | `depositWithPermit` (one signature) | `approve` then `deposit` (the approval is skipped while the allowance lasts) |
| Wallet-sent trade | `permitAndExecute` | `approve`, `deposit` the shortfall plus a small buffer, re-quote, then `execute` |
| Counter deposit | `requestDepositWithPermit` | `approve` the vault, then `requestDeposit` |
| Wire fields | `marginUsdg`, `feeUsdg`, `usdgBalance`, `usdgNonce` | `marginUsdc`, `feeUsdc`, `usdcBalance`, `usdcAllowanceExchange`, `usdcAllowanceVault`; quotes carry `approvalRequired` and `permit: null` |
| Signed-message domains | `PlanktonExchange`, chain 4663 | `PinksheetsExchange` and `Pinksheets OTC Bell Options`, chain 99901 |
| Gasless market orders, limit orders, take-profit and stop-loss, `closeAtMark` | unchanged | unchanged |
| Contract list for markets | `GET /v1/config` for chart allowlist | `GET /v1/markets` (works before a deployment exists) |

`backend/packages/chain/test/web-abi.test.ts` is the tie between the site and the backend: it fails if a contract function, a signed-message shape, the exchange domain, the chain id or a revert name drifts from the site's copies. It passes.

### Verification on the Elysium backend

* `bun test` in `web/`: all pass, including approval-based versions of every trade flow (approve then deposit then execute, allowance already enough, collateral short while the API says no approval is needed, rejected approval, deposit, add margin, Counter deposit).
* `backend/packages/chain/test/web-abi.test.ts` (site against backend): ABI selectors, signing domains, chain id and revert names agree. It passes.
* **A funded trade was run in the real UI on a local test chain** (`backend/scripts/fork-up.ps1`: contracts deployed, markets registered, signers, mark service and API running, no database). A test wallet (an anvil account with 200,000 test USDC) was connected through the site's wallet dialog and sent real transactions:
  * Market long, margin 300 USDC at 2x with 116 USDC already deposited: the site sent `approve` on USDC, `deposit` on the exchange, then `execute`, with nothing signed, and showed a "Long filled" receipt. The position appeared with entry, mark, P&L and liquidation price, and the account strip updated.
  * Close 50%: the keeper-based close is unavailable without a database, so the site said so in plain words and offered the exit at the on-chain mark. That `closeAtMark` transaction succeeded and the receipt showed "Position partially closed".
  * Deposit 50 USDC (`approve` then `deposit`) and withdraw 20 USDC (`withdraw`) both succeeded.
* Backend change required for any of this (see the next item): `backend/packages/chain/src/chain.ts` now sets `contracts: { multicall3: ... }` on both chain definitions. The Elysium port had dropped it, so viem refused every multicall and `/v1/markets` returned `trading: null`, `/v1/accounts/:addr/state` and `POST /v1/quote/trade` answered 500, and the backend's own end-to-end script failed. The canonical Multicall3 (`0xcA11bde05977b3631167028862bE2a173976CA11`) has bytecode on both Elysium and Robinhood Chain. With it, the backend's end-to-end script passes (LP deposit, quote, open, signed close, closeAtMark).
* Two backend tests fail on a clean checkout of the ported repo (identical with and without the multicall3 change), unrelated to this work: `chain.test.ts` "market ids are salted and match the id the contracts computed on the fork" (the expected id still uses the old salt), and "the live address book validates Bell addresses and signer set" (it needs `deployments/99901.json`, which does not exist until the contracts are deployed on Elysium).
* **Not run:** anything that needs the database and a keeper: gasless market orders, limit orders, take-profit and stop-loss, order cancel, open orders and fill history in the account tables. These are covered by the recording-wallet tests only. Privy sign-in (no app id in the repository) and the live Elysium deployment (`deployments/99901.json` does not exist yet) were also not exercised.

## 1. What the backend gives a frontend (unchanged)

All routes are on the API (`apps/api/src/index.ts`). The browser reaches them through the site's own `/api` proxy (`web/server.mjs`, `web/api/proxy.js`, `web/proxy-core.mjs`), so there is no CORS and the API origin is never in the page.

| Area | Route | Used for |
| --- | --- | --- |
| Boot | `GET /v1/config` | chain id, contract addresses, chain time, quote TTL, market ids |
| Markets | `GET /v1/markets` | per market: class, stock token, marketId, live mark (mark service), on-chain limits (`trading`: max leverage, fee bps, spreads, borrow rates, maintenance bps, OI, room, state, opensAllowed) |
| Markets | `GET /v1/markets/:symbol/sources`, `GET /v1/eligibility`, `GET /v1/feed[/:symbol]`, `GET /v1/status` | price sources, listing rule, public feed |
| Research | `GET /v1/scanner`, `/v1/halts`, `/v1/filings[/:symbol]`, `/v1/catalysts` | session change, volume, 52-week range, float, tags, halts, SEC filings, earnings |
| Ticket | `GET /v1/quote/preview` | execution price, fee, notional, liquidation, shortfall, max leverage, or a refusal (`ok:false`, HTTP 200) |
| Trading | `POST /v1/quote/trade`, `POST /v1/quote/close` | server-signed quote (+ USDG permit when collateral is short); close carries the `closeAtMark` call when the quote service is down |
| Trading | `GET /v1/tx/close-at-mark`, `GET /v1/tx/claim` | calldata for the permissionless exit and for payout claims |
| Orders | `POST /v1/orders`, `GET /v1/orders/:trader/:nonce`, `DELETE /v1/orders/:nonce` | trader-signed (EIP-712) limit, stop, take-profit, stop-loss, market (gasless) and TWAP orders; status poll; signed-message cancel |
| Account | `GET /v1/accounts/:addr/state` | chain truth: deposited collateral, wallet USDG, permit nonce, allowances, Counter shares, open positions with mark, P&L, equity, liquidation |
| Account | `GET /v1/accounts/:addr`, `/trades`, `/claims` | indexed open orders and recent trades (DB), full trade export, deferred payout claims |
| Counter | `GET /v1/counter`, `/counter/history`, `/ledger`, `/leaderboard` | LP pool figures, NAV history, solvency, weekly ranking |
| Alerts | `/v1/telegram/*`, `/v1/liquidation-alerts/*` | wallet-signed Telegram and push alert subscriptions |
| Options | `GET /v1/bell/status` | Bell options readiness |

Writes that do not go through the API are contract calls from the wallet: `Exchange.execute` / `permitAndExecute` / `closeAtMark` / `depositWithPermit` / `withdraw` / `addMargin` / `cancelOrder` / `setReferrer`, `CounterVault.requestDepositWithPermit` / `requestWithdraw`, `PayoutDesk.claim`.

Facts that shape the frontend:

* One isolated position per wallet per market (signed size). Take-profit and stop-loss are separate reduce-only orders (kinds 2 and 3), not fields on the position.
* A market order is either **gasless** (signed order, a keeper fills it, needs deposited collateral covering margin + fee) or a **self-sent** `execute` with a permit.
* A limit or stop order needs deposited collateral (the API reserves it across open orders).
* The backend stores **no price history**. The old site used TradingView's free embed for the chart.
* Collateral is USDG on Robinhood Chain (id 4663). Prices are E18 strings, USDG is 6 decimals.
* The public API host in `web/.env` (`plankton-gkmt.onrender.com`) answers "Service Suspended" on 2026-12-01, so verification runs against the API run locally from this repo.

## 2. How the current `web/` is wired

React 19 + Vite + wagmi 3 + Privy (`@privy-io/react-auth`, `@privy-io/wagmi`) + TanStack Query.

* `src/live/api.js` one `request()` over `fetch('/api' + path)`; `ApiError` carries status and body.
* `src/live/queries.js` polling hooks: config (30 s), markets (6 s), counter (8 s), ledger (15 s), account state (5 s), account history (8 s), claims (20 s), preview (6 s, debounced 350 ms).
* `src/live/model.js` pure view builders: `marketView`, `positionView`, `orderView`, `tradeView`, `accountView`, `previewView`, `protectionFor`.
* `src/live/orders.js` EIP-712 order and permit typed data, order builders (entry, protection, market, market close, ladder), nonce, slippage constants.
* `src/live/trade.js` framework-free flows driven by a `ctx` (wallet signing and sending are injected): `sendQuoted`, `openTrade`, `closeTrade`, `closeAtMarkTx`, `depositCollateral`, `withdrawCollateral`, `addMarginTx`, `placeOrder`, `gaslessOrder`, `placeLadder`, `cancelOrderRequest`, `cancelOrderOnChain`, `bindReferrer`, `counterDeposit`, `counterWithdraw`, `claimPayout`.
* `src/live/useTrader.js` wagmi hooks that build the `ctx` (chain switch, 25 % gas margin, receipt wait, stale-session guard) and invalidate queries after each action.
* `src/live/wagmi.js`, `PrivyProviders.jsx`, `Providers.jsx` Robinhood Chain definition, EIP-6963 injected wallets, Privy sign-in (email, passkey, Google, wallet) loaded only when `VITE_PRIVY_APP_ID` is set.
* Pages: `/` landing, `/trade` terminal (`Dashboard.jsx` + `terminal/*`), `/docs`, `/feed`.
* Terminal features: market board, ticket (market, limit, stop, TWAP, ladder, take-profit/stop-loss, presets), positions, open orders, trade history and CSV export, deposit/withdraw, Counter LP, payout claims, Bell options, referrals, risk panel, tape (scanner, halts, filings, catalysts), market alerts, Telegram and push liquidation alerts, leaderboard, P&L card, zh-CN, PWA.

Tests that already guard the wiring: `web/tests/*.test.mjs` (borrow, earnings-mode, gasless, i18n, ladder, live, market-alerts, market-intel, model, pnl-card, presets, server, tape, trade-export, twap, vercel-proxy) and `packages/chain/test/web-abi.test.ts` (typed data identical to the backend's).

## 3. The new frontend as delivered

Static site, no build, no runtime dependencies. `index.html` is a 2 MB Framer export (landing). The app is vanilla ES modules.

| File | Role | Data source today |
| --- | --- | --- |
| `market-data.js` | 8 research issuers (AZMTF, DFMTF, DRTTF, FPOCF, GRLVF, MMNGF, PYRGF, XTRAF), `last`, `daily`, `five`, `volume`, 1D to 1Y history | **synthetic** (seeded sine waves) |
| `market-replay.js` | mark per replay step, synthetic bars, simulated funding | **synthetic** |
| `paper-engine.js` | local account in `localStorage` (10,000 simulated USDC): preview, open, cancel, protection, close, advance mark, funding, liquidation, trigger fills | **local simulation** |
| `paper-ticket.js` | ticket form, review sheet (open, close, protect, unprotect, cancel), receipts, positions / orders / history tables | calls `paper-engine.js` |
| `perp.js`, `perp-chart.js`, `perp-context.js` | terminal page, SVG candle chart with entry/TP/SL levels, instrument metrics, contract dialog, tape | synthetic series + engine |
| `dashboard.js`, `house-book.js` | Market Watch table, filters, watchlist (`localStorage`), research dialog with chart, "house book" calculator | synthetic + illustrative |
| `theme.js`, `site.js`, `home-*.js`, `landing-*.js` | theme, landing behaviour | none |

No network calls, no wallet, no account address. CSP in `index.html` allows only `'self'` for connections.

## 4. Gap table (new frontend against backend)

| New frontend concept | Backend reality | Decision |
| --- | --- | --- |
| 8 fixture OTC issuers with logos and tier badges (OTCQX/OTCQB) | Real markets from `/v1/markets` (WYFI, NNE, RCAT, …), class micro/small/smid/index, no logos | Use backend markets only. Logo slot shows a generated monogram. Tier badge shows the market class. Tier filter lists classes. |
| Synthetic last, 1D %, 5D %, volume | Mark (`/v1/markets`), session change, volume, gap, 52w, float (`/v1/scanner`) | 1D % and volume from scanner. "5D" column becomes distance from 52-week high (real). "Movers" view ranks by session change. |
| USDC, "Elysium", paper | USDG on Robinhood Chain 4663 | Brand and "Elysium" stay as instructed. Currency labels that would be false against the live backend change to USDG. "Paper" wording is removed. |
| Local account, 10,000 simulated funds | Wallet collateral + wallet USDG | Wallet connect (Privy if configured, else injected wallets). Account strip from `/v1/accounts/:addr/state`. |
| Many positions per market, TP/SL stored on the position | One position per market; TP/SL are reduce-only orders | Position row reads TP/SL from open protective orders. Editing exits places or cancels those orders. |
| Market and limit orders, instant fill | Market (gasless or self-sent), limit and stop (keeper executes) | Market fills via gasless order or `execute`. Limit places a signed order after depositing missing collateral. |
| Close 25/50/75/100 % | `POST /v1/quote/close` with `sizeBps`, `closeAtMark` fallback | Same selector, real close. |
| "Next replay tick", funding every 12 ticks, replay clock | No replay. Borrow accrues continuously (bps per hour per side). | Replay button and clock removed. "Funding" metric becomes the real borrow rate. |
| Liquidation estimate | `liquidationE18` in preview and account state | Real figure. |
| 1D to 1Y candles | **No history endpoint.** Old site embedded TradingView. | Candles and volume from Robinhood's public quotes through the site's own server (`/charts/:symbol`), with the mark and the trader's levels over them. Fallback: marks recorded in the browser. |
| Intraday tape of sample bars | No trade tape | Tape lists every mark change the page receives. |
| "House book" V2 calculator | Counter pool exists (`/v1/counter`), listing rule (`/v1/eligibility`) | Dialog shows live Counter and eligibility data. Illustrative calculator removed. |
| Receipts, review sheets, error and stale-quote handling | Quote TTL, `Expired` retry, friendly contract errors | Sheets kept. Messages come from the existing `errors.js` / `contract-errors.js`. |
| Order history tab | No past-orders endpoint | Section hidden. |
| Trade history | `recentTrades` (last 50 fills, indexed) | Fills table (market, side, time, price, fee, realized P&L, path). |

## 5. Features of the old terminal with no place in the new design

Recorded in `DEFERRED.md`, to be built later in the new design language. Not part of this migration: Counter LP deposit/withdraw UI, Bell options, referrals, TWAP and ladder orders, presets, payout claims UI, Telegram and push alerts, leaderboard, P&L card, trade CSV export, tape intelligence (halts, filings, catalysts panels), zh-CN, PWA install, docs and feed pages, Terms/risk panel.

Included now because money cannot move without them: wallet connect/disconnect/network switch, deposit and withdraw USDG, trade, close, `closeAtMark` fallback, limit order place and cancel, take-profit and stop-loss.

## 6. Closing comparison

### Result against the baseline

| Requirement | Result | Evidence |
| --- | --- | --- |
| Backend untouched | Met | No change under `apps/`, `packages/*/src`, `contracts/`, `config/`, `deployments/`. Only two path references moved: `scripts/gen-abis.ts` (writes `web/src/contract-errors.js`) and `packages/chain/test/web-abi.test.ts` (reads `web/src`). |
| No mock data | Met | `market-data.js` no longer holds fixtures: it loads `/v1/markets` before any page runs. `paper-engine.js`, `paper-ticket.js` and `market-replay.js` are deleted from the site. Chart candles and volume are the underlying stock's real history from Robinhood's public quotes, served by the site's own `/charts/:symbol` route. The tape lists every mark change the page receives. Test fixtures exist only under `web/tests/`. |
| Design unchanged | Met, with listed exceptions | 418 of the 429 delivered design files are byte-identical, including all 9 original stylesheets. Changed: `dashboard.html`, `perp.html`, `dashboard.js`, `perp.js`, `perp-chart.js`, `perp-context.js`, `house-book.js`, `market-data.js`. Removed: the 3 simulation files. Added: `live.css` (wallet button and dialog, funds buttons, amount field, loading note). |
| Backend wired | Met for reads and signing, see "Not verified" for funded trades | Section "Screen to endpoint" below. |
| Old site kept, then archived | Done | The previous site is `archive/web-legacy/`. It is outside the workspaces, the build, CI and the Render blueprints. |

### Design exceptions (backend-forced only)

* Wallet button in the terminal nav (replaces the "Paper account" chip) and a wallet dialog.
* Deposit and Withdraw buttons under the account strip and an amount field in the review sheet. USDG has to move into the exchange before trading.
* "Next replay tick" button, replay clock and paper funding removed: there is no replay.
* Currency and settlement wording changed from USDC and "paper" to USDG and live wording on the dashboard and terminal.
* Tier badge and filter show the market class (Micro, Small, Smid, Index). "5D change" is "From 52-week high" (the scanner has no five-day figure). Order history tab section removed (no endpoint). The Closed history table lists indexed fills.
* "The house book" dialog now shows the Counter (pool value, cash, free cash, share price), the listing rule, and per-market eligibility.
* A "Loading live markets" note while the API answers.
* The landing page (`index.html`, `landing-*.js`, `home-*.js`) and the embedded tech film were not touched. They still describe the paper dashboard and the V2 house pool. This is marketing copy and a recorded film, so changing it is your call.

### Screen to endpoint

| Screen element | Source |
| --- | --- |
| Market list, last price, class, mark status, limits | `GET /v1/markets` (6 s poll) |
| Session change, volume, market cap, 52-week range, distance from high | `GET /v1/scanner` (30 s poll) |
| Counter strip and pool tab | `GET /v1/counter` (15 s poll) |
| Per-market eligibility | `GET /v1/eligibility` |
| Contract addresses, chain time | `GET /v1/config` |
| Ticket estimate (price, fee, liquidation, shortfall) | `GET /v1/quote/preview` (debounced, re-fetched when the review sheet opens) |
| Positions, collateral, wallet USDG, P&L, liquidation price | `GET /v1/accounts/:addr/state` (5 s poll) |
| Open orders, take-profit and stop-loss levels, fills | `GET /v1/accounts/:addr` (5 s poll) |
| Market order, gasless | signed `Order` (kind 4) to `POST /v1/orders`, status from `GET /v1/orders/:trader/:nonce` |
| Market order, from the wallet | `POST /v1/quote/trade`, then `Exchange.execute` or `permitAndExecute` |
| Limit order | deposit shortfall (`depositWithPermit`), then signed `Order` (kind 0) to `POST /v1/orders` |
| Take-profit and stop-loss | signed reduce-only `Order` (kind 2 or 3); cancel through `DELETE /v1/orders/:nonce` |
| Close 25/50/75/100 % | gasless reduce-only `Order` with `sizeBps`; fallback `Exchange.closeAtMark` |
| Deposit, withdraw | `Exchange.depositWithPermit`, `Exchange.withdraw` |

### Verification

| Check | Result |
| --- | --- |
| `bun test ./packages ./apps ./scripts` | 317 pass, 0 fail |
| `bun run typecheck` | clean |
| `packages/chain/test/web-abi.test.ts` (the site's typed data and ABI copies against the backend's) | pass against the new `web/src` |
| `bun run test:web` | 89 pass, 0 fail: data layer, marks, every wallet action against a recording wallet (gasless vs wallet-sent, deposit-then-limit, exit edit and remove, partial close, `closeAtMark`, cancel, deposit, withdraw), server routing and proxy, ported typed-data and trade-flow tests |
| Live reads | A local copy of the real API (isolated from the repo's `.env`, reading Robinhood Chain mainnet) served the site. 12 markets, scanner data and Counter loaded and rendered in the new design on the dashboard, research dialog and terminal, at desktop and 375 px widths. |
| Wallet | A throwaway EIP-6963 wallet connected through the new dialog and showed its address. A take-profit order it signed was accepted by the API's signature check (it reached "database is not configured"); the same order with a changed trigger was refused with 422 "signature does not match the trader". |

### Not verified

* A funded trade end to end (deposit, market fill by a keeper, limit fill, liquidation). It needs the full stack (Postgres, quote signer, mark service, keeper) and a funded wallet. The flows are covered by the recording-wallet tests and the backend's own e2e scripts (`scripts/e2e-fork.ts`, `scripts/e2e-keeper.ts`) were not run.
* Privy sign-in. There is no app id in the repository or the environment files. Without `VITE_PRIVY_APP_ID` the site offers browser wallets. The Privy bundle builds and loads only when the id is set.
* `GET /v1/eligibility` and `/v1/markets/:symbol/sources` locally, because they need the mark service. The dialog says so instead of showing nothing.
* The API host in the old `.env` (`plankton-gkmt.onrender.com`) answers "Service Suspended". Set `API_ORIGIN` on the web service to the live API.

### Known differences from the old terminal

* The chart shows the underlying stock's price (Robinhood public quotes through `web/chart-core.mjs`, no backend change), with the exchange's mark, entry, take profit, stop loss and liquidation drawn over it. If that history cannot be fetched it falls back to marks recorded in the browser. The exchange itself still stores no price history. The Mark tape lists each mark change the page has received, so it fills as marks move.
* Recent fills are limited to the 50 the account endpoint returns. The full export is deferred.
* Limit orders last 7 days. Leverage is whole numbers up to the market's maximum.
* A resting limit cannot carry take-profit and stop-loss (the contract ties them to an open position). The ticket says so.

### Housekeeping

* `new_web_new_frontend/` (your delivered folder) is untouched and untracked. It holds the private briefs, so keep it out of the public `pinksheetotc` push.
* An empty `web-next/` folder remains at the repo root: a process still holds it as its working directory. Delete it once that process is closed.
* `web/.env` from the old site is in `archive/web-legacy/`. The new site needs no `.env` unless you set `VITE_PRIVY_APP_ID`, `VITE_RPC_URL` or `VITE_CHAIN_ID`.
