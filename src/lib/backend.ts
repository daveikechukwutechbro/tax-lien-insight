// Real data client for the Auction Ledger backend Worker.
// All requests are same-origin (the Vercel proxy forwards /api/v1/* to the
// Worker) so the session cookie flows automatically.

import { request, requestWithMeta, AuthError, type BackendUser } from "@/lib/backend-auth";

export async function getMe(): Promise<BackendUser | null> {
  return request<BackendUser | null>("/api/v1/me").catch(() => null);
}

export type ProfilePatch = {
  fullName?: string;
  phone?: string;
  addressLine?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  avatarData?: string;
};

export async function updateProfile(patch: ProfilePatch): Promise<BackendUser> {
  return request<BackendUser>("/api/v1/me/profile", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export type DashboardSummary = {
  bids: { count: number; active: number; winning: number; outbid: number; lost: number };
  awards: { count: number; principalValue: number };
  funds: { available: number; held: number; pending: number };
  payments: { pending: number; paid: number };
  certificates: { issued: number; active: number; redeemed: number };
  redemptions: { active: number; completed: number; realizedInterest: number };
};

type SummaryEnvelope = {
  bids: { count: number; active: number; winning: number; outbid: number; lost: number };
  awards: { count: number; principalValue: string };
  funds: { available: string; held: string; pending: string };
  payments: { pending: string; paid: string };
  certificates: { issued: number; active: number; redeemed: number };
  redemptions: { active: number; completed: number; realizedInterest: string };
};

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const s = await request<SummaryEnvelope>("/api/v1/me/dashboard");
  const num = (v: string) => Number(v) || 0;
  return {
    bids: s.bids,
    awards: { count: s.awards.count, principalValue: num(s.awards.principalValue) },
    funds: { available: num(s.funds.available), held: num(s.funds.held), pending: num(s.funds.pending) },
    payments: { pending: num(s.payments.pending), paid: num(s.payments.paid) },
    certificates: s.certificates,
    redemptions: { active: s.redemptions.active, completed: s.redemptions.completed, realizedInterest: num(s.redemptions.realizedInterest) },
  };
}

export type UserBid = {
  bid_id: string;
  lienId: string | null;
  status: string;
  rate: number;
  amount: number;
  placed_at: string;
  parcel_id?: string | null;
  legal_description?: string | null;
  tax_year?: number | null;
  redemption_period_months?: number | null;
  property: {
    id?: string;
    address?: string;
    city?: string;
    state?: string;
    postal_code?: string;
  } | null;
};

export async function getMyBids(): Promise<UserBid[]> {
  const rows = await request<RawBid[]>("/api/v1/my/bids");
  return rows.map((b) => ({
    bid_id: b.id,
    lienId: b.lot_id ?? b.id,
    status: b.status,
    rate: Number(b.rate) || 0,
    amount: Number(b.amount) || 0,
    placed_at: b.created_at,
    parcel_id: b.parcel_id ?? null,
    legal_description: b.legal_description ?? null,
    tax_year: b.tax_year ?? null,
    redemption_period_months: b.redemption_period_months ?? null,
    property:
      b.address != null
        ? {
            id: b.property_id ?? undefined,
            address: b.address,
            city: b.city ?? undefined,
            state: b.state ?? undefined,
            postal_code: b.postal_code ?? undefined,
          }
        : null,
  }));
}

type RawBid = {
  id: string;
  lot_id: string | null;
  auction_id: string | null;
  status: string;
  rate: number | string | null;
  amount: number | string | null;
  created_at: string;
  property_id?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  parcel_id?: string | null;
  legal_description?: string | null;
  tax_year?: number | null;
  redemption_period_months?: number | null;
};

export type WatchedProperty = {
  id: string;
  auction_id?: string | null;
  lot_id?: string | null;
  property_id?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  starting_rate?: number | null;
  current_rate?: number | null;
  auction_starts_at?: string | null;
  created_at: string;
};

export async function getWatchlist(): Promise<WatchedProperty[]> {
  const rows = await request<(WatchedProperty & { starting_rate: number | string | null; current_rate: number | string | null })[]>("/api/v1/my/watchlist");
  return rows.map((w) => ({
    ...w,
    starting_rate: w.starting_rate != null ? Number(w.starting_rate) : null,
    current_rate: w.current_rate != null ? Number(w.current_rate) : null,
  }));
}

export async function removeWatchlistItem(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/v1/watchlist/${id}`, { method: "DELETE" });
}

export type FundsSummary = { available: number; held: number; pending: number };
export async function getFunds(): Promise<FundsSummary> {
  const s = await request<{ available: number | string; held: number | string; pending: number | string }>("/api/v1/my/funds");
  return {
    available: Number(s.available) || 0,
    held: Number(s.held) || 0,
    pending: Number(s.pending) || 0,
  };
}

export type Deposit = {
  id: string;
  network_code: string;
  asset_symbol: string;
  status: string;
  expected_amount: number | null;
  created_at: string;
};
export async function getDeposits(): Promise<Deposit[]> {
  const rows = await request<Deposit[]>("/api/v1/my/usdc/deposits");
  return rows.map((d) => ({ ...d, expected_amount: d.expected_amount != null ? Number(d.expected_amount) / 100 : null }));
}
export async function createUsdcDeposit(input: {
  networkCode: string;
  tokenSymbol?: string;
  expectedAmountCents: number;
}): Promise<{ id: string; status: string }> {
  const res = await request<{ depositId: string; status: string }>("/api/v1/usdc/deposits", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return { id: res.depositId, status: res.status };
}

export type OnRampConfig = {
  configured: boolean;
  provider: string;
  minCents: number;
  maxCents: number;
  fiatCurrency: string;
  cryptoSymbol: string;
  network: string;
  onChainVerification: boolean;
};
export async function getOnRampConfig(): Promise<OnRampConfig> {
  return request<OnRampConfig>("/api/v1/onramp/config");
}

export type OnRampOrder = {
  id: string;
  status: string;
  provider: string;
  providerOrderId: string | null;
  fiatAmountCents: number;
  fiatCurrency: string;
  cryptoSymbol: string;
  network: string;
  quotedCryptoCents: number | null;
  deliveredCryptoCents: number | null;
  transactionHash: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
  creditedAt: string | null;
};
export async function getOnRampOrders(): Promise<OnRampOrder[]> {
  return request<OnRampOrder[]>("/api/v1/my/onramp/orders");
}

export async function createOnRampOrder(input: {
  fiatAmountCents: number;
  email?: string;
}): Promise<{ orderId: string; status: string; widgetUrl: string }> {
  return request<{ orderId: string; status: string; widgetUrl: string }>("/api/v1/onramp/orders", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type Invoice = {
  id: string;
  total: number | string;
  status: string;
  description: string | null;
  created_at: string;
};
export async function getInvoices(): Promise<Invoice[]> {
  const rows = await request<Invoice[]>("/api/v1/my/invoices");
  return rows.map((r) => ({ ...r, total: Number(r.total) || 0 }));
}

export type Notification = {
  id: string;
  title: string | null;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
};
export async function getNotifications(): Promise<Notification[]> {
  const rows = await request<Notification[]>("/api/v1/my/notifications");
  return rows.map((n) => ({
    id: n.id,
    title: n.title ?? n.body ?? "Notification",
    body: n.body ?? null,
    link: n.link ?? null,
    read_at: n.read_at ?? null,
    created_at: n.created_at,
  }));
}

export async function getUnreadNotificationsCount(): Promise<number> {
  const res = await request<{ count: number }>("/api/v1/my/notifications/unread-count");
  return res?.count ?? 0;
}

export type SavedSearch = {
  id: string;
  name: string;
  filters: Record<string, string | boolean | undefined>;
  alerts_enabled: boolean;
  created_at: string;
};
export async function getSavedSearches(): Promise<SavedSearch[]> {
  const rows = await request<
    { id: string; name: string; filters_json?: string | null; query?: string | null; alerts_enabled: boolean; created_at: string }[]
  >("/api/v1/my/saved-searches");
  return rows.map((r) => {
    let filters: Record<string, string | boolean | undefined> = {};
    try {
      const parsed = r.filters_json ? JSON.parse(r.filters_json) : {};
      filters = typeof parsed === "object" && parsed ? parsed : {};
    } catch {
      filters = {};
    }
    return { id: r.id, name: r.name, filters, alerts_enabled: Boolean(r.alerts_enabled), created_at: r.created_at };
  });
}
export async function saveSearch(input: { name: string; filters?: Record<string, unknown>; alertsEnabled?: boolean }): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/saved-searches", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id;
}
export async function deleteSavedSearch(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/v1/saved-searches/${id}`, { method: "DELETE" });
}

export type Message = {
  id: string;
  body: string;
  subject: string | null;
  sender_id: string | null;
  created_at: string;
};
export async function getMessages(): Promise<Message[]> {
  const rows = await request<Message[]>("/api/v1/my/messages");
  return rows;
}
export async function sendMessage(input: { body: string; subject?: string }): Promise<void> {
  await request<{ id: string }>("/api/v1/messages", { method: "POST", body: JSON.stringify(input) });
}

export type KycStatus = {
  id: string;
  status: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
} | null;
export async function getKycStatus(): Promise<KycStatus> {
  return request<KycStatus>("/api/v1/kyc/status");
}
export async function submitKyc(documents: { documentType: string; documentId: string }[]): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/kyc/submit", {
    method: "POST",
    body: JSON.stringify({ documents }),
  });
  return res.id;
}

export async function createDocument(input: {
  bodyBase64: string;
  mimeType?: string;
  resourceType?: string;
  accessScope?: string;
}): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/documents", {
    method: "POST",
    body: JSON.stringify({ ...input, accessScope: input.accessScope ?? "owner_only" }),
  });
  return res.id;
}

export type MyDocument = {
  id: string;
  resource_type: string;
  access_scope: string;
  created_at: string;
};
export async function getMyDocuments(): Promise<MyDocument[]> {
  return request<MyDocument[]>("/api/v1/my/documents");
}
export async function getDocumentUrl(id: string): Promise<string> {
  const res = await request<{ url: string }>(`/api/v1/documents/${id}/url`);
  return res.url;
}

export type Certificate = {
  id: string;
  certificate_number?: string | null;
  status: string;
  principal: number | string;
  interest_rate?: number | string | null;
  issued_at?: string | null;
  created_at: string;
};
export async function getCertificates(): Promise<Certificate[]> {
  const rows = await request<Certificate[]>("/api/v1/my/certificates");
  return rows.map((c) => ({
    ...c,
    principal: Number(c.principal) || 0,
    interest_rate: c.interest_rate != null ? Number(c.interest_rate) : null,
  }));
}

export type Redemption = {
  id: string;
  certificate_id?: string | null;
  status: string;
  amount: number | string;
  created_at: string;
};
export async function getRedemptions(): Promise<Redemption[]> {
  const rows = await request<Redemption[]>("/api/v1/my/redemptions");
  return rows.map((r) => ({ ...r, amount: Number(r.amount) || 0 }));
}

export type UpcomingAuction = {
  id: string;
  title: string;
  state: string | null;
  starts_at: string | null;
  status: string;
};
export async function getUpcomingAuctions(): Promise<UpcomingAuction[]> {
  const rows = await getAuctions();
  const upcoming = rows.filter((a) =>
    ["scheduled", "registration_open", "registration_closed", "live"].includes(a.status),
  );
  return upcoming
    .map((a) => ({
      id: a.id,
      title: a.title,
      state: a.county?.state ?? null,
      starts_at: a.starts_at,
      status: a.status,
    }))
    .sort((a, b) => new Date(a.starts_at ?? 0).getTime() - new Date(b.starts_at ?? 0).getTime());
}

export async function registerForAuction(auctionId: string): Promise<void> {
  await request<{ registered: boolean }>(`/api/v1/auctions/${auctionId}/register`, { method: "POST" });
}

export type AuctionLot = {
  id: string;
  property_id: string | null;
  parcel_id: string | null;
  status: string;
  starting_rate: number;
  current_rate: number | null;
  minimum_rate: number;
  taxes_owed: number;
  tax_year: number | null;
  redemption_period_months: number;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  property_type: string | null;
  assessed_value: number | null;
  image_url: string | null;
  is_visible: boolean;
};
export async function getAuctionLots(
  auctionId: string,
  opts: { includeHidden?: boolean } = {},
): Promise<AuctionLot[]> {
  const rows = await request<
    (Partial<AuctionLot> & {
      id: string;
      property_id: string | null;
      status: string;
      starting_rate: number | string | null;
      current_rate: number | string | null;
    })[]
  >(`/api/v1/auctions/${auctionId}/lots${opts.includeHidden ? "?includeHidden=1" : ""}`);
  return rows.map((l) => ({
    id: l.id,
    property_id: l.property_id ?? null,
    parcel_id: l.parcel_id ?? null,
    status: l.status,
    starting_rate: Number(l.starting_rate) || 0,
    current_rate: l.current_rate != null ? Number(l.current_rate) : null,
    minimum_rate: Number(l.minimum_rate) || 0,
    taxes_owed: Number(l.taxes_owed) || 0,
    tax_year: l.tax_year ?? null,
    redemption_period_months: l.redemption_period_months != null ? Number(l.redemption_period_months) : 12,
    address: l.address ?? null,
    city: l.city ?? null,
    state: l.state ?? null,
    postal_code: l.postal_code ?? null,
    property_type: l.property_type ?? null,
    assessed_value: l.assessed_value != null ? Number(l.assessed_value) : null,
    image_url: l.image_url ?? null,
    is_visible: l.is_visible !== false,
  }));
}

// ---- Public auction calendar (county + lien stats) ----

export type AuctionCounty = { id: string; name: string; state: string };
export type AuctionApi = {
  id: string;
  title: string;
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  county: AuctionCounty | null;
  lien_count: number;
  total_taxes_owed: number;
};

export type HomeSummaryPropertyApi = {
  lien_id: string;
  property_id: string | null;
  parcel_id: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  property_type: string | null;
  description: string | null;
  image_url: string | null;
  county: string;
  taxes_owed: number;
  min_bid: number;
  starting_rate: number;
  current_rate: number | null;
  status: string;
  auction_id: string;
  auction_title: string;
  auction_starts_at: string | null;
  auction_ends_at: string | null;
  auction_status: string;
};

export type HomeSummaryApi = {
  totalProperties: number;
  totalCounties: number;
  totalTaxesOwed: number;
  nextStartsAt: string | null;
  matchingProperties: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counties: string[];
  properties: HomeSummaryPropertyApi[];
  featuredProperty: HomeSummaryPropertyApi | null;
};

export type HomeSummaryOptions = {
  page: number;
  pageSize: number;
  search?: string;
  county?: string;
  type?: string;
  amount?: string;
  featuredLotId?: string;
};

export async function getHomeSummary(options: HomeSummaryOptions): Promise<HomeSummaryApi> {
  const params = new URLSearchParams();
  if (options.page !== 1) params.set("page", String(options.page));
  if (options.pageSize !== 24) params.set("pageSize", String(options.pageSize));
  if (options.search?.trim()) params.set("search", options.search.trim());
  if (options.county) params.set("county", options.county);
  if (options.type) params.set("type", options.type);
  if (options.amount) params.set("amount", options.amount);
  if (options.featuredLotId) params.set("featuredLotId", options.featuredLotId);
  const query = params.toString();
  return request<HomeSummaryApi>(`/api/v1/public/home-summary${query ? `?${query}` : ""}`);
}

type RawAuction = {
  id: string;
  title: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  county: AuctionCounty | null;
  lienCount: number | string;
  totalTaxesOwed: number | string;
};

function mapAuction(r: RawAuction): AuctionApi {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    starts_at: r.startsAt,
    ends_at: r.endsAt,
    county: r.county,
    lien_count: Number(r.lienCount) || 0,
    total_taxes_owed: Number(r.totalTaxesOwed) || 0,
  };
}

export async function getAuctions(): Promise<AuctionApi[]> {
  const rows = await request<RawAuction[]>("/api/v1/auctions");
  return (rows ?? []).map(mapAuction);
}

export async function getAuction(id: string): Promise<AuctionApi> {
  return mapAuction(await request<RawAuction>(`/api/v1/auctions/${id}`));
}

export async function getAuctionDetail(id: string): Promise<{ auction: AuctionApi; lots: AuctionLot[] }> {
  const [auction, lots] = await Promise.all([getAuction(id), getAuctionLots(id)]);
  return { auction, lots };
}

// ---- Properties & lots ----

export type RawProperty = {
  id: string;
  jurisdictionId?: string | null;
  parcelId: string | null;
  address: string;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  propertyType: string | null;
  assessedValue: number | null;
  landValue?: number | null;
  improvementValue?: number | null;
  legalDescription?: string | null;
  countyName: string | null;
  countyState: string | null;
  imageUrl?: string | null;
  status: string;
  isVisible?: boolean;
  lotId?: string | null;
  lotStatus?: string | null;
  startingRate?: number | null;
  currentRate?: number | null;
  taxesOwed?: number | null;
  auctionId?: string | null;
  auctionStatus?: string | null;
  auctionStartsAt?: string | null;
  gallery?: string[];
  videoUrl?: string | null;
  yearBuilt?: number | null;
  livingAreaSqft?: number | null;
  lotSizeAcres?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  useType?: string | null;
  ownerName?: string | null;
  ownerMailingAddress?: string | null;
  propertyTaxesOwed?: number | null;
  propertyInterestRate?: number | null;
  propertyTaxYear?: number | null;
  propertyRedemptionMonths?: number | null;
};

export type PropertyFilters = {
  search?: string;
  type?: string;
  jurisdictionId?: string;
  state?: string;
  city?: string;
  page?: number;
  pageSize?: number;
  upcomingOnly?: boolean;
};

function propertySearchParams(filters: PropertyFilters): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v != null && v !== "" && v !== false) {
      qs.set(k, k === "upcomingOnly" ? "1" : String(v));
    }
  }
  return qs.toString();
}

export async function getProperty(id: string): Promise<RawProperty> {
  return request<RawProperty>(`/api/v1/properties/${id}`);
}

export async function getProperties(filters: PropertyFilters = {}): Promise<RawProperty[]> {
  const qs = propertySearchParams(filters);
  const data = await request<RawProperty[]>(
    `/api/v1/properties${qs ? `?${qs}` : ""}`,
  );
  return data ?? [];
}

export async function getPropertiesPage(
  filters: PropertyFilters = {},
): Promise<{ items: RawProperty[]; total: number }> {
  const qs = propertySearchParams(filters);
  const response = await requestWithMeta<RawProperty[]>(
    `/api/v1/properties${qs ? `?${qs}` : ""}`,
  );
  const total = Number(response.meta.total);
  return {
    items: response.data ?? [],
    total: Number.isFinite(total) ? total : response.data?.length ?? 0,
  };
}

export type PublicState = {
  id: string;
  code: string;
  name: string;
  countryCode: string;
};

export async function getStates(): Promise<PublicState[]> {
  const rows = await request<Array<Record<string, unknown>>>("/api/v1/states");
  return (rows ?? []).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    countryCode: String(r.country_code ?? "US"),
  }));
}

export type County = {
  id: string;
  name: string;
  stateId: string | null;
  stateCode: string | null;
  jurisdictionType: string;
  status: string;
};

export async function getCounties(): Promise<County[]> {
  const rows = await request<Array<Record<string, unknown>>>(`/api/v1/jurisdictions`);
  return (rows ?? [])
    .filter((r) => r.jurisdiction_type === "county")
    .map((r) => ({
      id: r.id as string,
      name: (r.name as string) ?? "",
      stateId: (r.state_id as string) ?? null,
      stateCode: (r.state_code as string) ?? null,
      jurisdictionType: (r.jurisdiction_type as string) ?? "county",
      status: (r.status as string) ?? "active",
    }))
    .sort((a, b) => `${a.stateCode ?? ""} ${a.name}`.localeCompare(`${b.stateCode ?? ""} ${b.name}`));
}

export type RawLot = {
  id: string;
  auction_id: string;
  property_id: string | null;
  parcel_id: string | null;
  lot_number: string | null;
  status: string;
  starting_rate: number | string | null;
  current_rate: number | string | null;
  minimum_rate: number | string | null;
  taxes_owed: number | string | null;
  tax_year: number | null;
  redemption_period_months: number | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  property_type?: string | null;
  assessed_value?: number | string | null;
  image_url?: string | null;
};
export async function getLot(id: string): Promise<RawLot> {
  const row = await request<RawLot>(`/api/v1/auction-lots/${id}`);
  return {
    ...row,
    starting_rate: Number(row.starting_rate) || 0,
    current_rate: row.current_rate != null ? Number(row.current_rate) : null,
    minimum_rate: Number(row.minimum_rate) || 0,
    taxes_owed: Number(row.taxes_owed) || 0,
    redemption_period_months: row.redemption_period_months != null ? Number(row.redemption_period_months) : 12,
  };
}

export async function getLotEligibility(lotId: string): Promise<{ eligible: boolean; reasons: string[] }> {
  return request<{ eligible: boolean; reasons: string[] }>(`/api/v1/auction-lots/${lotId}/eligibility`);
}

export async function placeBidApi(input: {
  lotId: string;
  rate: number;
  amount: number;
  idempotencyKey?: string;
}): Promise<{ bidId: string }> {
  const res = await request<{ bidId?: string; id?: string }>(`/api/v1/auction-lots/${input.lotId}/bids`, {
    method: "POST",
    body: JSON.stringify({
      rate: input.rate,
      amount: input.amount / 100,
      idempotencyKey: input.idempotencyKey,
    }),
  });
  return { bidId: res.bidId ?? res.id ?? "" };
}

// ---- Watchlist (write) ----

export async function addWatchItem(input: { lotId?: string; auctionId?: string }): Promise<string | null> {
  const res = await request<{ id: string | null }>("/api/v1/watchlist", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id ?? null;
}

// ---- Activity feed ----

export type ActivityItem = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  at: string;
};
export async function getActivity(limit = 30): Promise<ActivityItem[]> {
  return request<ActivityItem[]>(`/api/v1/me/activity?limit=${limit}`);
}

// ---- Notifications (write) ----

export async function markNotificationRead(id: string): Promise<void> {
  await request<{ read: boolean }>(`/api/v1/my/notifications/${id}/read`, { method: "PATCH" });
}
export async function markAllNotificationsRead(): Promise<number> {
  const res = await request<{ marked: number }>("/api/v1/my/notifications/read-all", { method: "POST" });
  return res.marked ?? 0;
}

// ---- Admin: properties ----

export type PropertyInput = {
  jurisdictionId?: string;
  parcelId?: string;
  address: string;
  city?: string;
  state?: string;
  postalCode?: string;
  propertyType?: string;
  assessedValue?: number;
  legalDescription?: string;
  imageData?: string | null;
  gallery?: string[] | null;
  videoUrl?: string | null;
  yearBuilt?: number | null;
  livingAreaSqft?: number | null;
  lotSizeAcres?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  useType?: string | null;
  ownerName?: string | null;
  ownerMailingAddress?: string | null;
  taxesOwed?: number | null;
  interestRate?: number | null;
  taxYear?: number | null;
  redemptionPeriodMonths?: number | null;
  isVisible?: boolean;
};

export async function getAdminProperties(): Promise<RawProperty[]> {
  return request<RawProperty[]>("/api/v1/admin/properties");
}
export async function createAdminProperty(input: PropertyInput): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/admin/properties", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id;
}
export async function updateAdminProperty(id: string, patch: Partial<PropertyInput>): Promise<void> {
  await request<{ id: string }>(`/api/v1/admin/properties/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}
export async function deleteAdminProperty(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/v1/admin/properties/${id}`, { method: "DELETE" });
}

// ---- Admin: auctions ----

export type AdminAuction = {
  id: string;
  title: string;
  jurisdictionId: string | null;
  state: string;
  startsAt: string | null;
  endsAt: string | null;
  published: boolean;
};

export async function getAdminAuctions(): Promise<AdminAuction[]> {
  return request<AdminAuction[]>("/api/v1/admin/auctions");
}
export async function createAdminAuction(input: {
  title: string;
  jurisdictionId?: string;
  startsAt?: string;
  endsAt?: string;
}): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/admin/auctions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id;
}

/** Valid next states for a given auction state (mirrors the backend state machine). */
export const AUCTION_TRANSITION_OPTIONS: Record<string, string[]> = {
  draft: ["scheduled", "cancelled"],
  scheduled: ["registration_open", "cancelled"],
  registration_open: ["registration_closed", "cancelled"],
  registration_closed: ["live", "cancelled"],
  live: ["paused", "closing", "cancelled"],
  paused: ["live", "cancelled"],
  closing: ["results_finalized", "cancelled"],
  results_processing: ["results_finalized", "cancelled"],
  results_finalized: ["settlement", "cancelled"],
  settlement: [],
  closed: ["archived"],
  cancelled: ["archived"],
  archived: [],
};

const AUCTION_TRANSITION_ROUTES: Record<string, Record<string, string>> = {
  draft: { scheduled: "publish", cancelled: "cancel" },
  scheduled: { registration_open: "openRegistration", cancelled: "cancel" },
  registration_open: { registration_closed: "closeRegistration", cancelled: "cancel" },
  registration_closed: { live: "start", cancelled: "cancel" },
  live: { paused: "pause", closing: "close", cancelled: "cancel" },
  paused: { live: "resume", cancelled: "cancel" },
  closing: { results_finalized: "finalizeResults", cancelled: "cancel" },
  results_processing: { results_finalized: "finalizeResults", cancelled: "cancel" },
  results_finalized: { settlement: "settle", cancelled: "cancel" },
  closed: { archived: "archive" },
  cancelled: { archived: "archive" },
  archived: {},
};

export async function transitionAdminAuction(id: string, from: string, to: string): Promise<AdminAuction> {
  const route = AUCTION_TRANSITION_ROUTES[from]?.[to];
  if (!route) {
    throw new AuthError("INVALID_TRANSITION", `Cannot move auction from "${from}" to "${to}"`, 422);
  }
  return request<AdminAuction>(`/api/v1/admin/auctions/${id}/${route}`, { method: "POST" });
}

// ---- Admin: liens (auction lots) ----

export type LotInput = {
  propertyId?: string;
  parcelId?: string;
  startingRate: number;
  minimumRate?: number;
  rateIncrement?: number;
  taxesOwed?: number;
  taxYear?: number;
  redemptionPeriodMonths?: number;
};

/** Valid next states for a given lot state (mirrors the backend state machine). */
export const LOT_TRANSITION_OPTIONS: Record<string, string[]> = {
  draft: ["scheduled", "cancelled"],
  scheduled: ["open", "cancelled"],
  open: ["live", "cancelled", "withdrawn"],
  live: ["paused", "closing", "cancelled", "withdrawn"],
  paused: ["live", "cancelled"],
  closing: ["closed", "cancelled"],
  closed: ["awarded", "unawarded", "cancelled"],
  awarded: ["settled", "cancelled"],
  unawarded: ["archived"],
  cancelled: ["archived"],
  withdrawn: ["archived"],
  settled: ["archived"],
  archived: [],
};

export async function createAdminLot(auctionId: string, input: LotInput): Promise<string> {
  const res = await request<{ id: string }>(`/api/v1/admin/auctions/${auctionId}/lots`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id;
}
export async function transitionAdminLot(lotId: string, next: string): Promise<void> {
  await request<{ id: string; status: string }>(`/api/v1/admin/auction-lots/${lotId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: next }),
  });
}
export async function deleteAdminLot(lotId: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/v1/admin/auction-lots/${lotId}`, { method: "DELETE" });
}
export async function updateAdminLot(
  lotId: string,
  patch: Partial<LotInput> & { lotNumber?: number; currentRate?: number; isVisible?: boolean },
): Promise<void> {
  await request<{ id: string; updated: boolean }>(`/api/v1/admin/auction-lots/${lotId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

// ---- Admin: auctions (edit) ----

export async function updateAdminAuction(
  id: string,
  patch: { title?: string; jurisdictionId?: string; startsAt?: string; endsAt?: string },
): Promise<void> {
  await request<{ id: string }>(`/api/v1/admin/auctions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

// ---- Admin: dashboard ----

export type AdminDashboard = {
  users: number;
  auctions: number;
  activeAuctions: number;
  confirmedDeposits: number;
  properties: number;
  liens: number;
  lots: number;
  bids: number;
  pendingKyc: number;
  counties: number;
  totalFunds: string;
  recent: {
    id: string;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    created_at: string;
    email: string | null;
  }[];
};

export async function getAdminDashboard(): Promise<AdminDashboard> {
  return request<AdminDashboard>("/api/v1/admin/dashboard");
}

// ---- Admin: jurisdictions / counties ----

export type AdminJurisdiction = {
  id: string;
  parent_id: string | null;
  jurisdiction_type: string;
  official_code: string | null;
  name: string;
  state_id: string | null;
  state_code: string | null;
  state_name: string | null;
  status: string;
  created_at: string | null;
};

export async function getAdminJurisdictions(): Promise<{ jurisdictions: AdminJurisdiction[]; states: { id: string; code: string; name: string; status: string }[] }> {
  return request(`/api/v1/admin/jurisdictions`);
}
export async function createAdminJurisdiction(input: {
  name: string;
  jurisdictionType: string;
  stateId?: string;
  officialCode?: string;
}): Promise<string> {
  const res = await request<{ id: string }>("/api/v1/admin/jurisdictions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.id;
}
export async function updateAdminJurisdiction(
  id: string,
  patch: { name?: string; officialCode?: string; status?: "active" | "inactive" },
): Promise<void> {
  await request<{ id: string }>(`/api/v1/admin/jurisdictions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}
export async function deactivateAdminJurisdiction(id: string): Promise<void> {
  await request<{ id: string; deactivated: boolean }>(`/api/v1/admin/jurisdictions/${id}`, { method: "DELETE" });
}

// ---- Site content ----

export type SiteContent = {
  slug: string;
  body: Record<string, unknown>;
  updatedAt: string | null;
};

export const SITE_CONTENT_SLUGS = [
  "settings",
  "navigation",
  "home",
  "how-it-works",
  "faq",
  "rates",
  "resources",
  "glossary",
  "help",
  "support",
  "about",
] as const;
export type SiteContentSlug = (typeof SITE_CONTENT_SLUGS)[number];

export async function getSiteContent(slug: string): Promise<SiteContent> {
  return request<SiteContent>(`/api/v1/site-content/${slug}`);
}
export async function getAdminSiteContent(): Promise<SiteContent[]> {
  return request<SiteContent[]>("/api/v1/admin/site-content");
}
export async function saveAdminSiteContent(slug: string, body: Record<string, unknown>): Promise<SiteContent> {
  return request<SiteContent>(`/api/v1/admin/site-content/${slug}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

// ---- Admin: roles & permissions ----

export type AdminRole = {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
};
export type AdminPermission = {
  id: string;
  name: string;
  description: string | null;
};

export async function getAdminRoles(): Promise<{ roles: AdminRole[]; permissions: AdminPermission[] }> {
  return request("/api/v1/admin/roles");
}
export async function saveAdminRolePermissions(
  roleId: string,
  permissions: string[],
): Promise<{ id: string; name: string; permissions: string[] }> {
  return request(`/api/v1/admin/roles/${roleId}/permissions`, {
    method: "PUT",
    body: JSON.stringify({ permissions }),
  });
}

// ---- Admin: users ----

export type AdminUser = {
  id: string;
  email: string;
  status: string;
  email_verified: boolean;
  created_at: string;
  roles: string[];
};

export async function getAdminUsers(): Promise<AdminUser[]> {
  return request<AdminUser[]>("/api/v1/admin/users");
}
export async function setAdminUserStatus(id: string, status: string, reason?: string): Promise<void> {
  await request<{ id: string; status: string }>(`/api/v1/admin/users/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status, reason }),
  });
}
export async function setAdminUserRole(id: string, role: string, action: "add" | "remove"): Promise<void> {
  await request<{ id: string }>(`/api/v1/admin/users/${id}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role, action }),
  });
}

// ---- Admin: broadcasts ----

export type AdminBroadcast = {
  id: string;
  subject: string | null;
  title: string;
  body: string | null;
  link: string | null;
  send_in_app: boolean;
  send_email: boolean;
  audience: string;
  recipient_count: number;
  in_app_count: number;
  email_sent_count: number;
  email_failed_count: number;
  email_configured: boolean;
  created_at: string;
  sender_email: string | null;
};

export type BroadcastInput = {
  title: string;
  body?: string;
  subject?: string;
  link?: string;
  sendInApp: boolean;
  sendEmail: boolean;
  audience: "all" | "selected";
  userIds?: string[];
};

export type BroadcastResult = {
  id: string;
  recipientCount: number;
  inAppCount: number;
  emailSentCount: number;
  emailFailedCount: number;
  emailConfigured: boolean;
  createdAt: string;
};

export async function getAdminBroadcasts(): Promise<{
  broadcasts: AdminBroadcast[];
  emailConfigured: boolean;
}> {
  return request<{ broadcasts: AdminBroadcast[]; emailConfigured: boolean }>(
    "/api/v1/admin/broadcasts",
  );
}

export async function createAdminBroadcast(input: BroadcastInput): Promise<BroadcastResult> {
  return request<BroadcastResult>("/api/v1/admin/broadcasts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}