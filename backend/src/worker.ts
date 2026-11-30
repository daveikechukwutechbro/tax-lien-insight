/**
 * Cloudflare Workers entry point for the Tax Lien Insight backend.
 *
 * Deploy: npx wrangler deploy   (from backend/, see DEPLOYMENT-cloudflare.md)
 * Secrets are injected as Workers secrets/vars — never committed here.
 */
import { createApp } from "./api/index.js";
import { createRequestPool, runWithPool } from "./db/pool.js";
import { logger } from "./shared/logger.js";

const app = createApp();

function endRequestPool(pool: Awaited<ReturnType<typeof createRequestPool>>): Promise<void> {
  return pool.end().catch((error: unknown) => {
    logger.warn("Request database pool shutdown failed", {
      errorCode: error instanceof Error ? error.name : "POOL_SHUTDOWN_ERROR",
    });
  });
}

interface ExecutionCtx {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionCtx): Promise<Response> {
    // Workers forbid reusing I/O objects (Neon's WebSocket connections) across
    // requests, so every request gets its own pool, closed once it is done.
    const pool = await createRequestPool();
    return runWithPool(pool, async () => {
      try {
        const res = await app.fetch(request);
        ctx.waitUntil(endRequestPool(pool));
        return res;
      } catch (err) {
        await endRequestPool(pool);
        throw err;
      }
    });
  },

};
