#!/usr/bin/env node
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { createHTTPServer } from "@trpc/server/adapters/standalone";
import { cryptoMarketRouter, createContextFactory } from "./router.js";
import type { MarketApiOptions } from "./types.js";

export interface ServerOptions extends MarketApiOptions {
  host?: string;
}

export interface RunningMarketServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export async function startServer(port = 0, options: ServerOptions = {}): Promise<RunningMarketServer> {
  const createContext = createContextFactory(options);
  const server = createHTTPServer({
    router: cryptoMarketRouter,
    createContext,
    onError: options.enableLogger
      ? ({ path, error }) => console.error(`tRPC error on ${path ?? "unknown"}: ${error.message}`)
      : undefined,
    middleware: (req, res, next) => {
      if (options.enableLogger) console.log(`${req.method ?? "GET"} ${req.url ?? "/"}`);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "content-type, last-event-id");
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }
      next();
    },
  });

  const host = options.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const running = await startServer(port, {
    host: process.env.HOST ?? "127.0.0.1",
    testnet: process.env.HYPERLIQUID_TESTNET === "true",
    enableLogger: process.env.LOG_REQUESTS === "true",
  });
  console.log(`tRPC crypto market API listening on ${running.url}`);
}
