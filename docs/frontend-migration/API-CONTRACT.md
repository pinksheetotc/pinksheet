# Frontend against `frontend-api.md` (2026-12-01)

The backend is the source of truth and was not touched. This file records how the frontend (`web/`) meets the contract in `frontend-api.md` (live API `https://pinksheet-api.onrender.com`, Elysium, chain 99901), checked against the API source rather than the document alone. The relevant source is `backend/apps/api/src/index.ts`, `backend/packages/chain/src/wire.ts` and `typed-data.ts` (identical in the local copy and on `origin/main`).

## Git state when this was done

* Local `main` is 10 commits behind `origin/main` and has nothing the remote lacks.
* One of those commits (`243cff8`, "Revert frontend and local chain additions") deletes `web/` from the remote. A pull or merge would therefore delete the frontend, so nothing was pulled, merged, rebased or reset. The remote backend was read with `git show` only.
* The only backend-related commit the frontend ever carried (Multicall3 on both chain definitions) was restored upstream independently in `e5394dd`.
* No backend file was modified in this change. Frontend changes are confined to `web/` and `docs/frontend-migration/`.

## What was wrong or missing, and what changed

| Finding | Source of truth | Change |
| --- | --- | --- |
| **Order cancel was signed over `plankton:cancel-order:<nonce>`.** Every cancel (limit order, take-profit, stop-loss, and replacing an exit) would have been refused with 422. | `DELETE /v1/orders/:nonce` verifies `pinksheetsotc:cancel-order:<nonce>` | `cancelMessage` in `src/orders.js`; tests. |
| Default API origin was the suspended old host. | doc: live API base URL | `DEFAULT_API_ORIGIN` in `proxy-core.mjs` (used by `server.mjs`, `api/proxy.js` and the chart route). `API_ORIGIN` still overrides it. |
| A cancel the API could not apply left the order exposed to a keeper. | doc, "Trigger orders": send the on-chain cancel if the order may already have been picked up | `cancelOrderFully` in `src/trade.js`: the signed cancel, plus `Exchange.cancelOrder(nonce)` when the response has `cancelledOffChain: false`. Used by the cancel sheet and by replacing an exit. The sheet says when a wallet transaction may follow. |
| Closing had two steps (gasless order, then `closeAtMark`) and never used `POST /v1/quote/close`. | doc, "Closing and fallback" | The close ladder is now: gasless close order, then a signed close quote sent from the wallet (`/v1/quote/close`, then `execute`), then `closeAtMark`. A refusal that carries the `closeAtMark` call (503) goes straight to the last step. |
| Deferred payouts could not be collected. | `GET /v1/accounts/:addr/claims`, `PayoutDesk.claim(id)` (doc: `/v1/tx/claim`) | The claims route is polled with the account. When a payout is claimable a "Claim X USDC" button appears under the account strip and opens the review sheet (one wallet transaction per payout). While waiting, a note says when it unlocks. |
| Market readiness was not visible. | doc: "check `/v1/status` and market `mark` fields before treating quotes as ready" | The Market Watch "Data sources" dialog shows the price service's state from `GET /v1/status` (feed ages, and per market status and reason such as "warming up"). The ticket already blocks opens while a mark is warming up or has low confidence. |
| A market with an empty Counter looked tradable. On the live API the Counter NAV is 0 and every `positionCapUsdc` is 0. | `GET /v1/markets` `trading.positionCapUsdc` | The ticket says "The Counter has no liquidity for this market yet" and does not allow opens. Closes are unaffected. |
| No check that the API and the site agree on the chain. | doc: use `contracts.*` and `chainId` from `/v1/config` | If `/v1/config` reports a different chain from the build (`VITE_CHAIN_ID`, default 99901) the page shows a banner and every wallet action is refused. Addresses were already read from `/v1/config`, never hard-coded. |
| 429 gave no wait time. | doc: rate-limit responses carry `Retry-After` | `ApiError.retryAfterSec`; the message says how many seconds. |
| Polling continued in a hidden tab. | doc: poll modestly, values are cached 2 to 3 seconds | Polling pauses while the tab is hidden. |

Already correct and left alone, confirmed against the source: every request shape (`market`, `trader`, `sizeDeltaE18`, `marginUsdc`, `sizeBps`, leverage format), the order body and `kind` mapping, the `PinksheetsExchange` signing domain (version 1, chain 99901, `contracts.exchange`), `approvalRequired` and `permit: null` (collateral is compared with what the trade needs, since the API says approval is only a hint), and the approve, deposit, execute sequence. Refusals with HTTP 200 and `ok: false` are read as refusals.

## Endpoint map

| Endpoint | Where it is used |
| --- | --- |
| `GET /health` | Not called by the page (the host's health check). |
| `GET /v1/config` | Contract addresses, chain check, chain time for order windows. |
| `GET /v1/markets` | Market list, marks, limits, blockers (6 s). Also the allowlist for `/charts/:symbol`. |
| `GET /v1/status` | Price service status in the Data sources dialog. |
| `GET /v1/eligibility` | The Counter dialog's per-market listing check. |
| `GET /v1/scanner` | Session change, volume, market cap, 52-week range (30 s). |
| `GET /v1/counter` | Counter strip and pool tab (15 s). |
| `GET /v1/quote/preview` | Ticket and close estimates. |
| `POST /v1/quote/trade` | Wallet-sent market orders. |
| `POST /v1/quote/close` | Close step 2 (wallet-sent signed quote). |
| `POST /v1/orders`, `GET /v1/orders/:trader/:nonce`, `DELETE /v1/orders/:nonce` | Gasless market orders, limit orders, take-profit, stop-loss, close step 1, cancels. |
| `GET /v1/accounts/:addr/state` | Funds, allowances, positions (5 s). |
| `GET /v1/accounts/:addr` | Open orders, recent fills (5 s). |
| `GET /v1/accounts/:addr/claims` | Payout claims (5 s, with the account). |
| `closeAtMark`, `claim` calldata routes (`/v1/tx/*`) | Not called: the wallet sends the same contract calls directly (`Exchange.closeAtMark`, `PayoutDesk.claim`), which the API's calldata encodes. |

## Documented endpoints with no screen in this design

These were left out on purpose (the design has no place for them; they are the list in `DEFERRED.md`) and are not required by the backend changes: `/v1/feed` and `/v1/feed/:symbol` (the markets route already carries the marks), `/v1/markets/:symbol/sources`, `/v1/accounts/:addr/trades` (CSV export and paging), `/v1/leaderboard`, `/v1/counter/history`, `/v1/ledger`, `/v1/catalysts`, `/v1/filings`, `/v1/halts`, `/v1/bell/status`, the Telegram routes and the liquidation-alert routes. The doc's note on CORS (`CORS_ORIGINS` must contain the frontend origin) does not apply while the site calls the API through its own `/api` proxy; it applies only if a build sets `VITE_API_URL` to the API directly.

## Counter liquidity screen

The Counter strip on the dashboard has a "Provide liquidity" button that opens the Counter dialog on its Pool tab (`web/lp-ui.js`, maths in `web/src/lp.js`, wallet flows in `web/src/trade.js`). It exists because the live Counter is empty, so nobody can open a position until someone deposits.

* Deposit: USDC `approve` to the **vault** (not the exchange), then `CounterVault.requestDeposit(assets)`. Elysium USDC has no permit, so no signature is used.
* Withdraw: `requestWithdraw(shares)`. A partial withdrawal must be worth at least 1 USDC (the vault reverts with `TooSmall`); asking for the whole balance sends every share. A request cannot be cancelled and is paid from free cash.
* Pending requests are read from the vault (`nextRequestId` and `requests(id)`, the newest 80 ids, through Multicall3), not from the API. Shares have 9 decimals; the share price is `navPerShareE18` from `/v1/counter`.
* "Settle pending requests" calls the permissionless `settle(20)`. The keeper normally does this; the button is there so a deposit into a flat pool is not stuck.


* `bun test` equivalents in `web/` (`node --test`): 109 pass, including `api-contract.test.mjs` (cancel message, order fields, kinds, signing domain, chain and API defaults, `Retry-After`, `ok:false` refusals), on-chain cancel when the API cancels nothing, replacing an exit, the quote close, claims, the chain-mismatch lock, and the empty-Counter blocker.
* Against the **deployed API** (read-only requests): `/health`, `/v1/config` (chain 99901, exchange `0xb28a…21e6`), `/v1/markets` (12 markets), `/v1/status`, `/v1/scanner`, `/v1/counter`, `/v1/quote/preview` (`ok:false`, `low_confidence`, HTTP 200), `/v1/accounts/:addr`, `/state` and `/claims` for an empty address. The site served by its own server loaded all of it in the browser: live marks, session data, the price-service list, the Counter strip ($0), and the "no liquidity" message on the terminal. No transaction was sent and no order was posted to the deployed API.
* On a local test chain (the backend's own fork script; the same API code, no database; the Counter funded to 100,000 USDC by the backend's end-to-end script, which passes), with a test wallet that sends real transactions:
  * Market long, margin 300 at 2x: approve, deposit, execute; "Long filled".
  * Close 100%: the gasless order was refused (no database), the sheet moved to "Close with a wallet transaction" with a plain explanation, the signed close quote went through (`/v1/quote/close`, then `execute`), and the receipt read "Position closed".
  * Cancel message: against the API's `DELETE /v1/orders/:nonce`, a message signed over `plankton:cancel-order:<nonce>` is refused with 422 "signature does not match the trader", and one signed over `pinksheetsotc:cancel-order:<nonce>` passes the signature check (it then stops at 503 "database is not configured", which this local API has no database for).
  * The claim button stays hidden for an account with no payouts.
* Counter liquidity screen, on the same local chain: connect, validation messages (no shares, more than the wallet holds, partial withdrawal under 1 USDC), a 500 USDC deposit (approve then `requestDeposit`, shown as pending), settle (499.9775 shares worth 499.99 USDC), a 100 USDC withdrawal request (shares drop to 399.9820, pending row shown), settle again (the 100 USDC reached the wallet and the pending list emptied), and the Max withdrawal review ("everything"). `node --test` in `web/` now passes 123 tests, including `lp.test.mjs` and the LP flow tests in `actions.test.mjs`.
* Not possible to test against the deployed API: a funded trade, orders, cancels and claims, because they need a funded mainnet wallet and a Counter with liquidity (NAV is 0), and because posting orders to production is not something a test should do.
