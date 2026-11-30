import { logger } from "../shared/logger.js";

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}

function getEdgeCache(): EdgeCache | undefined {
  return (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
}

function cacheKey(request: Request): Request {
  return new Request(new URL(request.url).toString(), { method: "GET" });
}

export async function cachePublicResponse(
  request: Request,
  createResponse: () => Promise<Response>,
  ttlSeconds: number,
): Promise<Response> {
  const cache = getEdgeCache();
  const key = cacheKey(request);

  if (cache) {
    try {
      const cached = await cache.match(key);
      if (cached) return cached;
    } catch (error) {
      logger.warn("Public response cache lookup failed", {
        errorCode: error instanceof Error ? error.name : "CACHE_ERROR",
      });
    }
  }

  const response = await createResponse();
  if (!cache || !response.ok || response.headers.has("Set-Cookie")) return response;

  const headers = new Headers(response.headers);
  headers.set(
    "Cache-Control",
    `public, max-age=0, s-maxage=${ttlSeconds}, stale-while-revalidate=${ttlSeconds}`,
  );
  headers.set(
    "CDN-Cache-Control",
    `public, max-age=${ttlSeconds}, stale-while-revalidate=${ttlSeconds}`,
  );
  const cacheable = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });

  try {
    await cache.put(key, cacheable.clone());
  } catch (error) {
    logger.warn("Public response cache write failed", {
      errorCode: error instanceof Error ? error.name : "CACHE_ERROR",
    });
  }
  return cacheable;
}

export async function invalidatePublicResponseCache(request: Request): Promise<void> {
  if (request.method === "GET") return;

  const url = new URL(request.url);
  const path = url.pathname;
  const keys: string[] = [];

  if (
    path.startsWith("/api/v1/admin/properties") ||
    path.startsWith("/api/v1/admin/auctions") ||
    path.startsWith("/api/v1/admin/auction-lots")
  ) {
    keys.push("/api/v1/public/home-summary");
    keys.push("/api/v1/auctions");
    keys.push("/api/v1/properties");
  }
  if (path.startsWith("/api/v1/admin/jurisdictions")) {
    keys.push("/api/v1/states");
    keys.push("/api/v1/jurisdictions");
  }

  const propertyMatch = path.match(/^\/api\/v1\/admin\/properties\/([^/]+)$/);
  if (propertyMatch) keys.push(`/api/v1/properties/${propertyMatch[1]}`);

  const auctionMatch = path.match(/^\/api\/v1\/admin\/auctions\/([^/]+)/);
  if (auctionMatch) {
    keys.push(`/api/v1/auctions/${auctionMatch[1]}`);
    keys.push(`/api/v1/auctions/${auctionMatch[1]}/lots`);
  }

  const contentMatch = path.match(/^\/api\/v1\/admin\/site-content\/([^/]+)$/);
  if (contentMatch) keys.push(`/api/v1/site-content/${contentMatch[1]}`);
  if (!keys.length) return;

  const cache = getEdgeCache();
  if (!cache) return;

  await Promise.all(
    keys.map(async (pathname) => {
      url.pathname = pathname;
      url.search = "";
      try {
        await cache.delete(cacheKey(new Request(url.toString(), { method: "GET" })));
      } catch (error) {
        logger.warn("Public response cache invalidation failed", {
          errorCode: error instanceof Error ? error.name : "CACHE_ERROR",
          path: pathname,
        });
      }
    }),
  );
}
