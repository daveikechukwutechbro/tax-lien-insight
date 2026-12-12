import { getPool, transaction } from "../db/pool.js";
import { NotFoundError, ConflictError, AppError } from "../shared/errors.js";
import {
  AUCTION_TRANSITIONS,
  type AuctionState,
  type LotState,
  type RegistrationState,
} from "../shared/constants.js";
import { getJurisdictionRules } from "../jurisdictions/jurisdictions.service.js";
import { assertPermission, type AuthContext } from "../auth/rbac.js";
import { createAwardsForAuction } from "./awards.service.js";

export interface AuctionRecord {
  id: string;
  title: string;
  jurisdictionId: string | null;
  state: AuctionState;
  startsAt: string | null;
  endsAt: string | null;
  published: boolean;
}

export async function listAuctions(filters: {
  state?: AuctionState;
  jurisdictionId?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ items: AuctionRecord[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  let i = 1;
  if (filters.state) {
    where.push(`status = $${i++}`);
    params.push(filters.state);
  }
  if (filters.jurisdictionId) {
    where.push(`jurisdiction_id = $${i++}`);
    params.push(filters.jurisdictionId);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { rows: countRows } = await getPool().query(
    `SELECT count(*)::int AS c FROM auctions ${whereSql}`,
    params,
  );
  const total = countRows[0].c;
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  const { rows } = await getPool().query(
    `SELECT id, title, jurisdiction_id, status, starts_at, ends_at, published
     FROM auctions ${whereSql} ORDER BY created_at DESC LIMIT $${i++} OFFSET $${i++}`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return { items: rows.map(mapAuction), total };
}

export interface PublicCounty {
  id: string;
  name: string;
  state: string;
}

export interface PublicAuction {
  id: string;
  title: string;
  status: AuctionState;
  startsAt: string | null;
  endsAt: string | null;
  county: PublicCounty | null;
  lienCount: number;
  totalTaxesOwed: number;
}

export interface PublicHomeProperty {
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
  status: "active";
  auction_id: string;
  auction_title: string;
  auction_starts_at: string | null;
  auction_ends_at: string | null;
  auction_status: AuctionState;
}

export interface PublicHomeSummary {
  totalProperties: number;
  totalCounties: number;
  totalTaxesOwed: number;
  nextStartsAt: string | null;
  matchingProperties: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counties: string[];
  properties: PublicHomeProperty[];
  featuredProperty: PublicHomeProperty | null;
}

export interface PublicHomeSummaryOptions {
  page: number;
  pageSize: number;
  search?: string;
  county?: string;
  type?: string;
  amount?: string;
  featuredLotId?: string;
}

function mapPublicHomeProperty(property: Record<string, unknown>): PublicHomeProperty {
  const asIso = (value: unknown) =>
    value == null ? null : new Date(value as string | number | Date).toISOString();
  return {
    lien_id: String(property.lien_id),
    property_id: property.property_id == null ? null : String(property.property_id),
    parcel_id: property.parcel_id == null ? null : String(property.parcel_id),
    address: property.address == null ? null : String(property.address),
    city: property.city == null ? null : String(property.city),
    state: property.state == null ? null : String(property.state),
    zip: property.zip == null ? null : String(property.zip),
    property_type: property.property_type == null ? null : String(property.property_type),
    description: property.description == null ? null : String(property.description),
    image_url: property.image_url == null ? null : String(property.image_url),
    county: String(property.county ?? "—"),
    taxes_owed: Number(property.taxes_owed) || 0,
    min_bid: Number(property.min_bid) || 0,
    starting_rate: Number(property.starting_rate) || 0,
    current_rate: property.current_rate == null ? null : Number(property.current_rate),
    status: "active",
    auction_id: String(property.auction_id),
    auction_title: String(property.auction_title),
    auction_starts_at: asIso(property.auction_starts_at),
    auction_ends_at: asIso(property.auction_ends_at),
    auction_status: String(property.auction_status) as AuctionState,
  };
}

export async function getPublicHomeSummary(
  options: PublicHomeSummaryOptions,
): Promise<PublicHomeSummary> {
  const search = options.search?.trim();
  const escapedSearch = search
    ? `%${search.replace(/[\\%_]/g, "\\$&")}%`
    : null;
  const { rows } = await getPool().query(
    `WITH upcoming_auctions AS (
       SELECT a.id, a.title, a.status, a.starts_at, a.ends_at, a.created_at,
              j.id AS jurisdiction_id, j.name AS county_name, s.code AS county_state
       FROM auctions a
       LEFT JOIN jurisdictions j ON j.id = a.jurisdiction_id
       LEFT JOIN states s ON s.id = j.state_id
       WHERE a.status IN ('scheduled','registration_open','registration_closed','live')
     ),
     visible_lots AS (
       SELECT al.id AS lien_id, al.property_id, al.parcel_id, al.lot_number,
              al.taxes_owed, al.starting_rate, al.current_rate, al.created_at AS lot_created_at,
              p.address, p.city, p.state, p.postal_code, p.property_type, p.image_data AS image_url,
              a.id AS auction_id, a.title AS auction_title, a.status AS auction_status,
              a.starts_at AS auction_starts_at, a.ends_at AS auction_ends_at,
              a.created_at AS auction_created_at, a.jurisdiction_id,
              a.county_name, a.county_state
       FROM upcoming_auctions a
       JOIN auction_lots al ON al.auction_id = a.id
       LEFT JOIN properties p ON p.id = al.property_id
       WHERE al.status NOT IN ('cancelled','withdrawn','archived')
         AND al.is_visible = true
         AND (al.property_id IS NULL OR p.is_visible = true)
     ),
     public_lots AS (
       SELECT lien_id, property_id, parcel_id, address, city, state, postal_code AS zip,
              property_type, property_type AS description, image_url,
              COALESCE(county_name, '—') AS county, taxes_owed, taxes_owed AS min_bid,
              starting_rate, current_rate, 'active'::text AS status, auction_id,
              auction_title, auction_starts_at, auction_ends_at, auction_status,
              auction_created_at, lot_number, lot_created_at
       FROM visible_lots
     ),
     filtered_lots AS (
       SELECT * FROM public_lots
       WHERE ($3::text IS NULL OR
              COALESCE(address, '') ILIKE $3 ESCAPE chr(92) OR
              COALESCE(city, '') ILIKE $3 ESCAPE chr(92) OR
              COALESCE(state, '') ILIKE $3 ESCAPE chr(92) OR
              COALESCE(zip, '') ILIKE $3 ESCAPE chr(92) OR
              county ILIKE $3 ESCAPE chr(92) OR
              COALESCE(parcel_id, '') ILIKE $3 ESCAPE chr(92))
         AND ($4::text IS NULL OR county = $4)
         AND ($5::text IS NULL OR property_type = $5)
         AND ($6::text IS NULL OR
              ($6 = 'lt5' AND taxes_owed < 500000) OR
              ($6 = '5to15' AND taxes_owed >= 500000 AND taxes_owed <= 1500000) OR
              ($6 = 'gt15' AND taxes_owed > 1500000))
     ),
     property_totals AS (
       SELECT COUNT(*)::int AS total_properties,
              COALESCE(SUM(taxes_owed), 0)::bigint AS total_taxes_owed
       FROM public_lots
     ),
     filtered_totals AS (
       SELECT COUNT(*)::int AS matching_properties FROM filtered_lots
     ),
     auction_totals AS (
       SELECT COUNT(DISTINCT (county_name, county_state))
                FILTER (WHERE jurisdiction_id IS NOT NULL)::int AS total_counties,
              MIN(starts_at) FILTER (WHERE starts_at > now()) AS next_starts_at
       FROM upcoming_auctions
     ),
     page_lots AS (
       SELECT * FROM filtered_lots
       ORDER BY auction_starts_at ASC NULLS FIRST, auction_created_at DESC,
                lot_number NULLS LAST, lot_created_at
       LIMIT $1 OFFSET $2
     )
     SELECT property_totals.total_properties, property_totals.total_taxes_owed,
            auction_totals.total_counties, auction_totals.next_starts_at,
            filtered_totals.matching_properties,
            COALESCE(
              (SELECT jsonb_agg(county ORDER BY county)
               FROM (SELECT DISTINCT county FROM public_lots WHERE county <> '—') available_counties),
              '[]'::jsonb
            ) AS counties,
            COALESCE(
              (SELECT jsonb_agg(
                to_jsonb(page_lots) - 'auction_created_at' - 'lot_number' - 'lot_created_at'
                ORDER BY auction_starts_at ASC NULLS FIRST, auction_created_at DESC,
                         lot_number NULLS LAST, lot_created_at
              ) FROM page_lots),
              '[]'::jsonb
            ) AS properties,
            (SELECT to_jsonb(featured)
                    - 'auction_created_at' - 'lot_number' - 'lot_created_at'
             FROM public_lots featured
             WHERE featured.lien_id::text = $7::text
             LIMIT 1) AS featured_property
     FROM property_totals
     CROSS JOIN auction_totals
     CROSS JOIN filtered_totals`,
    [
      options.pageSize,
      (options.page - 1) * options.pageSize,
      escapedSearch,
      options.county || null,
      options.type || null,
      options.amount || null,
      options.featuredLotId || null,
    ],
  );

  const row = rows[0] as Record<string, unknown>;
  const asIso = (value: unknown) =>
    value == null ? null : new Date(value as string | number | Date).toISOString();
  const properties = (row.properties ?? []) as Array<Record<string, unknown>>;
  const matchingProperties = Number(row.matching_properties) || 0;

  return {
    totalProperties: Number(row.total_properties) || 0,
    totalCounties: Number(row.total_counties) || 0,
    totalTaxesOwed: Number(row.total_taxes_owed) || 0,
    nextStartsAt: asIso(row.next_starts_at),
    matchingProperties,
    page: options.page,
    pageSize: options.pageSize,
    totalPages: Math.max(1, Math.ceil(matchingProperties / options.pageSize)),
    counties: (row.counties ?? []) as string[],
    properties: properties.map(mapPublicHomeProperty),
    featuredProperty:
      row.featured_property && typeof row.featured_property === "object"
        ? mapPublicHomeProperty(row.featured_property as Record<string, unknown>)
        : null,
  };
}

const PUBLIC_AUCTION_SQL = `
  SELECT a.id, a.title, a.status, a.starts_at, a.ends_at,
         j.id AS j_id, j.name AS j_name, s.code AS j_state,
         COUNT(al.id) FILTER (WHERE al.status NOT IN ('cancelled','withdrawn','archived') AND al.is_visible AND (al.property_id IS NULL OR ap.is_visible))::int AS lien_count,
         COALESCE(SUM(al.taxes_owed) FILTER (WHERE al.status NOT IN ('cancelled','withdrawn','archived') AND al.is_visible AND (al.property_id IS NULL OR ap.is_visible)), 0)::bigint AS total_taxes
  FROM auctions a
  LEFT JOIN jurisdictions j ON j.id = a.jurisdiction_id
  LEFT JOIN states s ON s.id = j.state_id
  LEFT JOIN auction_lots al ON al.auction_id = a.id
  LEFT JOIN properties ap ON ap.id = al.property_id
`;

function mapPublicAuction(r: Record<string, unknown>): PublicAuction {
  return {
    id: r.id as string,
    title: r.title as string,
    status: r.status as AuctionState,
    startsAt: r.starts_at ? new Date(r.starts_at as string).toISOString() : null,
    endsAt: r.ends_at ? new Date(r.ends_at as string).toISOString() : null,
    county: r.j_id ? { id: r.j_id as string, name: r.j_name as string, state: r.j_state as string } : null,
    lienCount: Number(r.lien_count) || 0,
    totalTaxesOwed: Number(r.total_taxes) || 0,
  };
}

export async function listPublicAuctions(): Promise<PublicAuction[]> {
  const { rows } = await getPool().query(
    `${PUBLIC_AUCTION_SQL}
     WHERE a.status NOT IN ('draft','archived','cancelled')
     GROUP BY a.id, j.id, s.code
     ORDER BY a.starts_at ASC NULLS LAST, a.created_at DESC`,
  );
  return rows.map(mapPublicAuction);
}

export async function getPublicAuction(id: string): Promise<PublicAuction> {
  const { rows } = await getPool().query(
    `${PUBLIC_AUCTION_SQL}
     WHERE a.id = $1
     GROUP BY a.id, j.id, s.code`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("Auction not found");
  return mapPublicAuction(rows[0]);
}

export async function getAuction(id: string): Promise<AuctionRecord> {
  const { rows } = await getPool().query(
    `SELECT id, title, jurisdiction_id, status, starts_at, ends_at, published FROM auctions WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("Auction not found");
  return mapAuction(rows[0]);
}

function mapAuction(r: Record<string, unknown>): AuctionRecord {
  return {
    id: r.id as string,
    title: r.title as string,
    jurisdictionId: (r.jurisdiction_id as string) ?? null,
    state: r.status as AuctionState,
    startsAt: r.starts_at ? new Date(r.starts_at as string).toISOString() : null,
    endsAt: r.ends_at ? new Date(r.ends_at as string).toISOString() : null,
    published: r.published as boolean,
  };
}

export async function createAuction(
  input: { title: string; jurisdictionId?: string; startsAt?: string; endsAt?: string },
  actorId: string,
): Promise<string> {
  if (!input.title) throw new AppError("VALIDATION_ERROR", "Title is required", 422);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO auctions (title, jurisdiction_id, starts_at, ends_at, created_by, status)
       VALUES ($1,$2,$3,$4,$5,'draft') RETURNING id`,
      [
        input.title,
        input.jurisdictionId ?? null,
        input.startsAt ?? null,
        input.endsAt ?? null,
        actorId,
      ],
    );
    const auctionId = rows[0].id as string;
    if (input.jurisdictionId) {
      try {
        const rules = await getJurisdictionRules(input.jurisdictionId);
        await client.query(
          `INSERT INTO auction_rule_snapshots (auction_id, jurisdiction_id, rules_json)
           VALUES ($1,$2,$3)`,
          [auctionId, input.jurisdictionId, JSON.stringify(rules)],
        );
      } catch {
        // rules optional; snapshot best-effort
      }
    }
    await client.query(
      `INSERT INTO auction_events (auction_id, event_type, actor_id, payload)
       VALUES ($1,'created',$2,$3)`,
      [auctionId, actorId, JSON.stringify({ title: input.title })],
    );
    return auctionId;
  });
}

export async function transitionAuction(
  auctionId: string,
  to: AuctionState,
  actorId: string,
): Promise<AuctionRecord> {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT status FROM auctions WHERE id = $1 ${"FOR UPDATE"}`,
      [auctionId],
    );
    if (!rows[0]) throw new NotFoundError("Auction not found");
    const from = rows[0].status as AuctionState;
    if (from === to) return mapAuction(rows[0]);
    const allowed = AUCTION_TRANSITIONS[from] ?? [];
    if (!allowed.includes(to)) {
      throw new ConflictError(`Invalid auction state transition: ${from} -> ${to}`, {
        from,
        to,
        allowed,
      });
    }
    await client.query(`UPDATE auctions SET status = $1, updated_at = now() WHERE id = $2`, [to, auctionId]);
    await client.query(
      `INSERT INTO auction_events (auction_id, event_type, actor_id, payload)
       VALUES ($1,$2,$3,$4)`,
      [auctionId, `transition:${to}`, actorId, JSON.stringify({ from, to })],
    );
    return getAuction(auctionId);
  });
}

// Convenience wrappers
export const publishAuction = (id: string, actor: string) => transitionAuction(id, "scheduled", actor);
export const openRegistration = (id: string, actor: string) => transitionAuction(id, "registration_open", actor);
export const closeRegistration = (id: string, actor: string) => transitionAuction(id, "registration_closed", actor);
export const startAuction = (id: string, actor: string) => transitionAuction(id, "live", actor);
export const pauseAuction = (id: string, actor: string) => transitionAuction(id, "paused", actor);
export const resumeAuction = (id: string, actor: string) => transitionAuction(id, "live", actor);
export const closeAuction = (id: string, actor: string) => transitionAuction(id, "closing", actor);
export async function finalizeResults(auctionId: string, actor: string): Promise<AuctionRecord> {
  const auction = await getAuction(auctionId);
  let state = auction.state;
  if (state === "closing") {
    await transitionAuction(auctionId, "results_processing", actor);
    state = "results_processing";
  }
  const finalized = await transitionAuction(auctionId, "results_finalized", actor);
  await createAwardsForAuction(auctionId, actor);
  return finalized;
}
export const settleAuction = (id: string, actor: string) => transitionAuction(id, "settlement", actor);
export const archiveAuction = (id: string, actor: string) => transitionAuction(id, "archived", actor);
export const cancelAuction = (id: string, actor: string) => transitionAuction(id, "cancelled", actor);

const LOT_TRANSITIONS: Record<LotState, LotState[]> = {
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

export async function createLot(
  auctionId: string,
  input: {
    propertyId?: string;
    parcelId?: string;
    lotNumber?: string;
    startingRate: number;
    minimumRate?: number;
    rateIncrement?: number;
    ratePrecision?: number;
    taxesOwed?: number;
    taxYear?: number;
    redemptionPeriodMonths?: number;
  },
): Promise<string> {
  const { rows } = await getPool().query(
    `INSERT INTO auction_lots
       (auction_id, property_id, parcel_id, lot_number, status, starting_rate, current_rate, minimum_rate, rate_increment, rate_precision, taxes_owed, tax_year, redemption_period_months)
     VALUES ($1,$2,$3,$4,'draft',$5,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [
      auctionId,
      input.propertyId ?? null,
      input.parcelId ?? null,
      input.lotNumber ?? null,
      input.startingRate,
      input.minimumRate ?? 0,
      input.rateIncrement ?? 0.25,
      input.ratePrecision ?? 2,
      input.taxesOwed ?? 0,
      input.taxYear ?? null,
      input.redemptionPeriodMonths ?? 24,
    ],
  );
  return rows[0].id as string;
}

export async function listLots(auctionId: string, opts: { includeHidden?: boolean } = {}) {
  const publicFilter = opts.includeHidden
    ? ""
    : "AND al.is_visible = true AND (al.property_id IS NULL OR p.is_visible = true)";
  const { rows } = await getPool().query(
    `SELECT al.id, al.auction_id, al.property_id, al.parcel_id, al.lot_number,
            al.status, al.starting_rate, al.current_rate, al.minimum_rate,
            al.taxes_owed, al.tax_year, al.redemption_period_months, al.is_visible,
            p.address, p.city, p.state, p.postal_code, p.property_type, p.assessed_value,
            p.image_data AS image_url
     FROM auction_lots al
     LEFT JOIN properties p ON p.id = al.property_id
     WHERE al.auction_id = $1 ${publicFilter}
     ORDER BY al.lot_number NULLS LAST, al.created_at`,
    [auctionId],
  );
  return rows;
}

export async function getLot(id: string) {
  const { rows } = await getPool().query(`SELECT * FROM auction_lots WHERE id = $1`, [id]);
  if (!rows[0]) throw new NotFoundError("Lot not found");
  return rows[0];
}

export async function transitionLot(lotId: string, to: LotState, actorId: string) {
  return transaction(async (client) => {
    const { rows } = await client.query(`SELECT status FROM auction_lots WHERE id = $1 FOR UPDATE`, [lotId]);
    if (!rows[0]) throw new NotFoundError("Lot not found");
    const from = rows[0].status as LotState;
    if (!LOT_TRANSITIONS[from].includes(to)) {
      throw new ConflictError(`Invalid lot state transition: ${from} -> ${to}`);
    }
    await client.query(`UPDATE auction_lots SET status = $1, updated_at = now() WHERE id = $2`, [to, lotId]);
  });
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------
export async function registerForAuction(
  auctionId: string,
  ctx: AuthContext,
): Promise<{ registrationId: string; status: RegistrationState }> {
  const auction = await getAuction(auctionId);
  if (auction.state !== "registration_open") {
    throw new ConflictError("Registration is not open for this auction", { auctionState: auction.state });
  }
  const rules = auction.jurisdictionId ? await getJurisdictionRules(auction.jurisdictionId).catch(() => null) : null;
  if (rules?.kycRequired) {
    const { rows } = await getPool().query(`SELECT status FROM kyc_verifications WHERE user_id = $1`, [ctx.userId]);
    if (!rows[0] || rows[0].status !== "verified") {
      throw new AppError("KYC_REQUIRED", "KYC verification required to register", 409);
    }
  }
  return transaction(async (client) => {
    const existing = await client.query(
      `SELECT id, status FROM auction_registrations WHERE auction_id = $1 AND user_id = $2`,
      [auctionId, ctx.userId],
    );
    if (existing.rows.length > 0 && existing.rows[0].status !== "cancelled" && existing.rows[0].status !== "rejected") {
      throw new ConflictError("Already registered for this auction");
    }
    const status: RegistrationState = rules?.registrationRequired === false ? "approved" : "pending";
    const { rows } = await client.query(
      `INSERT INTO auction_registrations (auction_id, user_id, status)
       VALUES ($1,$2,$3)
       ON CONFLICT (auction_id, user_id) DO UPDATE SET status = $3, reviewed_at = NULL
       RETURNING id, status`,
      [auctionId, ctx.userId, status],
    );
    return { registrationId: rows[0].id as string, status: rows[0].status as RegistrationState };
  });
}

export async function reviewRegistration(
  registrationId: string,
  approve: boolean,
  reviewerId: string,
): Promise<void> {
  await transaction(async (client) => {
    const { rows } = await client.query(`SELECT id FROM auction_registrations WHERE id = $1 FOR UPDATE`, [
      registrationId,
    ]);
    if (!rows[0]) throw new NotFoundError("Registration not found");
    await client.query(
      `UPDATE auction_registrations SET status = $1, reviewed_by = $2, reviewed_at = now() WHERE id = $3`,
      [approve ? "approved" : "rejected", reviewerId, registrationId],
    );
  });
}

export async function getRegistrationEligibility(auctionId: string, ctx: AuthContext) {
  const auction = await getAuction(auctionId);
  const reasons: string[] = [];
  if (auction.state !== "registration_open") reasons.push("registration_closed");
  const rules = auction.jurisdictionId ? await getJurisdictionRules(auction.jurisdictionId).catch(() => null) : null;
  if (rules?.kycRequired) {
    const { rows } = await getPool().query(`SELECT status FROM kyc_verifications WHERE user_id = $1`, [ctx.userId]);
    if (!rows[0] || rows[0].status !== "verified") reasons.push("kyc_required");
  }
  return { eligible: reasons.length === 0, reasons };
}
