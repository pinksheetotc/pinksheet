# Deferred features

Features of the old `web/` terminal that the new PinkSheetsOTC design has no screen for. Each works against the existing backend today, so each is a frontend task only. Build them later in the new design language. The reference code is in the archived old frontend (`web-legacy/` after the swap).

| Feature | Old code | Backend it uses |
| --- | --- | --- |
| Counter NAV history chart and APR (the deposit and withdraw screen itself is built, see below) | `terminal/Views.jsx` | `/v1/counter/history`, `/v1/ledger` |
| Bell options (quote, buy, positions) | `terminal/BellOptions.jsx`, `live/orders.js` `bellQuoteTypes` | `/v1/bell/status`, `BellOptionsBook` |
| Referrals (bind referrer, rebate view) | `terminal/Referrals.jsx`, `live/trade.js` `bindReferrer` | `Exchange.setReferrer` |
| TWAP orders | `live/twap.js`, `terminal/Ticket.jsx` | `/v1/orders` (kind 4 slices) |
| Ladder (scaled limit) orders | `live/orders.js` `ladderRungs`, `trade.js` `placeLadder` | `/v1/orders` |
| Stop-entry orders | `live/orders.js` `entryOrder({type:'stop'})` | `/v1/orders` |
| Add margin to an open position | `live/trade.js` `addMarginTx` | `Exchange.addMargin` |
| Ticket presets | `live/presets.js`, `terminal/Presets.jsx` | none (local) |
| Telegram link and market alerts | `terminal/MarketAlerts.jsx`, `live/market-alerts.js` | `/v1/telegram/*` |
| Liquidation push alerts | `liquidation-alerts` code in `Dashboard.jsx` | `/v1/liquidation-alerts/*` |
| Leaderboard | `terminal/Views.jsx` | `/v1/leaderboard` |
| Shareable P&L card | `live/pnlCard.js` | none (canvas) |
| Trade history CSV export | `live/tradeExport.js` | `/v1/accounts/:addr/trades` |
| Market intelligence: scanner tags, halts, filings, catalysts, earnings mode | `terminal/MarketIntel.jsx`, `Tape.jsx`, `live/market-intel.js`, `earnings-mode.js` | `/v1/scanner`, `/v1/halts`, `/v1/filings`, `/v1/catalysts` |
| Risk panel (solvency, stress test) | `terminal/Risk.jsx` | `/v1/ledger` |
| zh-CN translation | `src/i18n/`, `src/locales/` | none |
| PWA install and service worker | `PwaInstallPrompt.jsx` | none |
| Docs page, public feed page | `Docs.jsx`, `Feed.jsx` | `/v1/feed` |

Done since this list was written: payout claims (a Claim button under the account strip) and Counter liquidity (the "Provide liquidity" button in the Counter strip opens the Counter dialog on its Pool tab: deposit, withdraw, share balance and value, pending requests, a button to settle them). Both are described in `API-CONTRACT.md`.
