# trpc-crypto-market-api

Typed [tRPC v11](https://trpc.io) crypto market data API for Node.js and TypeScript, with live Hyperliquid WebSocket updates delivered as native tRPC SSE subscriptions.

It covers 10 exchanges: Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX. No API keys are required for market data. Every exchange request goes through its typed TypeScript SDK from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com)), so the repo contains no hand-rolled exchange REST clients and no hardcoded exchange URLs.

## Features

- One `cryptoMarketRouter` with end-to-end types via `export type CryptoMarketRouter`
- Standalone server through `@trpc/server/adapters/standalone`, with no extra web framework
- Typed client with `splitLink`, `httpBatchLink` (queries) and `httpSubscriptionLink` (SSE subscriptions)
- Cross-exchange ticker comparison in parallel, with best bid and best ask venue
- Normalised L2 order books with mid price and spread in basis points
- OHLCV candles on all 10 exchanges
- Hyperliquid predicted funding rates and perp market contexts
- `hyperliquidStream` subscription: an `async function*` generator streaming live `l2Book` and `activeAssetCtx` updates from the `@siebly/hyperliquid-api` `WebsocketClient`, closing the socket cleanly when the client unsubscribes
- Input validation with zod, strict TypeScript, Node 20 and 22

## Quick start

```bash
git clone https://github.com/harbourlark/trpc-crypto-market-api.git
cd trpc-crypto-market-api
npm install
npm run build
npm start          # listens on http://127.0.0.1:3000
npm run smoke      # live check of every procedure on an ephemeral port
```

Environment variables: `PORT` (default 3000), `HOST` (default 127.0.0.1), `HYPERLIQUID_TESTNET=true`, `LOG_REQUESTS=true`.

## Procedures

| Procedure | Type | Input |
| --- | --- | --- |
| `health` | query | none |
| `exchanges` | query | none |
| `ticker` | query | `{ exchange, base, quote? }` |
| `tickers` | query | `{ base, exchanges? }` |
| `orderbook` | query | `{ exchange, base, depth? }` |
| `candles` | query | `{ exchange, base, quote?, interval?, limit? }` |
| `hyperliquidFunding` | query | `{ coins?, limit? }` |
| `hyperliquidStream` | subscription | `{ coin }` |

## Client usage

```ts
import { createCryptoMarketClient } from "trpc-crypto-market-api/client";

const client = createCryptoMarketClient("http://127.0.0.1:3000");

const summary = await client.tickers.query({ base: "BTC" });
console.log(summary.succeeded, summary.bestBidVenue, summary.bestAskVenue);

const book = await client.orderbook.query({ exchange: "hyperliquid", base: "ETH", depth: 20 });
console.log(book.midPrice, book.spreadBps);

const sub = client.hyperliquidStream.subscribe(
  { coin: "BTC" },
  {
    onData: ({ data }) => {
      if (data.type === "l2Book") console.log("mid", data.midPrice);
      else console.log("funding 1h", data.fundingRate1h);
    },
  },
);

// later
sub.unsubscribe();
```

The client passes the `eventsource` package to `httpSubscriptionLink`, so subscriptions work on Node 20, which has no global `EventSource`. In a browser you can use the same router type with the native `EventSource`.

## Mount the router in your own server

```ts
import { createHTTPServer } from "@trpc/server/adapters/standalone";
import { cryptoMarketRouter, createContextFactory } from "trpc-crypto-market-api";

createHTTPServer({
  router: cryptoMarketRouter,
  createContext: createContextFactory({ testnet: false }),
}).listen(4000);
```

Any tRPC v11 adapter (Fastify, Express, Next.js, fetch) works the same way.

## Exchanges and SDKs

All 10 active [Siebly](https://siebly.io) TypeScript exchange SDKs are used (full docs at [docs.siebly.com](https://docs.siebly.com/), Hyperliquid docs at [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)):

| Exchange | Market format | SDK | Source |
| --- | --- | --- | --- |
| Hyperliquid | `BTC-PERP` | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `BTCUSDT` | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `BTCUSDT` | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `BTC-USDT` | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `BTCUSDT` | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `BTC-USDT` | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `BTC_USDT` | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `BTC-USD` | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `XBTUSD` | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `btcusdt` | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

More SDK guides and examples: [siebly.com](https://siebly.com) and [docs.siebly.com](https://docs.siebly.com/).

## API key security

This API serves public market data and needs no API keys. If you extend it with private account or order procedures, protect centralised exchange API keys with strict IP whitelists and grant only the minimum permissions needed for the capabilities you use. On Hyperliquid, use a dedicated API wallet (agent wallet) rather than your main wallet private key, and keep all secrets in environment variables, never in source control.

## Licence

MIT
