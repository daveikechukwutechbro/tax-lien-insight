import { describe, expect, it } from "vitest";
import { getPublicHomeSummary } from "../src/auctions/auctions.service.js";
import { setPool, type DbPool, type DbQueryResult } from "../src/db/pool.js";

describe("public homepage summary", () => {
  it("returns filtered, paginated results and aggregate totals from one query", async () => {
    const statements: string[] = [];
    let parameters: unknown[] = [];
    const property = {
      lien_id: "lot-1",
      property_id: "property-1",
      parcel_id: "parcel-1",
      address: "100 Main Street",
      city: "Exampleville",
      state: "NY",
      zip: "10001",
      property_type: "residential",
      description: "residential",
      image_url: null,
      county: "Example County",
      taxes_owed: 425000,
      min_bid: 425000,
      starting_rate: 8,
      current_rate: 8,
      status: "active",
      auction_id: "auction-1",
      auction_title: "Winter Auction",
      auction_starts_at: "2030-01-02T15:00:00.000Z",
      auction_ends_at: "2030-01-03T15:00:00.000Z",
      auction_status: "scheduled",
    };
    const fakePool: DbPool = {
      async query<R = any>(text: string, values?: unknown[]): Promise<DbQueryResult<R>> {
        statements.push(text);
        parameters = values ?? [];
        return {
          rows: [
            {
              total_properties: "1",
              total_taxes_owed: "425000",
              total_counties: "1",
              next_starts_at: "2030-01-02T15:00:00.000Z",
              matching_properties: "1",
              counties: ["Example County"],
              properties: [property],
              featured_property: property,
            } as R,
          ],
          rowCount: 1,
        };
      },
      async connect() {
        throw new Error("This query should not open a transaction");
      },
      async end() {},
      on() {},
    };
    setPool(fakePool);

    const summary = await getPublicHomeSummary({
      page: 1,
      pageSize: 24,
      search: "100% Main",
      county: "Example County",
      type: "residential",
      amount: "lt5",
      featuredLotId: "lot-1",
    });

    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("al.is_visible = true");
    expect(statements[0]).toContain("p.is_visible = true");
    expect(statements[0]).toContain("a.status IN ('scheduled','registration_open','registration_closed','live')");
    expect(statements[0]).toContain("LIMIT $1 OFFSET $2");
    expect(parameters).toEqual([
      24,
      0,
      "%100\\% Main%",
      "Example County",
      "residential",
      "lt5",
      "lot-1",
    ]);
    expect(summary).toEqual({
      totalProperties: 1,
      totalCounties: 1,
      totalTaxesOwed: 425000,
      nextStartsAt: "2030-01-02T15:00:00.000Z",
      matchingProperties: 1,
      page: 1,
      pageSize: 24,
      totalPages: 1,
      counties: ["Example County"],
      properties: [
        property,
      ],
      featuredProperty: property,
    });
  });
});
