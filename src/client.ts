import {
  createTRPCClient,
  httpBatchLink,
  httpSubscriptionLink,
  splitLink,
} from "@trpc/client";
import { EventSource } from "eventsource";
import type { CryptoMarketRouter } from "./router.js";

/**
 * Typed tRPC v11 client. Queries are batched over HTTP, subscriptions use SSE.
 * The "eventsource" package is used so Node 20 (which has no global EventSource) works too.
 */
export function createCryptoMarketClient(url: string) {
  return createTRPCClient<CryptoMarketRouter>({
    links: [
      splitLink({
        condition: (op) => op.type === "subscription",
        true: httpSubscriptionLink({ url, EventSource }),
        false: httpBatchLink({ url }),
      }),
    ],
  });
}

export type CryptoMarketClient = ReturnType<typeof createCryptoMarketClient>;
