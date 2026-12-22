import type {
  BookLevel,
  Candle,
  ExchangeId,
  ExchangeTicker,
  HyperliquidFundingSnapshot,
  NormalizedOrderBook,
} from "./types.js";

export type ImbalanceBias = "bid-heavy" | "ask-heavy" | "balanced";

export interface OrderBookImbalance {
  exchange: ExchangeId;
  symbol: string;
  levelsEvaluated: number;
  bidVolume: number;
  askVolume: number;
  bidNotional: number;
  askNotional: number;
  imbalanceRatio: number;
  notionalImbalanceRatio: number;
  bias: ImbalanceBias;
  midPrice: number;
  spreadBps: number;
}

export interface VenueDeviation {
  exchange: ExchangeId;
  midPrice: number;
  deviationFromMedianBps: number;
}

export interface CrossExchangeSpreadSummary {
  venueCount: number;
  bestBidVenue: { exchange: ExchangeId; price: number } | null;
  bestAskVenue: { exchange: ExchangeId; price: number } | null;
  crossSpreadBps: number | null;
  medianMidPrice: number | null;
  dispersionBps: number | null;
  venueDeviations: VenueDeviation[];
}

export interface CandleRangeSummary {
  count: number;
  open: number | null;
  close: number | null;
  high: number | null;
  low: number | null;
  changePct: number | null;
  totalVolume: number;
  vwap: number | null;
  realisedVolatilityBps: number | null;
}

export interface FundingExtremesSummary {
  count: number;
  highestPositive: HyperliquidFundingSnapshot[];
  mostNegative: HyperliquidFundingSnapshot[];
  meanAnnualisedPct: number | null;
  medianAnnualisedPct: number | null;
  totalOpenInterest: number;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function sumLevels(levels: readonly BookLevel[]): { volume: number; notional: number } {
  let volume = 0;
  let notional = 0;
  for (const level of levels) {
    if (!Number.isFinite(level.price) || !Number.isFinite(level.size) || level.price <= 0 || level.size <= 0) {
      continue;
    }
    volume += level.size;
    notional += level.price * level.size;
  }
  return { volume, notional };
}

/**
 * Computes top-of-book volume and notional imbalance across the top N levels.
 * Pure, zero-network helper suitable for server procedures, clients, or tests.
 */
export function computeOrderBookImbalance(
  book: Pick<NormalizedOrderBook, "exchange" | "symbol" | "bids" | "asks" | "midPrice" | "spreadBps">,
  levels = 10,
): OrderBookImbalance {
  const depth = Math.max(1, Math.floor(levels));
  const topBids = book.bids.slice(0, depth);
  const topAsks = book.asks.slice(0, depth);
  const bidTotals = sumLevels(topBids);
  const askTotals = sumLevels(topAsks);

  const totalVolume = bidTotals.volume + askTotals.volume;
  const totalNotional = bidTotals.notional + askTotals.notional;

  const imbalanceRatio =
    totalVolume > 0 ? roundTo((bidTotals.volume - askTotals.volume) / totalVolume, 6) : 0;
  const notionalImbalanceRatio =
    totalNotional > 0 ? roundTo((bidTotals.notional - askTotals.notional) / totalNotional, 6) : 0;

  let bias: ImbalanceBias = "balanced";
  if (imbalanceRatio > 0.1) bias = "bid-heavy";
  else if (imbalanceRatio < -0.1) bias = "ask-heavy";

  return {
    exchange: book.exchange,
    symbol: book.symbol,
    levelsEvaluated: Math.max(topBids.length, topAsks.length),
    bidVolume: roundTo(bidTotals.volume, 8),
    askVolume: roundTo(askTotals.volume, 8),
    bidNotional: roundTo(bidTotals.notional, 2),
    askNotional: roundTo(askTotals.notional, 2),
    imbalanceRatio,
    notionalImbalanceRatio,
    bias,
    midPrice: book.midPrice,
    spreadBps: book.spreadBps,
  };
}

/**
 * Summarises cross-exchange bid/ask spread, median mid price, dispersion,
 * and per-venue deviations in basis points.
 */
export function summariseCrossExchangeSpread(
  tickers: readonly ExchangeTicker[],
): CrossExchangeSpreadSummary {
  const valid = tickers.filter(
    (t) =>
      Number.isFinite(t.bestBid) &&
      Number.isFinite(t.bestAsk) &&
      Number.isFinite(t.midPrice) &&
      t.bestBid > 0 &&
      t.bestAsk > 0 &&
      t.midPrice > 0,
  );

  if (valid.length === 0) {
    return {
      venueCount: 0,
      bestBidVenue: null,
      bestAskVenue: null,
      crossSpreadBps: null,
      medianMidPrice: null,
      dispersionBps: null,
      venueDeviations: [],
    };
  }

  let bestBid = valid[0]!;
  let bestAsk = valid[0]!;
  let minMid = valid[0]!.midPrice;
  let maxMid = valid[0]!.midPrice;

  for (const ticker of valid) {
    if (ticker.bestBid > bestBid.bestBid) bestBid = ticker;
    if (ticker.bestAsk < bestAsk.bestAsk) bestAsk = ticker;
    if (ticker.midPrice < minMid) minMid = ticker.midPrice;
    if (ticker.midPrice > maxMid) maxMid = ticker.midPrice;
  }

  const medianMidPrice = computeMedian(valid.map((t) => t.midPrice));
  const crossMid = (bestBid.bestBid + bestAsk.bestAsk) / 2;
  const crossSpreadBps =
    crossMid > 0 ? roundTo(((bestBid.bestBid - bestAsk.bestAsk) / crossMid) * 10_000, 4) : null;
  const dispersionBps =
    medianMidPrice && medianMidPrice > 0
      ? roundTo(((maxMid - minMid) / medianMidPrice) * 10_000, 4)
      : null;

  const venueDeviations: VenueDeviation[] = valid
    .map((t) => ({
      exchange: t.exchange,
      midPrice: t.midPrice,
      deviationFromMedianBps:
        medianMidPrice && medianMidPrice > 0
          ? roundTo(((t.midPrice - medianMidPrice) / medianMidPrice) * 10_000, 4)
          : 0,
    }))
    .sort((a, b) => Math.abs(b.deviationFromMedianBps) - Math.abs(a.deviationFromMedianBps));

  return {
    venueCount: valid.length,
    bestBidVenue: { exchange: bestBid.exchange, price: bestBid.bestBid },
    bestAskVenue: { exchange: bestAsk.exchange, price: bestAsk.bestAsk },
    crossSpreadBps,
    medianMidPrice: medianMidPrice !== null ? roundTo(medianMidPrice, 6) : null,
    dispersionBps,
    venueDeviations,
  };
}

/**
 * Summarises an ordered series of OHLCV candles: range, return %, volume,
 * typical-price VWAP, and realised log-return volatility in basis points.
 */
export function summariseCandles(candles: readonly Candle[]): CandleRangeSummary {
  if (candles.length === 0) {
    return {
      count: 0,
      open: null,
      close: null,
      high: null,
      low: null,
      changePct: null,
      totalVolume: 0,
      vwap: null,
      realisedVolatilityBps: null,
    };
  }

  const ordered = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;

  let high = first.high;
  let low = first.low;
  let totalVolume = 0;
  let vwapNumerator = 0;

  for (const c of ordered) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
    if (Number.isFinite(c.volume) && c.volume > 0) {
      const typicalPrice = (c.high + c.low + c.close) / 3;
      totalVolume += c.volume;
      vwapNumerator += typicalPrice * c.volume;
    }
  }

  const changePct = first.open > 0 ? roundTo(((last.close - first.open) / first.open) * 100, 4) : null;
  const vwap = totalVolume > 0 ? roundTo(vwapNumerator / totalVolume, 6) : null;

  let realisedVolatilityBps: number | null = null;
  if (ordered.length >= 2) {
    const returns: number[] = [];
    for (let i = 1; i < ordered.length; i += 1) {
      const prev = ordered[i - 1]!.close;
      const curr = ordered[i]!.close;
      if (prev > 0 && curr > 0) {
        returns.push(Math.log(curr / prev));
      }
    }
    if (returns.length >= 2) {
      const mean = returns.reduce((acc, r) => acc + r, 0) / returns.length;
      const variance =
        returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (returns.length - 1);
      realisedVolatilityBps = roundTo(Math.sqrt(variance) * 10_000, 4);
    } else if (returns.length === 1) {
      realisedVolatilityBps = roundTo(Math.abs(returns[0]!) * 10_000, 4);
    }
  }

  return {
    count: ordered.length,
    open: first.open,
    close: last.close,
    high,
    low,
    changePct,
    totalVolume: roundTo(totalVolume, 6),
    vwap,
    realisedVolatilityBps,
  };
}

/**
 * Ranks Hyperliquid perpetual funding snapshots by highest positive and most
 * negative annualised funding rate alongside aggregate open interest.
 */
export function rankHyperliquidFundingExtremes(
  snapshots: readonly HyperliquidFundingSnapshot[],
  topN = 5,
): FundingExtremesSummary {
  const limit = Math.max(1, Math.floor(topN));
  if (snapshots.length === 0) {
    return {
      count: 0,
      highestPositive: [],
      mostNegative: [],
      meanAnnualisedPct: null,
      medianAnnualisedPct: null,
      totalOpenInterest: 0,
    };
  }

  const byRateDesc = [...snapshots].sort(
    (a, b) => b.fundingRateAnnualisedPct - a.fundingRateAnnualisedPct,
  );
  const byRateAsc = [...snapshots].sort(
    (a, b) => a.fundingRateAnnualisedPct - b.fundingRateAnnualisedPct,
  );

  const highestPositive = byRateDesc.filter((s) => s.fundingRateAnnualisedPct > 0).slice(0, limit);
  const mostNegative = byRateAsc.filter((s) => s.fundingRateAnnualisedPct < 0).slice(0, limit);

  const rates = snapshots.map((s) => s.fundingRateAnnualisedPct);
  const mean = rates.reduce((acc, r) => acc + r, 0) / rates.length;
  const median = computeMedian(rates);
  const totalOpenInterest = snapshots.reduce(
    (acc, s) => acc + (Number.isFinite(s.openInterest) && s.openInterest > 0 ? s.openInterest : 0),
    0,
  );

  return {
    count: snapshots.length,
    highestPositive,
    mostNegative,
    meanAnnualisedPct: roundTo(mean, 4),
    medianAnnualisedPct: median !== null ? roundTo(median, 4) : null,
    totalOpenInterest: roundTo(totalOpenInterest, 4),
  };
}
