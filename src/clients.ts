import { RestClient as HyperliquidClient } from "@siebly/hyperliquid-api";
import { MainClient as BinanceClient } from "binance";
import { RestClientV5 as BybitClient } from "bybit-api";
import { RestClient as OkxClient } from "okx-api";
import { RestClientV2 as BitgetClient } from "bitget-api";
import { SpotClient as KucoinSpotClient } from "kucoin-api";
import { RestClient as GateClient } from "gateio-api";
import { CBAdvancedTradeClient as CoinbaseClient } from "coinbase-api";
import { SpotClient as KrakenSpotClient } from "@siebly/kraken-api";
import {
  FuturesClient as HtxFuturesClient,
  SpotClient as HtxSpotClient,
} from "@siebly/htx-api";
import type { ExchangeId } from "./types.js";

export interface PublicClientMap {
  hyperliquid: HyperliquidClient;
  binance: BinanceClient;
  bybit: BybitClient;
  okx: OkxClient;
  bitget: BitgetClient;
  kucoin: KucoinSpotClient;
  gateio: GateClient;
  coinbase: CoinbaseClient;
  kraken: KrakenSpotClient;
  htx: HtxSpotClient;
}

const publicClients = new Map<string, PublicClientMap[ExchangeId]>();
let htxFuturesClient: HtxFuturesClient | null = null;

function createPublicClient<E extends ExchangeId>(
  exchange: E,
  testnet: boolean,
): PublicClientMap[E] {
  switch (exchange) {
    case "hyperliquid":
      return new HyperliquidClient({ testnet }) as PublicClientMap[E];
    case "binance":
      return new BinanceClient() as PublicClientMap[E];
    case "bybit":
      return new BybitClient() as PublicClientMap[E];
    case "okx":
      return new OkxClient() as PublicClientMap[E];
    case "bitget":
      return new BitgetClient() as PublicClientMap[E];
    case "kucoin":
      return new KucoinSpotClient() as PublicClientMap[E];
    case "gateio":
      return new GateClient() as PublicClientMap[E];
    case "coinbase":
      return new CoinbaseClient() as PublicClientMap[E];
    case "kraken":
      return new KrakenSpotClient() as PublicClientMap[E];
    case "htx":
      return new HtxSpotClient() as PublicClientMap[E];
  }
}

/**
 * Lazily creates and caches a read-only Siebly REST client per exchange (and
 * Hyperliquid network) so HTTP connections are reused across tRPC procedures.
 */
export function getPublicClient<E extends ExchangeId>(
  exchange: E,
  testnet = false,
): PublicClientMap[E] {
  const key = exchange === "hyperliquid" ? `${exchange}:${testnet ? "testnet" : "mainnet"}` : exchange;
  const cached = publicClients.get(key);
  if (cached) {
    return cached as PublicClientMap[E];
  }
  const client = createPublicClient(exchange, testnet);
  publicClients.set(key, client);
  return client;
}

/**
 * Lazily creates and caches the read-only HTX linear-swap futures client used
 * for candlestick queries.
 */
export function getHtxFuturesClient(): HtxFuturesClient {
  if (!htxFuturesClient) {
    htxFuturesClient = new HtxFuturesClient();
  }
  return htxFuturesClient;
}

/** Clears all cached read-only Siebly REST clients. */
export function clearClientCache(): void {
  publicClients.clear();
  htxFuturesClient = null;
}
