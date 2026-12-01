# PinksheetsOTC

PinksheetsOTC provides OTC perpetual markets settled in USDC on Elysium. Robinhood Chain is a read-only source for stock-token identity and reference prices; Pinksheets trading, collateral and settlement run on Elysium.

## Chain configuration

| Setting | Value |
| --- | --- |
| Elysium chain ID | `99901` |
| Elysium RPC | `https://rpc.elysium.kinetiq.xyz` |
| Gas | HYPE, supplied by the wallet |
| Settlement token | USDC, 6 decimals, `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` |
| Elysium explorer | [elysium.kinetiq.xyz/explorer](https://elysium.kinetiq.xyz/explorer) |
| Robinhood source chain | Chain ID `4663`, read-only |

The Elysium USDC contract does not expose `nonces`; the app uses ERC-20 approvals instead of EIP-2612 permits. A wallet must approve USDC before a deposit or trade that requires additional collateral. Keep HYPE on Elysium for transaction gas.

## What is included

| Path | Responsibility |
| --- | --- |
| `backend/apps/api` | Quotes, account views, market data and read-only MCP API |
| `backend/apps/mark` | Market mark aggregation and optional on-chain publishing |
| `backend/apps/signer` | Isolated quote and mark signing services |
| `backend/apps/keeper` | Orders, liquidations and settlement actions |
| `backend/apps/indexer` | Contract event indexing into Postgres |
| `backend/packages/core` | Pricing, risk, market sessions and eligibility |
| `backend/packages/chain` | Elysium transaction client, read-only Robinhood client, ABIs and typed data |
| `backend/packages/db` | Postgres schema and migrations |
| `backend/packages/ingest` | Robinhood, SEC and Nasdaq market data inputs |
| `contracts` | Solidity contracts and Foundry scripts |
| `app` | Temporary frontend integration shell for the frontend developer |
| `web` | The PinkSheetsOTC frontend: Market Watch, perps terminal and landing, wired to the API and contracts |

The existing market list retains Robinhood Chain stock-token addresses as identifiers. Those addresses are not assumed to be deployed on Elysium. Market IDs are built from the symbol and source token address; Robinhood's public quote API supplies stock-token quotes, and Chainlink feeds are read over the separate Robinhood Chain RPC. Since Elysium cannot call a feed on Robinhood Chain, its oracle uses signer quorum for every mark. Configure at least two independent mark signers. Trades execute against the Elysium deployment.

## API surface

| Route | Purpose |
| --- | --- |
| `GET /health`, `GET /v1/config` | Service and chain configuration |
| `GET /v1/markets`, `GET /v1/feed`, `GET /v1/feed/:symbol` | Listed markets and signed Elysium marks |
| `GET /v1/quote/preview`, `POST /v1/quote/trade`, `POST /v1/quote/close` | Preview and signed trade quotes |
| `POST /v1/orders`, `GET /v1/orders/:trader/:nonce`, `DELETE /v1/orders/:nonce` | Conditional orders |
| `GET /v1/accounts/:addr/state`, `GET /v1/accounts/:addr/trades` | Account and position state |
| `GET /v1/counter`, `GET /v1/counter/history` | LP pool state and history |
| `GET /v1/scanner`, `/v1/halts`, `/v1/filings`, `/v1/catalysts` | Market context and company events |

Trade quotes include `approvalRequired` and return `permit: null`. Frontends should check `usdcAllowanceExchange` from account state and approve USDC on Elysium when needed. Robinhood feeds are source data, not transaction endpoints.

## Backend setup

Needs Bun 1.4+, Foundry and Postgres. Copy `backend/.env.example` to `backend/.env` and `contracts/.env.example` to `contracts/.env`, then fill in the values needed for the services you are running. Both `.env` files are ignored by Git. The backend file has service settings; the contracts file has deployment addresses and the deployer key.

```sh
cd backend
bun install
cp .env.example .env
cp ../contracts/.env.example ../contracts/.env
bun run db:migrate
```

The root Next.js placeholder has a separate `package.json`. Run `bun install` from the repository root to install it. Set `NEXT_PUBLIC_API_URL` in the root `.env` when wiring the frontend.

Start services in separate shells:

```sh
cd backend
bun run dev:api
bun run dev:mark
bun run dev:signer
bun run dev:keeper
bun run dev:indexer
```

The API and indexer need `DATABASE_URL`. The mark publisher and keeper also need deployed contract addresses and funded service wallets. Users pay Elysium gas in HYPE themselves.

## Contracts

```sh
cd contracts
forge build
forge test
```

Deployment reads `OWNER`, `GUARDIAN`, `TREASURY`, `MARK_SIGNERS`, and `QUOTE_SIGNERS`, and requires the deployer to pay HYPE gas. `Deploy.s.sol` refuses to deploy unless the chain ID is `99901` and the configured USDC address has contract code. The first deployment writes `deployments/99901.json`; the tracked example is `deployments/99901.example.json`.

Configure the market list only after checking source token addresses, price availability, and market eligibility. The checked-in config is read from `backend/config/` and should be reviewed before a production listing.

## Frontend (web)

`web/` is the PinkSheetsOTC frontend: static pages (landing, Market Watch, perps terminal) plus one bundled module for the wallet, signing and API calls. It reads markets, marks, accounts and the Counter from the API, and trades on Elysium: USDC is moved in by an ERC-20 approval and a deposit (Elysium USDC has no permit), market orders are signed for a keeper to fill or sent from the wallet with a signed quote, and exits never need the backend (`closeAtMark`). Price history for the charts comes from public stock quotes through the site's own `/charts/:symbol` route. There is no mock data. Its audit and the features still to be built in this design are in [docs/frontend-migration](docs/frontend-migration).

```sh
cd web
bun install
bun run dev                              # builds the wallet module, then serves http://127.0.0.1:4189 (API_ORIGIN points at the API)
bun run test
```

Settings (all optional, see `web/.env.example`): `VITE_CHAIN_ID`, `VITE_RPC_URL`, `VITE_EXPLORER_URL`, `VITE_PRIVY_APP_ID`.

## Frontend placeholder

The root Next.js page is intentionally only an integration shell. The API exposes its current route behavior in `backend/apps/api/src/index.ts`; the frontend developer can replace the shell with the product UI.

```sh
bun install
bun run dev
```

## Local chain fork

Windows developers can use `backend/scripts/fork-setup.ps1` and `backend/scripts/fork-stack.ps1` for a local Anvil fork of Elysium. The setup writes local contract addresses to the ignored `deployments/local.json`; it does not touch the main deployment file. See [the local fork notes](docs/local-fork.md).

## Git remotes

`origin` targets the private deployment repository. Push private commits with `git push origin main`. `public-origin` targets the public project repository; `python3 backend/scripts/sync-public.py` publishes a public-identity mirror to its `main` branch. Run the public sync after each private milestone push. Do not commit `.env` or deployment secrets.
