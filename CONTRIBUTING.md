# Contributing

## Current focus

Work on the Elysium contract deployment, the backend services, Robinhood Chain read-only market inputs, and API documentation for the frontend integration. Keep Elysium as the only transaction and settlement chain.

## Setup

Install Bun 1.4+, Foundry and Postgres. Clone the repository, run `bun install`, copy `.env.example` to `.env`, and fill in the service settings you need. Never commit `.env`, private keys, signer tokens or live deployment files.

## Workflow

Use a focused branch and pull request. Keep each change centered on one concern, describe how it affects contracts or API clients, and include relevant verification notes. Contract changes should include Foundry coverage; backend changes should include appropriate Bun coverage.

Before changing a market listing, verify the source token address and feed on Robinhood Chain and confirm the resulting market config is suitable for deployment to Elysium.

Report security issues privately to [pinksheetsotc@proton.me](mailto:pinksheetsotc@proton.me), not as a public issue. See [SECURITY.md](SECURITY.md).
