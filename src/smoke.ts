import { TRPCClientError } from "@trpc/client";
import { clearClientCache, getHtxFuturesClient, getPublicClient } from "./clients.js";
import { startServer } from "./server.js";
import { createCryptoMarketClient } from "./client.js";

const running = await startServer(0);
const client = createCryptoMarketClient(running.url);
let failed = 0;
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
};

async function expectBadRequest(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    check(name, false, "expected BAD_REQUEST but call succeeded");
  } catch (err) {
    const isBadRequest = err instanceof TRPCClientError && err.data?.code === "BAD_REQUEST";
    check(name, isBadRequest, isBadRequest ? "rejected with BAD_REQUEST" : `unexpected error: ${String(err)}`);
  }
}

try {
  // 1. Client cache reuse and reset
  clearClientCache();
  const hl1 = getPublicClient("hyperliquid", false);
  const hl2 = getPublicClient("hyperliquid", false);
  const hlTest = getPublicClient("hyperliquid", true);
  const htxF1 = getHtxFuturesClient();
  const htxF2 = getHtxFuturesClient();
  clearClientCache();
  const hl3 = getPublicClient("hyperliquid", false);
  check(
    "clientCache",
    hl1 === hl2 && hl1 !== hlTest && htxF1 === htxF2 && hl1 !== hl3,
    "lazy per-exchange reuse, testnet separation, and clearClientCache() verified",
  );

  // 2. Core procedures live against mainnet (zero API keys)
  const health = await client.health.query();
  check("health", health.status === "ok" && health.exchanges.length === 10, `${health.exchanges.length} exchanges`);

  const ex = await client.exchanges.query();
  check("exchanges", ex.count === 10, ex.exchanges.map((e) => e.sdk).join(", "));

  const ticker = await client.ticker.query({ exchange: "binance", base: "BTC" });
  check("ticker", ticker.bestBid > 0, `binance BTC bid ${ticker.bestBid} ask ${ticker.bestAsk}`);

  const tickers = await client.tickers.query({ base: "BTC" });
  check(
    "tickers",
    tickers.tickers.length >= 8,
    `${tickers.tickers.length}/10 ok; failures: ${tickers.errors.map((f) => f.exchange + " (" + f.message + ")").join("; ") || "none"}`,
  );

  const deduped = await client.tickers.query({
    base: "ETH",
    exchanges: ["hyperliquid", "binance", "hyperliquid"],
  });
  check(
    "tickersDedupe",
    deduped.requested === 2 && deduped.tickers.length === 2,
    `requested=${deduped.requested}, succeeded=${deduped.succeeded}`,
  );

  const book = await client.orderbook.query({ exchange: "hyperliquid", base: "ETH", depth: 10 });
  check("orderbook", book.bids.length > 0 && book.spreadBps !== null, `hyperliquid ETH mid ${book.midPrice} spreadBps ${book.spreadBps?.toFixed(3)}`);

  const candles = await client.candles.query({ exchange: "hyperliquid", base: "BTC", interval: "1h", limit: 24 });
  check("candles", candles.count > 0, `hyperliquid BTC 1h ${candles.count} candles`);

  const funding = await client.hyperliquidFunding.query({ coins: ["BTC", "ETH", "SOL", "BTC"] });
  check("hyperliquidFunding", funding.count === 3, funding.snapshots.map((s) => s.coin).join(", "));

  // 3. Typed analytics sub-router live against mainnet
  const imbalanceRes = await client.analytics.imbalance.query({
    exchange: "hyperliquid",
    base: "BTC",
    depth: 10,
    levels: 5,
  });
  check(
    "analytics.imbalance",
    imbalanceRes.imbalance.levelsEvaluated > 0 &&
      imbalanceRes.imbalance.imbalanceRatio >= -1 &&
      imbalanceRes.imbalance.imbalanceRatio <= 1,
    `bias=${imbalanceRes.imbalance.bias}, ratio=${imbalanceRes.imbalance.imbalanceRatio}`,
  );

  const spreadRes = await client.analytics.spread.query({
    base: "BTC",
    exchanges: ["hyperliquid", "binance", "bybit", "okx"],
  });
  check(
    "analytics.spread",
    spreadRes.spread.venueCount >= 3 && spreadRes.spread.medianMidPrice !== null,
    `venues=${spreadRes.spread.venueCount}, median=${spreadRes.spread.medianMidPrice}, dispersionBps=${spreadRes.spread.dispersionBps}`,
  );

  const candleSummaryRes = await client.analytics.candles.query({
    exchange: "hyperliquid",
    base: "ETH",
    interval: "1h",
    limit: 12,
  });
  check(
    "analytics.candles",
    candleSummaryRes.count >= 2 && candleSummaryRes.summary.vwap !== null,
    `count=${candleSummaryRes.count}, changePct=${candleSummaryRes.summary.changePct}, volBps=${candleSummaryRes.summary.realisedVolatilityBps}`,
  );

  const fundingExtremesRes = await client.analytics.fundingExtremes.query({
    limit: 20,
    topN: 3,
  });
  check(
    "analytics.fundingExtremes",
    fundingExtremesRes.count > 0 && fundingExtremesRes.extremes.meanAnnualisedPct !== null,
    `count=${fundingExtremesRes.count}, meanAnnualisedPct=${fundingExtremesRes.extremes.meanAnnualisedPct}`,
  );

  // 4. Input validation guardrails (BAD_REQUEST)
  await expectBadRequest("rejectBlankBase", () => client.ticker.query({ exchange: "hyperliquid", base: "   " }));
  await expectBadRequest("rejectInvalidSymbol", () => client.orderbook.query({ exchange: "hyperliquid", base: "---" }));
  await expectBadRequest("rejectUnknownExchange", () =>
    client.ticker.query({ exchange: "unknown-venue" as "hyperliquid", base: "BTC" }),
  );
  await expectBadRequest("rejectInvalidDepth", () =>
    client.orderbook.query({ exchange: "hyperliquid", base: "BTC", depth: 999 }),
  );

  // 5. Live Hyperliquid WebSocket SSE subscription
  const counts = { l2Book: 0, activeAssetCtx: 0 };
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.unsubscribe();
      reject(new Error("stream timeout"));
    }, 30_000);
    const sub = client.hyperliquidStream.subscribe(
      { coin: "BTC" },
      {
        onData: (frame) => {
          counts[frame.data.type]++;
          if (counts.l2Book >= 3 && counts.activeAssetCtx >= 1) {
            clearTimeout(timer);
            sub.unsubscribe();
            resolve();
          }
        },
        onError: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      },
    );
  });
  check("hyperliquidStream", true, `l2Book ${counts.l2Book}, activeAssetCtx ${counts.activeAssetCtx}, unsubscribed`);
} catch (err) {
  failed++;
  console.log("FAIL", err instanceof Error ? err.message : String(err));
} finally {
  await running.close();
  await running.close(); // Verify idempotent close()
}

console.log(failed === 0 ? "SMOKE OK" : `SMOKE FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
