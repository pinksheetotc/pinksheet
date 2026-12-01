# Local Elysium fork

This workflow starts Anvil from Elysium, puts test USDC in local accounts, deploys a local copy of the contracts, registers configured markets, and starts the backend roles.

## Requirements

- Windows PowerShell
- Bun 1.4+
- Foundry (`anvil`, `cast`, `forge`)
- A working `DATABASE_URL` if you want to run the API and indexer against Postgres

## Start

From the repository root:

```powershell
.\backend\scripts\fork-setup.ps1
.\backend\scripts\fork-stack.ps1
```

The fork uses `https://rpc.elysium.kinetiq.xyz` by default. Set `FORK_RPC_URL` to a provider with the Elysium history you need when the public RPC does not retain enough state. `fork-setup.ps1 -Local` starts a standalone chain for contract work.

The scripts write `deployments/local.json` and set the local API, mark, signer and keeper settings for the test run. That address file is ignored by Git. The configured market source and price data still come from Robinhood Chain.

## Stop

```powershell
.\backend\scripts\fork-setup.ps1 -Stop
```

The scripts use Anvil's well-known test keys. Never fund or reuse those keys on a public chain.
