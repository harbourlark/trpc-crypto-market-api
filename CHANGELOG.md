# Changelog

All notable changes to `trpc-crypto-market-api` are documented in this file.

## [0.2.0] - 2026-12-22

### Added
- Pure zero-network `trpc-crypto-market-api/analytics` subpath (also re-exported from root) with `computeOrderBookImbalance`, `summariseCrossExchangeSpread`, `summariseCandles`, and `rankHyperliquidFundingExtremes`.
- Typed `analytics` tRPC v11 sub-router with four new queries: `analytics.imbalance`, `analytics.spread`, `analytics.candles`, and `analytics.fundingExtremes`.
- Deterministic zero-network `node:test` unit suite (`test/analytics.test.mjs`) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI across Node 20 and 22.
- Live mainnet smoke checks for all four `analytics.*` procedures in `npm run smoke`.

## [0.1.1] - 2026-12-21

### Added
- Lazy per-exchange Siebly REST client cache (`src/clients.ts`) exporting `getPublicClient()`, `getHtxFuturesClient()`, and `clearClientCache()` so HTTP connections are reused across tRPC procedures.
- Strict Zod validation for `base`, `quote`, `coin`, and `coins` inputs (rejecting blank or non-alphanumeric symbols with `BAD_REQUEST`) plus automatic deduplication for `tickers.exchanges` and `hyperliquidFunding.coins`.
- Hardened CLI entrypoint in `src/server.ts` using `realpathSync` for symlink-safe execution, `--port`, `--host`, `--testnet`, `--log`, `--version`, and `--help` flags, exit code `2` on invalid options, idempotent `close()`, and graceful `SIGINT`/`SIGTERM` shutdown.
- Expanded zero-key live mainnet `npm run smoke` covering client cache reuse, exchange deduplication, and negative `BAD_REQUEST` validation checks alongside all 10 exchanges and live Hyperliquid SSE streaming.
- Expanded `README.md` with architecture diagram, full procedure and CLI reference, all 10 active Siebly SDKs, and API key security guidance, plus `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

### Fixed
- Guarded Hyperliquid WebSocket teardown in `hyperliquidStream` so cleanup is idempotent and ignores duplicate close errors.

## [0.1.0] - 2026-12-20

### Added
- Initial release: standalone typed tRPC v11 router and client covering 10 exchanges with live Hyperliquid WebSocket SSE subscriptions.
