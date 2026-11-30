import { queryOptions } from "@tanstack/react-query";
import {
  getHomeSummary,
  type HomeSummaryOptions,
  type HomeSummaryPropertyApi,
} from "@/lib/backend";
import { readLocal, writeLocal } from "@/lib/local-cache";

export type ScheduledPropertyRow = {
  lien_id: string;
  property_id: string;
  parcel_id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  property_type: "residential" | "land" | "commercial";
  description: string | null;
  image_url: string | null;
  county: string;
  taxes_owed: number;
  min_bid: number;
  starting_rate: number;
  current_rate: number | null;
  status: "active" | "redeemed" | "canceled" | "expired";
  auction_id: string;
  auction_title: string;
  auction_starts_at: string;
  auction_ends_at: string;
  auction_status: "draft" | "scheduled" | "live" | "closed" | "canceled";
};

export type AuctionSummary = {
  totalProperties: number;
  totalCounties: number;
  totalTaxesOwed: number;
  nextStartsAt: string | null;
  matchingProperties: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counties: string[];
  properties: ScheduledPropertyRow[];
  featuredProperty: ScheduledPropertyRow | null;
};

function pillStatus(s: string): ScheduledPropertyRow["auction_status"] {
  if (s === "live") return "live";
  if (
    s === "closed" ||
    s === "results_processing" ||
    s === "results_finalized" ||
    s === "settlement"
  )
    return "closed";
  if (s === "cancelled") return "canceled";
  return "scheduled";
}

function toRow(l: HomeSummaryPropertyApi): ScheduledPropertyRow {
  return {
    lien_id: l.lien_id,
    property_id: l.property_id ?? l.lien_id,
    parcel_id: l.parcel_id ?? "",
    address: l.address ?? "Property",
    city: l.city ?? "",
    state: l.state ?? "",
    zip: l.zip ?? "",
    property_type: (["residential", "land", "commercial"] as const).includes(
      l.property_type as never,
    )
      ? (l.property_type as ScheduledPropertyRow["property_type"])
      : "residential",
    description: l.description,
    image_url: l.image_url ?? null,
    county: l.county ?? "—",
    taxes_owed: l.taxes_owed || 0,
    min_bid: l.min_bid || 0,
    starting_rate: l.starting_rate || 0,
    current_rate: l.current_rate,
    status: "active",
    auction_id: l.auction_id,
    auction_title: l.auction_title,
    auction_starts_at: l.auction_starts_at ?? "",
    auction_ends_at: l.auction_ends_at ?? "",
    auction_status: pillStatus(l.auction_status),
  };
}

async function fetchNextAuctionSummary(options: HomeSummaryOptions): Promise<AuctionSummary> {
  const summary = await getHomeSummary(options);
  const featuredProperty = summary.featuredProperty ? toRow(summary.featuredProperty) : null;
  return {
    totalProperties: summary.totalProperties,
    totalCounties: summary.totalCounties,
    totalTaxesOwed: summary.totalTaxesOwed,
    nextStartsAt: summary.nextStartsAt,
    matchingProperties: summary.matchingProperties,
    page: summary.page,
    pageSize: summary.pageSize,
    totalPages: summary.totalPages,
    counties: summary.counties,
    properties: summary.properties.map(toRow),
    featuredProperty,
  };
}

const HOME_CACHE_KEY = "home.scheduled";

const EMPTY_HOME_FILTERS: Pick<HomeSummaryOptions, "search" | "county" | "type" | "amount"> = {};

export function scheduledAuctionPageQuery(
  filters: Pick<HomeSummaryOptions, "search" | "county" | "type" | "amount"> = EMPTY_HOME_FILTERS,
  page = 1,
  featuredLotId?: string,
) {
  const options: HomeSummaryOptions = {
    page,
    pageSize: 24,
    ...filters,
    featuredLotId,
  };
  const isDefault =
    page === 1 &&
    !filters.search &&
    !filters.county &&
    !filters.type &&
    !filters.amount &&
    !featuredLotId;

  return queryOptions({
    queryKey: isDefault ? ["auctions", "next-scheduled"] : ["auctions", "next-scheduled", options],
    placeholderData: isDefault
      ? (): AuctionSummary | undefined => readLocal<AuctionSummary>(HOME_CACHE_KEY)
      : undefined,
    queryFn: async (): Promise<AuctionSummary> => {
      const data = await fetchNextAuctionSummary(options);
      if (isDefault) writeLocal(HOME_CACHE_KEY, data);
      return data;
    },
    staleTime: 60_000,
  });
}

export const scheduledAuctionQuery = scheduledAuctionPageQuery();
