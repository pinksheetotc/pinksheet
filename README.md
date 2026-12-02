# PinkSheetsOTC

PinkSheetsOTC is an Elysium application for trading perpetual contracts that reference selected small-cap and micro-cap equities. Positions use USDC collateral and settle on-chain. A contract position does not represent ownership of shares, dividends, or voting rights.

The public site includes Market Watch, the perpetual terminal, Counter deposit/withdraw screens, a whitepaper, and a product roadmap. The V1 contracts are deployed on Elysium, but Counter NAV is currently zero, so new positions cannot open until the Counter is funded and the pilot is ready. Robinhood Chain supplies read-only market references; trading, collateral, and settlement run on Elysium.

## Network

| Setting | Value |
| --- | --- |
| Elysium chain ID | `99901` |
| Elysium RPC | `https://rpc.elysium.kinetiq.xyz` |
| Gas token | HYPE; wallets supply their own gas |
| Settlement token | USDC, 6 decimals, `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` |
| Explorer | [Elysium explorer](https://elysium.kinetiq.xyz/explorer) |
| Read-only reference chain | Robinhood Chain, ID `4663` |

The market board starts with the symbols in `backend/config/markets.json`. Their stock-token addresses identify Robinhood Chain reference assets; they are not assumed to be deployed on Elysium. Elysium marks use signer quorum because Elysium contracts cannot read feeds on Robinhood Chain.

## Workspaces

| Path | Responsibility |
| --- | --- |
| `web/` | Public site, dashboard, wallet trading, Counter liquidity, and Vercel API proxy |
| `backend/apps/api` | Public API, quotes, account views, market data, and read-only MCP endpoints |
| `backend/apps/mark` | Market data aggregation and on-chain mark publishing |
| `backend/apps/signer` | Isolated quote and mark signing services |
| `backend/apps/keeper` | Conditional orders, liquidations, and settlement tasks |
| `backend/apps/indexer` | Elysium contract event indexing into Postgres |
| `backend/packages/core` | Pricing, risk, market sessions, and listing eligibility |
| `backend/packages/chain` | Elysium and Robinhood read clients, ABIs, and typed data |
| `backend/packages/db` | Postgres schema and migrations |
| `backend/packages/ingest` | Robinhood, SEC, Nasdaq, and market-data inputs |
| `contracts/` | Solidity protocol contracts and Foundry deployment scripts |

## Product behavior

- The on-chain Counter vault provides USDC liquidity and reports its NAV. Market capacity depends on available NAV and each market's configured limits. The pricing reference notional is a skew-scaling parameter; it is not a required deposit or a maximum LP contribution.
- Markets have on-chain leverage, open-interest, position, spread, fee, and maintenance-margin limits. The contracts enforce signed quotes and risk rules.
- Market data can be stale, halted, or inconsistent. The mark and eligibility services can block new positions while the protocol's exit paths remain available under their contract rules.
- Keeper automation handles conditional orders, liquidations, and settlement. HYPE is needed by service wallets for transactions and by users for their own transactions.

## Public API

The production API is served through the website's same-origin `/api` proxy. Main read routes include:

| Route | Purpose |
| --- | --- |
| `GET /health`, `GET /v1/config` | API and Elysium configuration |
| `GET /v1/markets`, `GET /v1/feed`, `GET /v1/feed/:symbol` | Market board and signed marks |
| `GET /v1/quote/preview`, `POST /v1/quote/trade`, `POST /v1/quote/close` | Quote preview and signed trades |
| `GET /v1/accounts/:address/state`, `GET /v1/accounts/:address/trades` | Wallet positions and trade history |
| `GET /v1/counter`, `GET /v1/counter/history` | Counter NAV and performance history |
| `GET /v1/scanner`, `/v1/halts`, `/v1/filings`, `/v1/catalysts` | Market context and company events |

The private `/admin` page calls password-protected admin routes and displays platform status. It requires `ADMIN_PASSWORD` in the backend environment and is read-only.

## Run the website

```sh
cd web
bun install
cp .env.example .env.local
bun run build
bun run start
```

The build bundles the wallet and trading code and stages the full site in `web/dist`. Vercel uses `web/` as its project root and `web/vercel.json` for clean routes, static output, and the serverless API proxy. Configure `API_ORIGIN` and `WEB_PROXY_TOKEN` as Vercel server environment values; do not put backend secrets in `VITE_` variables.

## Run the backend

Needs Bun 1.4+, Postgres, and Foundry for contract work. Configure `backend/.env` and `contracts/.env` using [the environment guide](backend/ENVIRONMENT.md).

```sh
cd backend
bun install
cp .env.example .env
bun run db:migrate
bun run start:roles
```

Set `ROLES=api,mark,signer-quote,signer-mark-1,signer-mark-2,keeper,indexer` for the full backend. The API, indexer, and keeper need `DATABASE_URL`. Publisher and keeper wallets submit Elysium transactions and need HYPE. Signer keys must match the deployed signer addresses.

For `/admin`, set a long random `ADMIN_PASSWORD` (at least 16 characters) in the backend host's secret environment. The website sends the entered password to the backend over HTTPS; it is not part of the static build.

## Contracts

```sh
cd contracts
forge build
forge test
```

Deployment reads `OWNER`, `GUARDIAN`, `TREASURY`, `MARK_SIGNERS`, and `QUOTE_SIGNERS` from `contracts/.env`. The deployer key is kept locally in the ignored `contracts/.deployer-key`. The deployment script checks chain ID `99901` and the Elysium USDC address before sending transactions. Tracked addresses are in `deployments/99901.json`; the template is `deployments/99901.example.json`.

## Notes

- [Whitepaper](/whitepaper) describes the current product and its risks.
- [Roadmap](/roadmap) gives the current two-month product and infrastructure plan.
- [Local Elysium fork guide](docs/local-fork.md) explains the Windows Anvil workflow.
- Never commit environment files, deployer keys, signer keys, or service-wallet keys.
