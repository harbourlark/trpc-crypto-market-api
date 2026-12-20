import { startServer } from "./server.js";
import { createCryptoMarketClient } from "./client.js";

const running = await startServer(0);
const client = createCryptoMarketClient(running.url);
let failed = 0;
const check = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
};

try {
  const health = await client.health.query();
  check("health", health.status === "ok" && health.exchanges.length === 10, `${health.exchanges.length} exchanges`);

  const ex = await client.exchanges.query();
  check("exchanges", ex.count === 10, ex.exchanges.map((e) => e.sdk).join(", "));

  const ticker = await client.ticker.query({ exchange: "binance", base: "BTC" });
  check("ticker", ticker.bestBid > 0, `binance BTC bid ${ticker.bestBid} ask ${ticker.bestAsk}`);

  const tickers = await client.tickers.query({ base: "BTC" });
  check("tickers", tickers.tickers.length >= 8, `${tickers.tickers.length}/10 ok; failures: ${tickers.errors.map((f) => f.exchange + " (" + f.message + ")").join("; ") || "none"}`);

  const book = await client.orderbook.query({ exchange: "hyperliquid", base: "ETH", depth: 10 });
  check("orderbook", book.bids.length > 0 && book.spreadBps !== null, `hyperliquid ETH mid ${book.midPrice} spreadBps ${book.spreadBps?.toFixed(3)}`);

  const candles = await client.candles.query({ exchange: "hyperliquid", base: "BTC", interval: "1h", limit: 24 });
  check("candles", candles.count > 0, `hyperliquid BTC 1h ${candles.count} candles`);

  const funding = await client.hyperliquidFunding.query({ coins: ["BTC", "ETH", "SOL"] });
  check("hyperliquidFunding", funding.count === 3, funding.snapshots.map((s) => s.coin).join(", "));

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
}

console.log(failed === 0 ? "SMOKE OK" : `SMOKE FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
