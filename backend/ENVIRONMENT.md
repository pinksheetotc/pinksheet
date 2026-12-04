# Backend and deployment environment

Keep environment values in the file for the component that reads them:

| File | Purpose | Secret values? |
| --- | --- | --- |
| `web/.env.local` | Public website build values such as Elysium RPC and the optional Privy app ID | No; `VITE_` values are published in browser assets |
| `backend/.env` | Backend runtime, database, service keys and tokens | Yes; ignored by Git |
| `contracts/.env` | Public owner, guardian, treasury and signer addresses; deployment parameters | No private keys |
| `contracts/.deployer-key` | Local deployer private key and its address | Yes; ignored by Git |
| `contracts/.signer-keys/` | Local backup copies of mark and quote signer keys | Yes; ignored by Git |

## Backend runtime

The public API `/health` response includes the release SHA as `buildSha`. `BUILD_SHA` takes precedence; when it is unset on Render, the API uses Render's `RENDER_GIT_COMMIT`. CI sets `BUILD_SHA` to `github.sha`. Invalid or unavailable values are reported as `null`.

`DATABASE_URL` is the complete PostgreSQL connection URL, including its username and password. There is no separate `DATABASE_PASSWORD` setting. Leave `RPC_URLS` and `RH_RPC_URLS` blank to use the default Elysium transaction RPC and Robinhood read-only RPC. Any RPCs supplied in `RPC_URLS` are tried first; the Kinetiq Elysium RPC is automatically appended as a fallback so a provider quota or outage does not take down chain reads and service transactions.

`ROLES` selects the processes started by `bun run start:roles`. For the full backend, after all keys and infrastructure are ready, use:

```dotenv
ROLES=api,mark,signer-quote,signer-mark-1,signer-mark-2,keeper,indexer
MIGRATE_ON_START=true
```

The roles require these settings:

| Role | Required values |
| --- | --- |
| `api` | `DATABASE_URL` for account/history endpoints; `CORS_ORIGINS` for the frontend origin |
| `mark` | `PUBLISHER_PRIVATE_KEY`, `MARK_SIGNER_URLS` is supplied automatically by the role runner, and `SIGNER_AUTH_TOKEN` |
| `signer-mark-1`, `signer-mark-2` | `MARK_SIGNER_1_PRIVATE_KEY`, `MARK_SIGNER_2_PRIVATE_KEY`, and `SIGNER_AUTH_TOKEN` |
| `signer-quote` | `QUOTE_SIGNER_1_PRIVATE_KEY` and `SIGNER_AUTH_TOKEN` |
| `keeper` | `KEEPER_PRIVATE_KEY`, `DATABASE_URL`; `INTERNAL_API_TOKEN` is shared with the API when configured |
| `indexer` | `DATABASE_URL` |

The mark signer private keys must correspond to the addresses in `contracts/.env`. Their local backup copies are stored in the ignored `contracts/.signer-keys/` directory. Publisher and keeper wallets send Elysium transactions and each need HYPE for gas. Mark and quote signer keys only sign messages and do not need gas.

`TRUST_PROXY=true` is only for a deployment behind a trusted proxy. Set `CORS_ORIGINS` to the deployed frontend origin. Telegram and VAPID values are optional.

`ADMIN_PASSWORD` is optional. When set to a randomly generated password of at least 16 characters, it enables the read-only `/admin` dashboard. Set it only in the backend host's secret environment. The admin page is static under `web/`; admin authentication and stats are handled by the backend API. `KEEPER_SERVICE_URL` is supplied automatically when the keeper runs in the same `start:roles` process; set it to the keeper's private health URL only when the services are hosted separately.

## Contract deployment values

`OWNER`, `GUARDIAN`, `TREASURY`, `MARK_SIGNERS`, and `QUOTE_SIGNERS` in `contracts/.env` are addresses, not private keys. The deployer private key is read from `contracts/.deployer-key` for a local deployment. `OWNER` receives contract ownership, `GUARDIAN` can put markets into close-only or paused states, and `TREASURY` receives its configured fee share.
