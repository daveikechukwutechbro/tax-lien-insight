import { queryOptions } from "@tanstack/react-query";
import {
  getAuctions,
  getAuctionDetail,
  getCounties,
  getPropertiesPage,
  getStates,
  type AuctionApi,
  type County,
  type PublicState,
  type RawProperty,
} from "@/lib/backend";
import { readLocal, writeLocal } from "@/lib/local-cache";

export type AuctionListRow = AuctionApi & {
  status: string;
  county: { id: string; name: string; state: string } | null;
};

export const auctionsListQuery = queryOptions({
  queryKey: ["auctions", "list"],
  // Never reject: a transient upstream blip should degrade to an empty list,
  // not crash the page during SSR.
  placeholderData: (): AuctionListRow[] | undefined => readLocal<AuctionListRow[]>("auctions.list"),
  queryFn: async (): Promise<AuctionListRow[]> => {
    const data = await getAuctions().catch(() => []);
    writeLocal("auctions.list", data);
    return data;
  },
  staleTime: 30_000,
  retry: 2,
  retryDelay: 500,
});

export type AuctionDetail = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: string;
  county: { id: string; name: string; state: string } | null;
  liens: {
    id: string;
    taxes_owed: number;
    min_bid: number;
    starting_rate: number;
    current_rate: number | null;
    status: string;
    property: {
      id: string;
      parcel_id: string | null;
      address: string;
      city: string;
      state: string;
      zip: string;
      property_type: string | null;
      image_url: string | null;
    };
  }[];
};

export function auctionDetailQuery(id: string) {
  const key = `auction.${id}`;
  return queryOptions({
    queryKey: ["auctions", "detail", id],
    placeholderData: (): AuctionDetail | null | undefined => readLocal<AuctionDetail>(key) ?? null,
    queryFn: async (): Promise<AuctionDetail | null> => {
      try {
        const { auction, lots } = await getAuctionDetail(id);
        const detail = {
          id: auction.id,
          title: auction.title,
          starts_at: auction.starts_at ?? "",
          ends_at: auction.ends_at ?? "",
          status: auction.status,
          county: auction.county,
          liens: lots
            .filter((l) => !["cancelled", "withdrawn", "archived"].includes(l.status))
            .map((l) => ({
              id: l.id,
              taxes_owed: l.taxes_owed,
              min_bid: l.taxes_owed,
              starting_rate: l.starting_rate,
              current_rate: l.current_rate,
              status: l.status,
              property: {
                id: l.property_id ?? l.id,
                parcel_id: l.parcel_id,
                address: l.address ?? "Unnamed property",
                city: l.city ?? "",
                state: l.state ?? "",
                zip: l.postal_code ?? "",
                property_type: l.property_type,
                image_url: l.image_url ?? null,
              },
            })),
        } satisfies AuctionDetail;
        writeLocal(key, detail);
        return detail;
      } catch {
        return null;
      }
    },
  });
}

export type StateSummary = {
  state: string;
  name: string;
  county_count: number;
};

const publicGeoCatalogQuery = queryOptions({
  queryKey: ["public-catalog", "geography"],
  queryFn: async () => {
    const [states, counties] = await Promise.all([getStates(), getCounties()]);
    return { states, counties };
  },
  staleTime: 5 * 60_000,
});

export const statesListQuery = queryOptions({
  queryKey: ["states", "list"],
  queryFn: async ({ client }): Promise<StateSummary[]> => {
    const { states, counties } = await client.ensureQueryData(publicGeoCatalogQuery);
    return states
      .filter((state) => state.countryCode === "US")
      .map((state) => ({
        state: state.code,
        name: state.name,
        county_count: counties.filter(
          (county) => county.stateId === state.id && county.status === "active",
        ).length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  staleTime: 5 * 60_000,
});

export type StateDetail = {
  state: string;
  stateCode: string;
  counties: County[];
};

export function stateDetailQuery(state: string) {
  return queryOptions({
    queryKey: ["states", "detail", state],
    queryFn: async ({ client }): Promise<StateDetail | null> => {
      const { states, counties } = await client.ensureQueryData(publicGeoCatalogQuery);
      const selectedState = findState(states, state);
      if (!selectedState) return null;
      return {
        state: selectedState.name,
        stateCode: selectedState.code,
        counties: counties
          .filter(
            (county) =>
              county.stateId === selectedState.id && county.status === "active",
          )
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
    staleTime: 60_000,
  });
}

export type CountyPropertiesPage = {
  state: PublicState;
  county: County;
  items: RawProperty[];
  total: number;
  page: number;
  pageSize: number;
};

export function countyPropertiesQuery(stateCode: string, countyId: string, page: number) {
  const pageSize = 12;
  return queryOptions({
    queryKey: ["states", "county-properties", stateCode, countyId, page],
    queryFn: async ({ client }): Promise<CountyPropertiesPage | null> => {
      const [{ states, counties }, properties] = await Promise.all([
        client.ensureQueryData(publicGeoCatalogQuery),
        getPropertiesPage({
          jurisdictionId: countyId,
          upcomingOnly: true,
          page,
          pageSize,
        }),
      ]);
      const state = findState(states, stateCode);
      const county = counties.find(
        (item) =>
          item.id === countyId &&
          item.stateId === state?.id &&
          item.status === "active",
      );
      if (!state || !county) return null;
      return { state, county, ...properties, page, pageSize };
    },
    staleTime: 60_000,
  });
}

function findState(states: PublicState[], value: string): PublicState | undefined {
  const normalized = value.trim().toLowerCase();
  return states.find(
    (state) =>
      state.code.toLowerCase() === normalized || state.name.toLowerCase() === normalized,
  );
}