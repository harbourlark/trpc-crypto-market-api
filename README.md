# trpc-crypto-market-api

[![npm](https://img.shields.io/npm/v/trpc-crypto-market-api.svg)](https://www.npmjs.com/package/trpc-crypto-market-api)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-339933)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6)](https://www.typescriptlang.org/)
[![tRPC v11](https://img.shields.io/badge/tRPC-v11-2596BE)](https://trpc.io/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Typed [tRPC v11](https://trpc.io/) crypto market data API, analytics sub-router, and client covering **10 exchanges** with live Hyperliquid WebSocket Server-Sent Events (SSE) subscriptions, built on the official [Siebly](https://siebly.io) TypeScript SDKs ([siebly.com](https://siebly.com) | [docs.siebly.com](https://docs.siebly.com/)).

Runs standalone with zero extra web framework and zero exchange API keys required.

## Architecture

```text
  Typed tRPC v11 Client (createCryptoMarketClient)
   |-- Queries (httpBatchLink) ------------> POST/GET /health, /exchanges, /ticker,
   |                                                  /tickers, /orderbook, /candles,
   |                                                  /hyperliquidFunding,
   |                                                  /analytics.imbalance,
   |                                                  /analytics.spread,
   |                                                  /analytics.candles,
   |                                                  /analytics.fundingExtremes
   `-- Subscriptions (httpSubscriptionLink) -> SSE   /hyperliquidStream
                                                        |
                                                        v
  Standalone tRPC HTTP Server (startServer / CLI)
   |-- Zod input validation & exchange deduplication
   |-- Pure analytics helpers (trpc-crypto-market-api/analytics)
   |-- Lazy per-exchange Siebly REST client cache (src/clients.ts)
   `-- @siebly/hyperliquid-api WebsocketClient (async generator + tracked() SSE)
```

Every exchange call goes through its corresponding Siebly SDK rather than hand-written `fetch` calls or hardcoded endpoint URLs.

## Quick start

```bash
git clone https://github.com/harbourlark/trpc-crypto-market-api.git
cd trpc-crypto-market-api
npm install
npm test
npm run smoke
```

- `npm test` runs the deterministic zero-network `node:test` suite covering all analytics helpers, router metadata, and Zod validation.
- `npm run smoke` starts the server on an ephemeral local port and verifies the client cache, all 10 live mainnet exchanges, exchange deduplication, all four `analytics.*` procedures, `BAD_REQUEST` input validation guardrails, and a live Hyperliquid WebSocket SSE stream (`l2Book` and `activeAssetCtx`) with no API keys.

## Running the CLI server

```bash
npm start
# or with options:
node dist/server.js --port 3000 --host 127.0.0.1 --log
```

CLI flags and environment variables:

| Flag | Environment variable | Default | Description |
| --- | --- | --- | --- |
| `-p, --port <number>` | `PORT` | `3000` | Port to listen on (`0` for ephemeral port) |
| `--host <address>` | `HOST` | `127.0.0.1` | Interface to bind |
| `--testnet` | `HYPERLIQUID_TESTNET=true` | `false` | Use Hyperliquid testnet for REST and SSE streams |
| `--log` | `LOG_REQUESTS=true` | `false` | Log incoming tRPC requests and errors |
| `-v, --version` | - | - | Print package version and exit |
| `-h, --help` | - | - | Print CLI usage and exit |

Invalid arguments or port values exit with status code `2`. The server handles `SIGINT` and `SIGTERM` for graceful shutdown.

## Programmatic usage

### Server, typed client, and analytics sub-router

```ts
import {
  startServer,
  createCryptoMarketClient,
} from "trpc-crypto-market-api";

const server = await startServer(3000, { testnet: false, enableLogger: true });
const client = createCryptoMarketClient(server.url);

// 10-exchange BTC best bid/ask comparison
const summary = await client.tickers.query({ base: "BTC" });
console.log(summary.bestBidVenue, summary.bestAskVenue, summary.crossSpreadBps);

// Top-of-book imbalance on Hyperliquid
const { imbalance } = await client.analytics.imbalance.query({
  exchange: "hyperliquid",
  base: "ETH",
  depth: 20,
  levels: 10,
});
console.log(imbalance.bias, imbalance.imbalanceRatio, imbalance.notionalImbalanceRatio);

// Cross-exchange spread dispersion and per-venue median deviations
const { spread } = await client.analytics.spread.query({
  base: "BTC",
  exchanges: ["hyperliquid", "binance", "bybit", "okx"],
});
console.log(spread.medianMidPrice, spread.dispersionBps, spread.venueDeviations);

// Hyperliquid perpetual funding extremes
const { extremes } = await client.analytics.fundingExtremes.query({
  limit: 25,
  topN: 5,
});
console.log(extremes.highestPositive, extremes.mostNegative);

await server.close();
```

### Pure analytics subpath (zero network)

Import the analytics helpers directly from `trpc-crypto-market-api/analytics` for client-side calculations, custom pipelines, or deterministic tests:

```ts
import {
  computeOrderBookImbalance,
  summariseCrossExchangeSpread,
  summariseCandles,
  rankHyperliquidFundingExtremes,
} from "trpc-crypto-market-api/analytics";
```

### Live Hyperliquid SSE subscription

`hyperliquidStream` is an `async function*` generator backed by `WebsocketClient` from [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/). Events are wrapped with tRPC's `tracked()` helper, and unsubscribing aborts the `AbortSignal` and closes the underlying WebSocket cleanly.

```ts
import { createCryptoMarketClient } from "trpc-crypto-market-api/client";

const client = createCryptoMarketClient("http://127.0.0.1:3000");

const sub = client.hyperliquidStream.subscribe(
  { coin: "BTC" },
  {
    onData: (event) => {
      if (event.data.type === "l2Book") {
        console.log("L2 mid:", event.data.midPrice);
      } else {
        console.log("Funding 1h:", event.data.fundingRate1h);
      }
    },
    onError: (err) => console.error("Stream error:", err),
  },
);

// Later:
sub.unsubscribe();
```

`createCryptoMarketClient` passes the `eventsource` package to `httpSubscriptionLink` so SSE subscriptions work on Node 20 as well as Node 22+.

## Procedure reference

| Procedure | Type | Input | Description |
| --- | --- | --- | --- |
| `health` | Query | None | Server status, UTC timestamp, `testnet` flag, and supported exchange IDs |
| `exchanges` | Query | None | Metadata and Siebly SDK package names for all 10 exchanges |
| `ticker` | Query | `{ exchange?, base, quote? }` | Top-of-book bid, ask, mid price, spread (bps), and latency for one exchange |
| `tickers` | Query | `{ base, exchanges? }` | Parallel best bid/ask across all 10 exchanges (or a deduplicated subset) plus cross-exchange spread |
| `orderbook` | Query | `{ exchange?, base, depth? }` | Normalised L2 order book (`depth` 1 to 100), mid price, and spread in bps |
| `candles` | Query | `{ exchange?, base, quote?, interval?, limit? }` | Normalised OHLCV candles (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, up to 500 bars) |
| `hyperliquidFunding` | Query | `{ coins?, limit? }` | Hyperliquid perpetual mark/oracle prices, 1h and annualised funding rates, open interest, and 24h volume |
| `analytics.imbalance` | Query | `{ exchange?, base, depth?, levels? }` | L2 order book plus top-N bid/ask volume, notional imbalance ratio, and side bias |
| `analytics.spread` | Query | `{ base, exchanges? }` | Cross-exchange ticker summary plus median mid price, dispersion (bps), and per-venue deviations |
| `analytics.candles` | Query | `{ exchange?, base, quote?, interval?, limit? }` | OHLCV candles plus period return %, typical-price VWAP, and realised log-return volatility (bps) |
| `analytics.fundingExtremes` | Query | `{ coins?, limit?, topN? }` | Ranked highest positive and most negative Hyperliquid perpetual funding rates plus mean/median annualised % |
| `hyperliquidStream` | Subscription | `{ coin }` | Live Hyperliquid `l2Book` and `activeAssetCtx` updates over SSE |

Client cache helpers exported from the root entrypoint: `getPublicClient(exchange, testnet)`, `getHtxFuturesClient()`, and `clearClientCache()`.

## Supported exchanges and Siebly SDKs

All 10 active Siebly TypeScript SDKs are included:

| Exchange | ID | npm package | GitHub | Docs |
| --- | --- | --- | --- | --- |
| Hyperliquid | `hyperliquid` | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) |
| Binance | `binance` | [`binance`](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) |
| Bybit | `bybit` | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) |
| OKX | `okx` | [`okx-api`](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) |
| Bitget | `bitget` | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) |
| KuCoin | `kucoin` | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) |
| Gate.io | `gateio` | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | [docs.siebly.com/gateio/](https://docs.siebly.com/gateio/) |
| Coinbase | `coinbase` | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) |
| Kraken | `kraken` | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) |
| HTX | `htx` | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) |

Explore all SDKs at [siebly.io](https://siebly.io) and [siebly.com](https://siebly.com).

## Security guidance

This package uses public, read-only market data endpoints and requires no API keys or private keys.

If you extend this router with authenticated trading or account procedures:
- Always apply strict IP whitelists on centralised exchange API keys and grant only the minimum permissions needed for the required capabilities (for example, keep withdrawal permissions disabled).
- On Hyperliquid, use a dedicated approved API wallet with limited permissions rather than your main wallet private key.
- Keep secrets in environment variables or a secret manager, never in source files or browser bundles.

See [SECURITY.md](./SECURITY.md) for vulnerability reporting.

## Troubleshooting

- **Some venues fail in `tickers`**: Regional restrictions or temporary exchange maintenance can affect individual venues. `tickers` uses `Promise.allSettled` and returns partial results alongside an `errors` array so one venue never blocks the others.
- **SSE stream disconnects behind a reverse proxy**: Disable response buffering (for example `X-Accel-Buffering: no` in Nginx) and ensure proxy read timeouts allow long-lived SSE connections.
- **Node 20 EventSource**: Use `createCryptoMarketClient` from this package (which wires up the `eventsource` package) rather than relying on a global `EventSource`.

## Related projects

- [hono-crypto-market-api](https://github.com/harbourlark/hono-crypto-market-api) - Hono HTTP and SSE crypto market data API across 10 exchanges
- [hyperliquid-api-mcp](https://github.com/harbourlark/hyperliquid-api-mcp) - Model Context Protocol server for Hyperliquid
- [crypto-exchange-mcp-server](https://github.com/harbourlark/crypto-exchange-mcp-server) - Multi-exchange MCP server across all 10 active Siebly SDKs
- [hyperliquid-cli](https://github.com/harbourlark/hyperliquid-cli) - Fast Hyperliquid terminal CLI

## Licence

MIT. See [LICENSE](./LICENSE).
