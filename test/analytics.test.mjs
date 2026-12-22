import test from "node:test";
import assert from "node:assert/strict";
import {
  computeOrderBookImbalance,
  summariseCrossExchangeSpread,
  summariseCandles,
  rankHyperliquidFundingExtremes,
} from "../dist/analytics.js";
import { cryptoMarketRouter } from "../dist/router.js";

test("computeOrderBookImbalance detects bid-heavy and ask-heavy books", () => {
  const bidHeavy = computeOrderBookImbalance(
    {
      exchange: "hyperliquid",
      symbol: "BTC",
      midPrice: 100_000,
      spreadBps: 1.0,
      bids: [
        { price: 99_995, size: 8 },
        { price: 99_990, size: 6 },
      ],
      asks: [
        { price: 100_005, size: 2 },
        { price: 100_010, size: 2 },
      ],
    },
    2,
  );
  assert.equal(bidHeavy.levelsEvaluated, 2);
  assert.equal(bidHeavy.bidVolume, 14);
  assert.equal(bidHeavy.askVolume, 4);
  assert.equal(bidHeavy.bias, "bid-heavy");
  assert.ok(bidHeavy.imbalanceRatio > 0.5);

  const balanced = computeOrderBookImbalance(
    {
      exchange: "binance",
      symbol: "ETH",
      midPrice: 3000,
      spreadBps: 0.5,
      bids: [{ price: 2999.5, size: 10 }],
      asks: [{ price: 3000.5, size: 10 }],
    },
    5,
  );
  assert.equal(balanced.bias, "balanced");
  assert.equal(balanced.imbalanceRatio, 0);
});

test("summariseCrossExchangeSpread computes best venues, median, and deviations", () => {
  const summary = summariseCrossExchangeSpread([
    {
      exchange: "hyperliquid",
      market: "BTC",
      symbol: "BTC",
      bestBid: 100_020,
      bestAsk: 100_030,
      midPrice: 100_025,
      spreadBps: 1,
      latencyMs: 30,
      timestampMs: 1,
    },
    {
      exchange: "binance",
      market: "BTCUSDT",
      symbol: "BTC",
      bestBid: 100_000,
      bestAsk: 100_010,
      midPrice: 100_005,
      spreadBps: 1,
      latencyMs: 40,
      timestampMs: 1,
    },
    {
      exchange: "okx",
      market: "BTC-USDT",
      symbol: "BTC",
      bestBid: 99_990,
      bestAsk: 100_000,
      midPrice: 99_995,
      spreadBps: 1,
      latencyMs: 45,
      timestampMs: 1,
    },
  ]);

  assert.equal(summary.venueCount, 3);
  assert.equal(summary.bestBidVenue?.exchange, "hyperliquid");
  assert.equal(summary.bestAskVenue?.exchange, "okx");
  assert.equal(summary.medianMidPrice, 100_005);
  assert.ok(summary.crossSpreadBps !== null && summary.crossSpreadBps > 0);
  assert.ok(summary.dispersionBps !== null && summary.dispersionBps > 0);
  assert.equal(summary.venueDeviations.length, 3);
});

test("summariseCrossExchangeSpread handles empty input cleanly", () => {
  const empty = summariseCrossExchangeSpread([]);
  assert.equal(empty.venueCount, 0);
  assert.equal(empty.bestBidVenue, null);
  assert.equal(empty.medianMidPrice, null);
  assert.deepEqual(empty.venueDeviations, []);
});

test("summariseCandles computes range, return %, VWAP, and realised volatility", () => {
  const result = summariseCandles([
    {
      exchange: "hyperliquid",
      symbol: "BTC",
      interval: "1h",
      timestamp: 2000,
      isoTime: "2026-12-21T02:00:00.000Z",
      open: 102,
      high: 106,
      low: 101,
      close: 105,
      volume: 20,
    },
    {
      exchange: "hyperliquid",
      symbol: "BTC",
      interval: "1h",
      timestamp: 1000,
      isoTime: "2026-12-21T01:00:00.000Z",
      open: 100,
      high: 103,
      low: 99,
      close: 102,
      volume: 10,
    },
    {
      exchange: "hyperliquid",
      symbol: "BTC",
      interval: "1h",
      timestamp: 3000,
      isoTime: "2026-12-21T03:00:00.000Z",
      open: 105,
      high: 112,
      low: 104,
      close: 110,
      volume: 30,
    },
  ]);

  assert.equal(result.count, 3);
  assert.equal(result.open, 100);
  assert.equal(result.close, 110);
  assert.equal(result.high, 112);
  assert.equal(result.low, 99);
  assert.equal(result.changePct, 10);
  assert.equal(result.totalVolume, 60);
  assert.ok(result.vwap !== null && result.vwap > 100 && result.vwap < 112);
  assert.ok(result.realisedVolatilityBps !== null && result.realisedVolatilityBps > 0);
});

test("rankHyperliquidFundingExtremes separates positive and negative funding extremes", () => {
  const ranked = rankHyperliquidFundingExtremes(
    [
      { coin: "BTC", midPrice: 100000, markPrice: 100000, oraclePrice: 99990, fundingRate1h: 0.0001, fundingRateAnnualisedPct: 87.6, openInterest: 5000, dayNotionalVolumeUsd: 1e9 },
      { coin: "ETH", midPrice: 3000, markPrice: 3000, oraclePrice: 3001, fundingRate1h: -0.00005, fundingRateAnnualisedPct: -43.8, openInterest: 2000, dayNotionalVolumeUsd: 5e8 },
      { coin: "SOL", midPrice: 150, markPrice: 150, oraclePrice: 149.9, fundingRate1h: 0.0002, fundingRateAnnualisedPct: 175.2, openInterest: 1000, dayNotionalVolumeUsd: 2e8 },
      { coin: "ARB", midPrice: 1, markPrice: 1, oraclePrice: 1.001, fundingRate1h: -0.0001, fundingRateAnnualisedPct: -87.6, openInterest: 500, dayNotionalVolumeUsd: 1e7 },
    ],
    2,
  );

  assert.equal(ranked.count, 4);
  assert.deepEqual(ranked.highestPositive.map((s) => s.coin), ["SOL", "BTC"]);
  assert.deepEqual(ranked.mostNegative.map((s) => s.coin), ["ARB", "ETH"]);
  assert.equal(ranked.totalOpenInterest, 8500);
  assert.equal(ranked.meanAnnualisedPct, 32.85);
});

test("cryptoMarketRouter caller exposes health, all 10 exchanges, and Zod validation", async () => {
  const caller = cryptoMarketRouter.createCaller({ testnet: false });
  const health = await caller.health();
  assert.equal(health.status, "ok");
  assert.equal(health.exchanges.length, 10);

  const ex = await caller.exchanges();
  assert.equal(ex.count, 10);
  const sdks = new Set(ex.exchanges.map((e) => e.sdk));
  for (const requiredSdk of [
    "@siebly/hyperliquid-api",
    "binance",
    "bybit-api",
    "okx-api",
    "bitget-api",
    "kucoin-api",
    "gateio-api",
    "coinbase-api",
    "@siebly/kraken-api",
    "@siebly/htx-api",
  ]) {
    assert.ok(sdks.has(requiredSdk), `missing SDK ${requiredSdk}`);
  }

  await assert.rejects(
    () => caller.analytics.imbalance({ exchange: "hyperliquid", base: "   " }),
    (err) => err?.code === "BAD_REQUEST",
  );
});
