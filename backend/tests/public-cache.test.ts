import { afterEach, describe, expect, it } from "vitest";
import { cachePublicResponse, invalidatePublicResponseCache } from "../src/api/public-cache.js";

const originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");

afterEach(() => {
  if (originalCaches) Object.defineProperty(globalThis, "caches", originalCaches);
  else Reflect.deleteProperty(globalThis, "caches");
});

describe("public edge response cache", () => {
  it("uses a short TTL and invalidates homepage data after admin edits", async () => {
    const entries = new Map<string, Response>();
    const edgeCache = {
      async match(request: Request) {
        return entries.get(request.url)?.clone();
      },
      async put(request: Request, response: Response) {
        entries.set(request.url, response.clone());
      },
      async delete(request: Request) {
        return entries.delete(request.url);
      },
    };
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: { default: edgeCache },
    });

    const request = new Request("https://api.example.test/api/v1/public/home-summary", {
      headers: { cookie: "session=ignored-for-public-data" },
    });
    let queries = 0;
    const createResponse = async () => {
      queries += 1;
      return Response.json({ totalProperties: queries });
    };

    const first = await cachePublicResponse(request, createResponse, 30);
    const second = await cachePublicResponse(
      new Request(request.url),
      createResponse,
      30,
    );
    expect(await second.json()).toEqual({ totalProperties: 1 });
    expect(queries).toBe(1);
    expect(first.headers.get("Cache-Control")).toContain("s-maxage=30");

    await invalidatePublicResponseCache(
      new Request("https://api.example.test/api/v1/admin/properties/property-1", {
        method: "PATCH",
      }),
    );
    await cachePublicResponse(new Request(request.url), createResponse, 30);
    expect(queries).toBe(2);
  });
});
