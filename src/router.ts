import { initTRPC, TRPCError, tracked } from "@trpc/server";
import { z } from "zod";
import {
  WebsocketClient,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from "@siebly/hyperliquid-api";
import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
} from "./analytics.js";
import {
  EXCHANGE_METADATA,
  fetchExchangeOrderBook,
  fetchExchangeTicker,
  fetchHyperliquidFunding,
  fetchMultiExchangeTickers,
  normaliseBaseAsset,
} from "./orderbook.js";
import { fetchExchangeCandles } from "./candles.js";
import { ALL_EXCHANGES, CANDLE_INTERVALS, type MarketApiOptions } from "./types.js";

export interface CryptoMarketContext {
  testnet: boolean;
}

const t = initTRPC.context<CryptoMarketContext>().create();

const ASSET_PATTERN = /^[A-Za-z0-9]{1,20}$/;

const exchangeSchema = z.enum(ALL_EXCHANGES);
const intervalSchema = z.enum(CANDLE_INTERVALS);

const baseSchema = z
  .string()
  .trim()
  .min(1, "Base asset cannot be empty")
  .max(24, "Base asset is too long")
  .transform((v) => {
    const stripped = v
      .toUpperCase()
      .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, "");
    return stripped;
  })
  .refine((v) => ASSET_PATTERN.test(v), {
    message: "Base asset must be 1 to 20 alphanumeric characters (e.g. BTC, ETH, SOL)",
  })
  .transform((v) => normaliseBaseAsset(v));

const quoteSchema = z
  .string()
  .trim()
  .min(1, "Quote asset cannot be empty")
  .max(10, "Quote asset is too long")
  .default("USDT")
  .transform((v) => v.toUpperCase())
  .refine((v) => ASSET_PATTERN.test(v), {
    message: "Quote asset must be alphanumeric (e.g. USDT, USDC, USD)",
  });

const silentWsLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: (...params: unknown[]) => {
    console.error(...params);
  },
};

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface StreamL2BookEvent {
  type: "l2Book";
  coin: string;
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  bids: { price: number; size: number }[];
  asks: { price: number; size: number }[];
  timestampMs: number;
}

export interface StreamAssetCtxEvent {
  type: "activeAssetCtx";
  coin: string;
  markPrice: number;
  midPrice: number | null;
  oraclePrice: number;
  fundingRate1h: number;
  openInterest: number;
  dayNotionalVolumeUsd: number;
  timestampMs: number;
}

export type HyperliquidStreamEvent = StreamL2BookEvent | StreamAssetCtxEvent;

function toStreamEvent(msg: WebsocketMessageEvent): HyperliquidStreamEvent | null {
  if (msg.channel === "l2Book") {
    const [rawBids, rawAsks] = msg.data.levels;
    const bids = rawBids.slice(0, 10).map((l) => ({ price: Number(l.px), size: Number(l.sz) }));
    const asks = rawAsks.slice(0, 10).map((l) => ({ price: Number(l.px), size: Number(l.sz) }));
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    return {
      type: "l2Book",
      coin: msg.data.coin,
      bestBid,
      bestAsk,
      midPrice: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null,
      bids,
      asks,
      timestampMs: msg.data.time,
    };
  }
  if (msg.channel === "activeAssetCtx") {
    const { ctx } = msg.data;
    return {
      type: "activeAssetCtx",
      coin: msg.data.coin,
      markPrice: Number(ctx.markPx),
      midPrice: ctx.midPx ? Number(ctx.midPx) : null,
      oraclePrice: Number(ctx.oraclePx),
      fundingRate1h: Number(ctx.funding),
      openInterest: Number(ctx.openInterest),
      dayNotionalVolumeUsd: Number(ctx.dayNtlVlm),
      timestampMs: Date.now(),
    };
  }
  return null;
}

const analyticsRouter = t.router({
  imbalance: t.procedure
    .input(
      z.object({
        exchange: exchangeSchema.default("hyperliquid"),
        base: baseSchema,
        depth: z.number().int().min(1).max(100).default(20),
        levels: z.number().int().min(1).max(100).default(10),
      }),
    )
    .query(async ({ input, ctx }) => {
      const book = await fetchExchangeOrderBook(input.exchange, input.base, input.depth, ctx.testnet);
      const imbalance = computeOrderBookImbalance(book, input.levels);
      return { book, imbalance };
    }),

  spread: t.procedure
    .input(
      z.object({
        base: baseSchema,
        exchanges: z
          .array(exchangeSchema)
          .min(1)
          .transform((list) => Array.from(new Set(list)))
          .optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      const summary = await fetchMultiExchangeTickers(
        input.base,
        input.exchanges ?? ALL_EXCHANGES,
        ctx.testnet,
      );
      const spread = summariseCrossExchangeSpread(summary.tickers);
      return { summary, spread };
    }),

  candles: t.procedure
    .input(
      z.object({
        exchange: exchangeSchema.default("hyperliquid"),
        base: baseSchema,
        quote: quoteSchema,
        interval: intervalSchema.default("1h"),
        limit: z.number().int().min(2).max(500).default(24),
      }),
    )
    .query(async ({ input, ctx }) => {
      const candles = await fetchExchangeCandles({
        exchange: input.exchange,
        symbol: input.base,
        quote: input.quote,
        interval: input.interval,
        limit: input.limit,
        testnet: ctx.testnet,
      });
      const summary = summariseCandles(candles);
      return {
        exchange: input.exchange,
        symbol: input.base,
        interval: input.interval,
        count: candles.length,
        summary,
        candles,
      };
    }),

  fundingExtremes: t.procedure
    .input(
      z
        .object({
          coins: z
            .array(baseSchema)
            .min(1)
            .transform((list) => Array.from(new Set(list)))
            .optional(),
          limit: z.number().int().min(1).max(100).default(25),
          topN: z.number().int().min(1).max(20).default(5),
        })
        .default({}),
    )
    .query(async ({ input, ctx }) => {
      const snapshots = await fetchHyperliquidFunding(input.coins, input.limit, ctx.testnet);
      const extremes = rankHyperliquidFundingExtremes(snapshots, input.topN);
      return { exchange: "hyperliquid" as const, testnet: ctx.testnet, count: snapshots.length, extremes };
    }),
});

export const cryptoMarketRouter = t.router({
  health: t.procedure.query(({ ctx }) => ({
    status: "ok" as const,
    timestamp: new Date().toISOString(),
    testnet: ctx.testnet,
    exchanges: [...ALL_EXCHANGES],
  })),

  exchanges: t.procedure.query(() => ({
    count: EXCHANGE_METADATA.length,
    exchanges: EXCHANGE_METADATA,
  })),

  ticker: t.procedure
    .input(z.object({ exchange: exchangeSchema.default("hyperliquid"), base: baseSchema, quote: quoteSchema }))
    .query(async ({ input, ctx }) => {
      const ticker = await fetchExchangeTicker(input.exchange, input.base, ctx.testnet);
      return { ...ticker, requestedQuote: input.quote };
    }),

  tickers: t.procedure
    .input(
      z.object({
        base: baseSchema,
        exchanges: z
          .array(exchangeSchema)
          .min(1)
          .transform((list) => Array.from(new Set(list)))
          .optional(),
      }),
    )
    .query(({ input, ctx }) =>
      fetchMultiExchangeTickers(input.base, input.exchanges ?? ALL_EXCHANGES, ctx.testnet),
    ),

  orderbook: t.procedure
    .input(
      z.object({
        exchange: exchangeSchema.default("hyperliquid"),
        base: baseSchema,
        depth: z.number().int().min(1).max(100).default(20),
      }),
    )
    .query(async ({ input, ctx }) => {
      const book = await fetchExchangeOrderBook(input.exchange, input.base, input.depth, ctx.testnet);
      const bestBid = book.bids[0]?.price;
      const bestAsk = book.asks[0]?.price;
      const midPrice = bestBid !== undefined && bestAsk !== undefined ? (bestBid + bestAsk) / 2 : null;
      const spreadBps =
        midPrice !== null && bestBid !== undefined && bestAsk !== undefined && midPrice > 0
          ? ((bestAsk - bestBid) / midPrice) * 10_000
          : null;
      return { ...book, midPrice, spreadBps };
    }),

  candles: t.procedure
    .input(
      z.object({
        exchange: exchangeSchema.default("hyperliquid"),
        base: baseSchema,
        quote: quoteSchema,
        interval: intervalSchema.default("1h"),
        limit: z.number().int().min(1).max(500).default(24),
      }),
    )
    .query(async ({ input, ctx }) => {
      const candles = await fetchExchangeCandles({
        exchange: input.exchange,
        symbol: input.base,
        quote: input.quote,
        interval: input.interval,
        limit: input.limit,
        testnet: ctx.testnet,
      });
      return { exchange: input.exchange, symbol: input.base, interval: input.interval, count: candles.length, candles };
    }),

  hyperliquidFunding: t.procedure
    .input(
      z
        .object({
          coins: z
            .array(baseSchema)
            .min(1)
            .transform((list) => Array.from(new Set(list)))
            .optional(),
          limit: z.number().int().min(1).max(100).default(15),
        })
        .default({}),
    )
    .query(async ({ input, ctx }) => {
      const snapshots = await fetchHyperliquidFunding(input.coins, input.limit, ctx.testnet);
      return { exchange: "hyperliquid" as const, testnet: ctx.testnet, count: snapshots.length, snapshots };
    }),

  analytics: analyticsRouter,

  hyperliquidStream: t.procedure
    .input(z.object({ coin: baseSchema }))
    .subscription(async function* ({ input, ctx, signal }) {
      const queue: HyperliquidStreamEvent[] = [];
      let wake: (() => void) | null = null;
      let failure: Error | null = null;
      let closed = false;
      const notify = () => {
        const fn = wake;
        wake = null;
        fn?.();
      };

      const wsClient = new WebsocketClient(
        { testnet: ctx.testnet, connectionTimeout: 10_000, pongTimeout: 5_000 },
        silentWsLogger,
      );
      const cleanup = () => {
        if (closed) return;
        closed = true;
        signal?.removeEventListener("abort", onAbort);
        try {
          wsClient.closeAll();
        } catch {
          // Ignore teardown errors if the socket is already closed.
        }
      };

      wsClient.on("message", (msg: WebsocketMessageEvent) => {
        const event = toStreamEvent(msg);
        if (event) {
          queue.push(event);
          if (queue.length > 500) queue.shift();
          notify();
        }
      });
      wsClient.on("exception", (err: unknown) => {
        failure = new Error(formatError(err));
        notify();
      });
      const onAbort = () => notify();
      signal?.addEventListener("abort", onAbort);

      let seq = 0;
      try {
        await wsClient.subscribe([
          { type: "l2Book", coin: input.coin, fast: true },
          { type: "activeAssetCtx", coin: input.coin },
        ]);
        while (!signal?.aborted) {
          const next = queue.shift();
          if (next) {
            yield tracked(String(++seq), next);
            continue;
          }
          if (failure) {
            throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: formatError(failure) });
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        cleanup();
      }
    }),
});

export type CryptoMarketRouter = typeof cryptoMarketRouter;

export function createContextFactory(options: MarketApiOptions = {}) {
  const testnet = options.testnet ?? false;
  return (): CryptoMarketContext => ({ testnet });
}
