#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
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

function readPackageVersion(): string {
  try {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const parsed = JSON.parse(readFileSync(pkgUrl, "utf8")) as { version?: string };
    return parsed.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export async function startServer(port = 0, options: ServerOptions = {}): Promise<RunningMarketServer> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port: ${port}. Expected an integer between 0 and 65535.`);
  }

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

  let closePromise: Promise<void> | null = null;
  const close = () => {
    if (!closePromise) {
      closePromise = new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    return closePromise;
  };

  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    close,
  };
}

interface CliConfig {
  port: number;
  host: string;
  testnet: boolean;
  enableLogger: boolean;
  showHelp: boolean;
  showVersion: boolean;
}

function parsePort(raw: string, source: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${source} "${raw}": expected an integer between 0 and 65535.`);
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`Invalid ${source} "${raw}": expected an integer between 0 and 65535.`);
  }
  return value;
}

function parseCliArgs(argv: string[]): CliConfig {
  const config: CliConfig = {
    port: process.env.PORT !== undefined ? parsePort(process.env.PORT, "PORT") : 3000,
    host: process.env.HOST ?? "127.0.0.1",
    testnet: process.env.HYPERLIQUID_TESTNET === "true",
    enableLogger: process.env.LOG_REQUESTS === "true",
    showHelp: false,
    showVersion: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      config.showHelp = true;
    } else if (arg === "--version" || arg === "-v") {
      config.showVersion = true;
    } else if (arg === "--testnet") {
      config.testnet = true;
    } else if (arg === "--log") {
      config.enableLogger = true;
    } else if (arg === "--port" || arg === "-p") {
      const next = argv[i + 1];
      if (!next) throw new Error(`Missing value for ${arg}`);
      config.port = parsePort(next, arg);
      i += 1;
    } else if (arg.startsWith("--port=")) {
      config.port = parsePort(arg.slice("--port=".length), "--port");
    } else if (arg === "--host") {
      const next = argv[i + 1];
      if (!next || next.trim().length === 0) throw new Error("Missing value for --host");
      config.host = next.trim();
      i += 1;
    } else if (arg.startsWith("--host=")) {
      const value = arg.slice("--host=".length).trim();
      if (value.length === 0) throw new Error("Missing value for --host");
      config.host = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return config;
}

function printHelp(): void {
  console.log(`trpc-crypto-market-api v${readPackageVersion()}

Usage:
  trpc-crypto-market-api [options]

Options:
  -p, --port <number>   Port to listen on (default: PORT env or 3000)
      --host <address>  Host interface to bind (default: HOST env or 127.0.0.1)
      --testnet         Use Hyperliquid testnet for REST and SSE streams
      --log             Log incoming tRPC requests and errors
  -v, --version         Print version and exit
  -h, --help            Print this help message and exit`);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  let config: CliConfig;
  try {
    config = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }

  if (config.showVersion) {
    console.log(readPackageVersion());
    process.exit(0);
  }
  if (config.showHelp) {
    printHelp();
    process.exit(0);
  }

  const running = await startServer(config.port, {
    host: config.host,
    testnet: config.testnet,
    enableLogger: config.enableLogger,
  });
  console.log(`tRPC crypto market API listening on ${running.url}`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down...`);
    try {
      await running.close();
      process.exit(0);
    } catch (err) {
      console.error("Error during shutdown:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}
