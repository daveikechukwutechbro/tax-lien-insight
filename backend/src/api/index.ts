import { Hono, type Context } from "hono";
import { setCookie } from "hono/cookie";
import { AuthContext } from "../auth/rbac.js";
import { cookieOptions } from "../auth/session.js";
import {
  ok,
  fail,
  type ApiEnvelope,
} from "../shared/api.js";
import { AppError, toAppError, ValidationError, NotFoundError, ConflictError, ForbiddenError } from "../shared/errors.js";
import { config } from "../shared/config.js";
import { logger, type LogMeta } from "../shared/logger.js";
import {
  authMiddleware,
  getAuth,
  requireUser,
  requirePermission,
  requireAdmin,
} from "./middleware.js";
import {
  registerUser,
  loginUser,
  verifyEmail,
  requestPasswordReset,
  resetPassword,
  resendVerification,
  bootstrapAdmin,
  getCurrentUser,
  revokeUserSessions,
  type MeUser,
} from "../auth/auth.service.js";
import { assignRole, revokeRole, isAdmin } from "../auth/rbac.js";
import { isEmailConfigured } from "../providers/email/index.js";
import {
  listStates,
  listStatesAdmin,
  listJurisdictions,
  listJurisdictionsAdmin,
  getJurisdiction,
  getJurisdictionRules,
  createJurisdiction,
  updateJurisdiction,
} from "../jurisdictions/jurisdictions.service.js";
import {
  getSiteContent,
  upsertSiteContent,
  listSiteContent,
  checkContentSlug,
} from "../content/content.service.js";
import {
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
} from "../properties/properties.service.js";
import {
  listAuctions,
  getAuction,
  listPublicAuctions,
  getPublicAuction,
  getPublicHomeSummary,
  createAuction,
  publishAuction,
  openRegistration,
  closeRegistration,
  startAuction,
  pauseAuction,
  resumeAuction,
  closeAuction,
  finalizeResults,
  settleAuction,
  archiveAuction,
  cancelAuction,
  createLot,
  listLots,
  transitionLot,
  registerForAuction,
  reviewRegistration,
  getRegistrationEligibility,
} from "../auctions/auctions.service.js";
import { listAwardsForAuction, listAwardsForUser } from "../auctions/awards.service.js";
import { placeBid, listBidsForLot, getUserBids } from "../bids/bids.service.js";
import { getAccount, getSummary, adjustBalance } from "../funds/funds.service.js";
import {
  issueCertificate,
  verifyCertificate,
  revokeCertificate,
  listCertificates,
} from "../certificates/certificates.service.js";
import {
  createRedemption,
  payRedemption,
  completeRedemption,
  listRedemptions,
} from "../redemptions/redemptions.service.js";
import { submitKyc, reviewKyc, listKyc } from "../kyc/kyc.service.js";
import {
  listNotifications,
  dispatchEvent,
  countUnreadNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "../notifications/notifications.service.js";
import { sendBroadcast, listBroadcasts, getBroadcast } from "../notifications/broadcast.service.js";
import { getUserActivity } from "../activity/activity.service.js";
import { getDocumentUrl } from "../documents/documents.service.js";
import { storeDocument } from "../providers/storage/index.js";
import { createHash } from "node:crypto";
import { listAudit, writeAudit, recordAdminAction } from "../audit/audit.service.js";
import { getPool, transaction } from "../db/pool.js";
import { cachePublicResponse, invalidatePublicResponseCache } from "./public-cache.js";
import {
  approveVoucherSubmission,
  creditApprovedVoucher,
  createVoucherSubmission,
  getAdminVoucherSubmission,
  getPublicVoucherCatalogLogoUrl,
  getVoucherReceiptUrl,
  listAdminVoucherCatalog,
  listAdminVoucherSubmissions,
  listMyVoucherSubmissions,
  listPublicVoucherCatalog,
  markAwaitingExchange,
  rejectVoucherSubmission,
  revealVoucherCode,
  saveVoucherCatalog,
  startVoucherReview,
  uploadVoucherCatalogLogo,
  type VoucherCatalogInput,
  type VoucherSubmissionInput,
} from "../vouchers/vouchers.service.js";

function json<T>(data: T, meta: Record<string, unknown> = {}): ApiEnvelope<T> {
  return ok(data, meta);
}

// Money is stored as integer cents; dashboard metrics expose it as a fixed 2-decimal
// string ("0.00") per API contract. Never float-parse in the response path.
function centsToDollars(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return (safe / 100).toFixed(2);
}

function positiveIntQuery(
  value: string | undefined,
  fallback: number,
  maximum: number,
  label: string,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new ValidationError(`${label} must be an integer between 1 and ${maximum}`);
  }
  return parsed;
}

function isPublicRead(c: Context): boolean {
  if (c.req.method !== "GET") return false;
  const path = c.req.path;
  return (
    path === "/api/v1/health" ||
    path === "/api/v1/states" ||
    path === "/api/v1/jurisdictions" ||
    path === "/api/v1/properties" ||
    path === "/api/v1/auctions" ||
    path === "/api/v1/public/home-summary" ||
    path === "/api/v1/public/vouchers/catalog" ||
    /^\/api\/v1\/public\/vouchers\/catalog\/[^/]+\/logo$/.test(path) ||
    /^\/api\/v1\/jurisdictions\/[^/]+\/rules$/.test(path) ||
    /^\/api\/v1\/properties\/[^/]+$/.test(path) ||
    /^\/api\/v1\/auctions\/[^/]+$/.test(path) ||
    (/^\/api\/v1\/auctions\/[^/]+\/lots$/.test(path) &&
      c.req.query("includeHidden") !== "1") ||
    /^\/api\/v1\/certificates\/[^/]+\/verify$/.test(path) ||
    /^\/api\/v1\/site-content\/[^/]+$/.test(path)
  );
}

function ip(c: any): string {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? c.req.header("x-real-ip") ?? "unknown";
}

// Simple in-memory rate limiter.
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(c: any, key: string, limit: number): boolean {
  const now = Date.now();
  const bucketKey = `${ip(c)}:${key}`;
  const bucket = rateBuckets.get(bucketKey);
  if (!bucket || bucket.resetAt < now) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count++;
  return true;
}

export function createApp(): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (isPublicRead(c)) await next();
    else await authMiddleware(c, next);

    if (c.res.ok) await invalidatePublicResponseCache(c.req.raw);
  });

  app.onError((err, c) => {
    const e = toAppError(err);
    logger.error("API error", { errorCode: e.code, route: c.req.path, method: c.req.method, userId: getAuth(c)?.userId });
    const status = e.httpStatus ?? 500;
    const body = fail(e.code, e.message, status, e.details, {});
    return c.json(body.body, status as 400);
  });

  // ---- Health ----
  app.get("/api/v1/health", async (c) => {
    let database = "ok";
    try {
      await getPool().query("SELECT 1");
    } catch {
      database = "error";
    }
    const emailConfigured = isEmailConfigured();
    const blockchainConfigured = Boolean(config.blockchainRpcUrl);
    const storageConfigured = Boolean(config.objectStorageBucket && config.objectStorageAccessKey);
    const degraded = database === "error";
    return c.json(
      ok({
        status: degraded ? "degraded" : "ok",
        database,
        auth: "ok",
        email: emailConfigured ? "configured" : "not_configured",
        blockchain: blockchainConfigured ? "configured" : "not_configured",
        storage: storageConfigured ? "configured" : "not_configured",
        jobs: "ok",
        timestamp: new Date().toISOString(),
      }),
    );
  });

  // ---- Auth ----
  app.post("/api/v1/auth/register", async (c) => {
    if (!rateLimit(c, "register", config.rateLimit.register)) {
      const f = fail("RATE_LIMITED", "Too many registration attempts", 429);
      return c.json(f.body, 429);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = await registerUser(body, { ip: ip(c), userAgent: c.req.header("user-agent") ?? "" });
    return c.json(json(res), 201);
  });

  app.post("/api/v1/auth/login", async (c) => {
    if (!rateLimit(c, "login", config.rateLimit.login)) {
      const f = fail("RATE_LIMITED", "Too many login attempts", 429);
      return c.json(f.body, 429);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = await loginUser(body.email, body.password, { ip: ip(c), userAgent: c.req.header("user-agent") ?? "" });
    setCookie(c, config.sessionCookieName, res.token, { ...cookieOptions(), maxAge: config.sessionTtlSeconds });
    return c.json(json({ userId: res.userId }));
  });

  app.post("/api/v1/auth/logout", async (c) => {
    const token = c.req.header("cookie");
    // best-effort; rely on cookie from context
    const ctx = getAuth(c);
    if (ctx) await revokeUserSessions(ctx.userId).catch(() => {});
    setCookie(c, config.sessionCookieName, "", { ...cookieOptions(), maxAge: 0 });
    return c.json(json({ success: true }));
  });

  app.post("/api/v1/auth/verify-email", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    await verifyEmail({ token: body.token, code: body.code });
    return c.json(json({ verified: true }));
  });

  app.post("/api/v1/auth/resend-verification", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!body.email) throw new ValidationError("Email is required");
    const res = await resendVerification(body.email);
    return c.json(json(res));
  });

  app.post("/api/v1/auth/request-password-reset", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!body.email) throw new ValidationError("Email is required");
    const res = await requestPasswordReset(body.email);
    return c.json(json(res));
  });

  app.post("/api/v1/auth/reset-password", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    await resetPassword(body.token, body.password);
    return c.json(json({ reset: true }));
  });

  app.post("/api/v1/admin/bootstrap", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const res = await bootstrapAdmin(body.secret, body.email);
    return c.json(json(res), 201);
  });

  // ---- Me ----
  app.get("/api/v1/me", async (c) => {
    const ctx = requireUser(c);
    const user = await getCurrentUser(ctx.userId);
    return c.json(json(user as MeUser));
  });

  app.patch("/api/v1/me/profile", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    await getPool().query(
      `UPDATE users SET full_name = COALESCE($1, full_name), updated_at = now() WHERE id = $2`,
      [body.fullName ?? null, ctx.userId],
    );
    await getPool().query(
      `UPDATE profiles SET
         phone = COALESCE($1, phone),
         address_line = COALESCE($2, address_line),
         city = COALESCE($3, city),
         state = COALESCE($4, state),
         postal_code = COALESCE($5, postal_code),
         country = COALESCE($6, country),
         avatar_data = COALESCE($7, avatar_data),
         updated_at = now()
       WHERE user_id = $8`,
      [
        body.phone ?? null,
        body.addressLine ?? null,
        body.city ?? null,
        body.state ?? null,
        body.postalCode ?? null,
        body.country ?? null,
        body.avatarData ?? null,
        ctx.userId,
      ],
    );
    const user = await getCurrentUser(ctx.userId);
    return c.json(json(user as MeUser));
  });

  app.get("/api/v1/me/dashboard", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `WITH bid_totals AS (
         SELECT COUNT(*)::int AS bid_count,
                COUNT(*) FILTER (WHERE status IN ('accepted','winning'))::int AS active_bids,
                COUNT(*) FILTER (WHERE status = 'winning')::int AS winning_bids,
                COUNT(*) FILTER (WHERE status = 'outbid')::int AS outbid_bids,
                COUNT(*) FILTER (WHERE status = 'lost')::int AS lost_bids
         FROM bids WHERE user_id = $1
       ),
       award_totals AS (
         SELECT COUNT(*)::int AS award_count,
                COALESCE(SUM(principal_amount), 0)::bigint AS principal_value
         FROM awards WHERE user_id = $1
       ),
       certificate_totals AS (
         SELECT COUNT(*)::int AS certificate_count,
                COUNT(*) FILTER (WHERE status IN ('issued','verified'))::int AS active_certificates,
                COUNT(*) FILTER (WHERE status = 'redeemed')::int AS redeemed_certificates
         FROM certificates WHERE holder_id = $1
       ),
       redemption_totals AS (
         SELECT COUNT(*) FILTER (WHERE status IN ('active','payment_pending'))::int AS active_redemptions,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_redemptions
         FROM redemptions WHERE holder_id = $1
       ),
       invoice_totals AS (
         SELECT COALESCE(SUM(total) FILTER (WHERE status = 'paid'), 0)::bigint AS paid_invoices,
                COALESCE(SUM(total) FILTER (WHERE status <> 'paid' AND status <> 'cancelled'), 0)::bigint AS pending_invoices
         FROM invoices WHERE user_id = $1
       )
       SELECT f.id AS account_id,
              COALESCE(f.available_balance, 0)::bigint AS available,
              COALESCE(f.held_balance, 0)::bigint AS held,
              COALESCE(f.pending_balance, 0)::bigint AS pending,
              bid_totals.*,
              award_totals.*,
              certificate_totals.*,
              redemption_totals.*,
              invoice_totals.*
       FROM (SELECT $1::uuid AS user_id) request_user
       LEFT JOIN funds_accounts f ON f.user_id = request_user.user_id AND f.currency = 'USDC'
       CROSS JOIN bid_totals
       CROSS JOIN award_totals
       CROSS JOIN certificate_totals
       CROSS JOIN redemption_totals
       CROSS JOIN invoice_totals`,
      [ctx.userId],
    );
    const summary = rows[0];
    return c.json(
      json({
        bids: {
          count: Number(summary.bid_count) || 0,
          active: Number(summary.active_bids) || 0,
          winning: Number(summary.winning_bids) || 0,
          outbid: Number(summary.outbid_bids) || 0,
          lost: Number(summary.lost_bids) || 0,
        },
        awards: {
          count: Number(summary.award_count) || 0,
          principalValue: centsToDollars(Number(summary.principal_value) || 0),
        },
        funds: {
          available: centsToDollars(Number(summary.available) || 0),
          held: centsToDollars(Number(summary.held) || 0),
          pending: centsToDollars(Number(summary.pending) || 0),
        },
        payments: {
          pending: centsToDollars(Number(summary.pending_invoices) || 0),
          paid: centsToDollars(Number(summary.paid_invoices) || 0),
        },
        certificates: {
          issued: Number(summary.certificate_count) || 0,
          active: Number(summary.active_certificates) || 0,
          redeemed: Number(summary.redeemed_certificates) || 0,
        },
        redemptions: {
          active: Number(summary.active_redemptions) || 0,
          completed: Number(summary.completed_redemptions) || 0,
          realizedInterest: "0.00",
        },
      }),
    );
  });

  // ---- Reference data ----
  app.get("/api/v1/states", async (c) =>
    cachePublicResponse(c.req.raw, async () => c.json(json(await listStates())), 300),
  );
  app.get("/api/v1/jurisdictions", async (c) => {
    return cachePublicResponse(
      c.req.raw,
      async () => c.json(json(await listJurisdictions(c.req.query("stateId")))),
      300,
    );
  });
  app.get("/api/v1/jurisdictions/:id/rules", async (c) => {
    return cachePublicResponse(
      c.req.raw,
      async () => c.json(json(await getJurisdictionRules(c.req.param("id")))),
      300,
    );
  });

  // ---- Properties ----
  app.get("/api/v1/properties", async (c) => {
    return cachePublicResponse(
      c.req.raw,
      async () => {
        const page = Math.max(1, Number(c.req.query("page")) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(c.req.query("pageSize")) || 20));
        const items = await listProperties({
          state: c.req.query("state") ?? undefined,
          city: c.req.query("city") ?? undefined,
          type: c.req.query("type") ?? undefined,
          search: c.req.query("search") ?? undefined,
          jurisdictionId: c.req.query("jurisdictionId") ?? undefined,
          page,
          pageSize,
          upcomingOnly: c.req.query("upcomingOnly") === "1",
          visibleOnly: true,
        });
        return c.json(json(items.items, { total: items.total }));
      },
      30,
    );
  });
  app.get("/api/v1/properties/:id", async (c) =>
    cachePublicResponse(
      c.req.raw,
      async () => c.json(json(await getProperty(c.req.param("id"), { publicOnly: true }))),
      30,
    ),
  );
  app.post("/api/v1/admin/properties", async (c) => {
    const ctx = requirePermission(c, "property.create");
    const body = await c.req.json().catch(() => ({}));
    const id = await createProperty(body);
    return c.json(json({ id }), 201);
  });
  app.patch("/api/v1/admin/properties/:id", async (c) => {
    requirePermission(c, "property.edit");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    await updateProperty(id, body);
    return c.json(json({ id }));
  });
  app.get("/api/v1/admin/properties", async (c) => {
    requirePermission(c, "property.edit");
    const items = await listProperties({});
    return c.json(json(items.items, { total: items.total }));
  });
  app.delete("/api/v1/admin/properties/:id", async (c) => {
    requirePermission(c, "property.edit");
    const id = c.req.param("id");
    const { rows } = await getPool().query(`SELECT id FROM properties WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundError("Property not found");
    await getPool().query(`DELETE FROM properties WHERE id = $1`, [id]);
    return c.json(json({ id, deleted: true }));
  });

  // ---- Auctions ----
  app.get("/api/v1/public/home-summary", async (c) => {
    const search = c.req.query("search")?.trim() || undefined;
    const county = c.req.query("county")?.trim() || undefined;
    const type = c.req.query("type") || undefined;
    const amount = c.req.query("amount") || undefined;
    const featuredLotId = c.req.query("featuredLotId") || undefined;
    const page = positiveIntQuery(c.req.query("page"), 1, 10_000, "Page");
    const pageSize = positiveIntQuery(c.req.query("pageSize"), 24, 100, "Page size");
    if (search && search.length > 100) throw new ValidationError("Search cannot exceed 100 characters");
    if (county && county.length > 120) throw new ValidationError("County cannot exceed 120 characters");
    if (type && !["residential", "land", "commercial"].includes(type)) {
      throw new ValidationError("Unsupported property type");
    }
    if (amount && !["lt5", "5to15", "gt15"].includes(amount)) {
      throw new ValidationError("Unsupported amount filter");
    }
    if (featuredLotId && featuredLotId.length > 64) {
      throw new ValidationError("Featured lot identifier is invalid");
    }

    return cachePublicResponse(
      c.req.raw,
      async () => {
        try {
          const summary = await getPublicHomeSummary({
            page,
            pageSize,
            search,
            county,
            type,
            amount,
            featuredLotId,
          });
          return c.json(json(summary));
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown database error";
          const errorCode =
            typeof error === "object" && error !== null && "code" in error &&
            typeof error.code === "string"
              ? error.code
              : "UNKNOWN";
          logger.error("Public homepage summary query failed", {
            errorName: error instanceof Error ? error.name : "UnknownError",
            errorCode,
            errorMessage: message
              .replace(/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, "$1[redacted]@")
              .slice(0, 300),
          });
          throw new AppError(
            "INTERNAL_ERROR",
            "We're temporarily unable to load the upcoming auctions. Please try again shortly.",
            500,
          );
        }
      },
      30,
    );
  });
  app.get("/api/v1/public/vouchers/catalog", async (c) =>
    c.json(json(await listPublicVoucherCatalog())),
  );
  app.get("/api/v1/public/vouchers/catalog/:id/logo", async (c) => {
    const url = await getPublicVoucherCatalogLogoUrl(c.req.param("id"));
    c.header("Cache-Control", "public, max-age=240");
    return c.redirect(url, 302);
  });
  app.get("/api/v1/auctions", async (c) => {
    return cachePublicResponse(
      c.req.raw,
      async () => {
        const items = await listPublicAuctions();
        return c.json(json(items, { total: items.length }));
      },
      15,
    );
  });
  app.get("/api/v1/auctions/:id", async (c) =>
    cachePublicResponse(
      c.req.raw,
      async () => c.json(json(await getPublicAuction(c.req.param("id")))),
      15,
    ),
  );
  app.get("/api/v1/auctions/:id/lots", async (c) => {
    const includeHidden = c.req.query("includeHidden") === "1";
    if (includeHidden) {
      requirePermission(c, "property.edit");
      return c.json(json(await listLots(c.req.param("id"), { includeHidden })));
    }
    return cachePublicResponse(
      c.req.raw,
      async () => c.json(json(await listLots(c.req.param("id")))),
      15,
    );
  });
  app.post("/api/v1/auctions/:id/register", async (c) => {
    const ctx = requireUser(c);
    const res = await registerForAuction(c.req.param("id"), ctx);
    try {
      const auction = await getAuction(c.req.param("id"));
      await dispatchEvent(
        res.status === "approved" ? "AUCTION_REGISTRATION_APPROVED" : "AUCTION_REGISTRATION_SUBMITTED",
        { auctionId: c.req.param("id"), auctionTitle: auction.title, link: `/auctions/${c.req.param("id")}` },
        { userId: ctx.userId },
      );
    } catch (err) {
      logger.warn("Notification dispatch failed for auction registration", { error: (err as Error).message });
    }
    return c.json(json(res), 201);
  });
  app.get("/api/v1/auctions/:id/eligibility", async (c) => {
    const ctx = requireUser(c);
    const res = await getRegistrationEligibility(c.req.param("id"), ctx);
    return c.json(json(res));
  });
  app.post("/api/v1/admin/auctions", async (c) => {
    const ctx = requirePermission(c, "auction.create");
    const body = await c.req.json().catch(() => ({}));
    const id = await createAuction(body, ctx.userId);
    return c.json(json({ id }), 201);
  });
  app.patch("/api/v1/admin/auctions/:id", async (c) => {
    requirePermission(c, "auction.publish");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const fields: string[] = [];
    const values: unknown[] = [];
    const setText = (col: string, v: unknown) => {
      if (v === undefined) return;
      fields.push(`${col} = $${values.length + 1}`);
      values.push(v === "" ? null : v);
    };
    setText("title", body.title);
    setText("jurisdiction_id", body.jurisdictionId);
    setText("starts_at", body.startsAt);
    setText("ends_at", body.endsAt);
    if (fields.length === 0) return c.json(json({ id, updated: false }));
    fields.push("updated_at = now()");
    values.push(id);
    await getPool().query(`UPDATE auctions SET ${fields.join(", ")} WHERE id = $${values.length}`, values);
    return c.json(json({ id, updated: true }));
  });
  const transition = (fn: (id: string, actor: string) => Promise<any>, perm: string) =>
    app.post(`/api/v1/admin/auctions/:id/${fn.name.replace(/Auction$/, "")}`, async (c) => {
      const ctx = requirePermission(c, perm as any);
      const res = await fn(c.req.param("id"), ctx.userId);
      return c.json(json(res));
    });
  transition(publishAuction, "auction.publish");
  transition(openRegistration, "auction.publish");
  transition(closeRegistration, "auction.publish");
  transition(startAuction, "auction.close");
  transition(pauseAuction, "auction.pause");
  transition(resumeAuction, "auction.pause");
  transition(closeAuction, "auction.close");
  transition(finalizeResults, "auction.close");
  transition(settleAuction, "auction.close");
  transition(archiveAuction, "auction.close");
  transition(cancelAuction, "auction.close");

  // ---- Lots & bids ----
  app.post("/api/v1/admin/auctions/:id/lots", async (c) => {
    requirePermission(c, "auction.publish");
    const body = await c.req.json().catch(() => ({}));
    const lotId = await createLot(c.req.param("id"), {
      propertyId: body.propertyId,
      parcelId: body.parcelId,
      lotNumber: body.lotNumber,
      startingRate: Number(body.startingRate) || 0,
      minimumRate: body.minimumRate != null ? Number(body.minimumRate) : undefined,
      rateIncrement: body.rateIncrement != null ? Number(body.rateIncrement) : undefined,
      ratePrecision: body.ratePrecision != null ? Number(body.ratePrecision) : undefined,
      taxesOwed: body.taxesOwed != null ? Number(body.taxesOwed) : undefined,
      taxYear: body.taxYear != null ? Number(body.taxYear) : undefined,
      redemptionPeriodMonths: body.redemptionPeriodMonths != null ? Number(body.redemptionPeriodMonths) : undefined,
    });
    return c.json(json({ id: lotId }), 201);
  });
  app.patch("/api/v1/admin/auction-lots/:id", async (c) => {
    requirePermission(c, "auction.publish");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    if (body.status) {
      await transitionLot(id, body.status as any, requireUser(c).userId);
      return c.json(json({ id, status: body.status }));
    }
    const { rows } = await getPool().query(`SELECT id FROM auction_lots WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundError("Lot not found");
    const fields: string[] = [];
    const values: unknown[] = [];
    const num = (v: unknown, alt?: number) => (v === undefined || v === null || v === "" ? (alt ?? undefined) : Number(v));
    const set = (col: string, v: unknown, alt?: number) => {
      const n = num(v, alt);
      if (n === undefined) return;
      fields.push(`${col} = $${values.length + 1}`);
      values.push(n);
    };
    set("lot_number", body.lotNumber);
    set("parcel_id", body.parcelId);
    set("starting_rate", body.startingRate);
    set("current_rate", body.currentRate);
    set("minimum_rate", body.minimumRate);
    set("rate_increment", body.rateIncrement);
    set("rate_precision", body.ratePrecision);
    set("taxes_owed", body.taxesOwed);
    set("tax_year", body.taxYear);
    set("redemption_period_months", body.redemptionPeriodMonths);
    if (typeof body.isVisible === "boolean") {
      fields.push(`is_visible = $${values.length + 1}`);
      values.push(body.isVisible);
    }
    if (fields.length === 0) return c.json(json({ id, updated: false }));
    fields.push(`updated_at = now()`);
    values.push(id);
    await getPool().query(`UPDATE auction_lots SET ${fields.join(", ")} WHERE id = $${values.length}`, values);
    return c.json(json({ id, updated: true }));
  });
  app.delete("/api/v1/admin/auction-lots/:id", async (c) => {
    requirePermission(c, "auction.publish");
    const id = c.req.param("id");
    const { rows } = await getPool().query(`SELECT id FROM auction_lots WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundError("Lot not found");
    await getPool().query(`DELETE FROM auction_lots WHERE id = $1`, [id]);
    return c.json(json({ id, deleted: true }));
  });
  app.get("/api/v1/auction-lots/:id", async (c) => {
    const { rows } = await getPool().query(`SELECT * FROM auction_lots WHERE id=$1`, [c.req.param("id")]);
    if (!rows[0]) throw new NotFoundError("Lot not found");
    return c.json(json(rows[0]));
  });
  app.get("/api/v1/auction-lots/:id/eligibility", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT auction_id FROM auction_lots WHERE id=$1`, [c.req.param("id")]);
    if (!rows[0]) throw new NotFoundError("Lot not found");
    const res = await getRegistrationEligibility(rows[0].auction_id, ctx);
    return c.json(json(res));
  });
  app.post("/api/v1/auction-lots/:id/bids", async (c) => {
    const ctx = requireUser(c);
    if (!rateLimit(c, "bid", config.rateLimit.bid)) {
      return c.json(fail("RATE_LIMITED", "Too many bid attempts", 429).body, 429);
    }
    const body = await c.req.json().catch(() => ({}));
    const res = await placeBid(ctx, c.req.param("id"), {
      rate: Number(body.rate),
      amount: Math.round(Number(body.amount) * 100),
      idempotencyKey: body.idempotencyKey,
    });
    try {
      const { rows } = await getPool().query(
        `SELECT p.id AS property_id, al.auction_id FROM auction_lots al LEFT JOIN properties p ON p.id = al.property_id WHERE al.id = $1`,
        [c.req.param("id")],
      );
      const propertyId = rows[0]?.property_id;
      const auctionId = rows[0]?.auction_id;
      await dispatchEvent(
        "BID_PLACED",
        {
          lotId: c.req.param("id"),
          link: propertyId
            ? `/properties/${propertyId}?lot=${c.req.param("id")}`
            : auctionId
              ? `/auctions/${auctionId}?lot=${c.req.param("id")}`
              : "/auctions",
        },
        { userId: ctx.userId },
      );
    } catch (err) {
      logger.warn("Notification dispatch failed for bid", { error: (err as Error).message });
    }
    return c.json(json(res), 201);
  });
  app.get("/api/v1/auction-lots/:id/bids", async (c) => c.json(json(await listBidsForLot(c.req.param("id")))));

  // ---- My ----
  app.get("/api/v1/my/bids", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await getUserBids(ctx.userId)));
  });
  app.get("/api/v1/my/funds", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await getSummary(ctx.userId)));
  });
  app.get("/api/v1/my/notifications/unread-count", async (c) => {
    const ctx = requireUser(c);
    return c.json(json({ count: await countUnreadNotifications(ctx.userId) }));
  });
  app.get("/api/v1/my/notifications", async (c) => {
    const ctx = requireUser(c);
    const page = Number(c.req.query("page") ?? 1) || 1;
    const pageSize = Number(c.req.query("pageSize") ?? 20) || 20;
    const rows = await listNotifications(ctx.userId, page, pageSize);
    const unread = await countUnreadNotifications(ctx.userId);
    return c.json(json(rows, { total: Math.max(unread, rows.length), unread }));
  });
  app.patch("/api/v1/my/notifications/:id/read", async (c) => {
    const ctx = requireUser(c);
    const marked = await markNotificationRead(ctx.userId, c.req.param("id"));
    return c.json(json({ id: c.req.param("id"), read: marked }));
  });
  app.post("/api/v1/my/notifications/read-all", async (c) => {
    const ctx = requireUser(c);
    const marked = await markAllNotificationsRead(ctx.userId);
    return c.json(json({ marked }));
  });
  app.get("/api/v1/me/activity", async (c) => {
    const ctx = requireUser(c);
    const limit = Number(c.req.query("limit") ?? 30) || 30;
    return c.json(json(await getUserActivity(ctx.userId, limit)));
  });
  app.get("/api/v1/my/certificates", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await listCertificates({ holderId: ctx.userId })));
  });
  app.get("/api/v1/my/redemptions", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await listRedemptions({ holderId: ctx.userId })));
  });
  app.get("/api/v1/my/documents", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `SELECT id, resource_type, access_scope, created_at FROM documents WHERE owner_id=$1 ORDER BY created_at DESC`,
      [ctx.userId],
    );
    return c.json(json(rows));
  });
  app.get("/api/v1/my/watchlist", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `SELECT w.id, w.auction_id, w.lot_id, w.created_at,
              p.id AS property_id, p.address, p.city, p.state, p.postal_code,
              al.starting_rate, al.current_rate,
              a.starts_at AS auction_starts_at
       FROM watchlist w
       LEFT JOIN auction_lots al ON al.id = w.lot_id
       LEFT JOIN properties p ON p.id = al.property_id
       LEFT JOIN auctions a ON a.id = w.auction_id
       WHERE w.user_id = $1 ORDER BY w.created_at DESC`,
      [ctx.userId],
    );
    return c.json(json(rows));
  });
  app.get("/api/v1/my/saved-searches", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT * FROM saved_searches WHERE user_id=$1`, [ctx.userId]);
    return c.json(json(rows));
  });
  app.get("/api/v1/my/messages", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `SELECT m.* FROM messages m JOIN message_threads t ON t.id=m.thread_id WHERE $1 = ANY(t.participant_ids) ORDER BY m.created_at DESC LIMIT 50`,
      [ctx.userId],
    );
    return c.json(json(rows));
  });
  app.get("/api/v1/my/invoices", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT * FROM invoices WHERE user_id=$1 ORDER BY created_at DESC`, [ctx.userId]);
    return c.json(json(rows));
  });

  // ---- Watchlist ----
  async function notifyWatchChange(
    userId: string,
    lotId: string | null,
    auctionId: string | null,
    type: "PROPERTY_WATCHED" | "PROPERTY_UNWATCHED",
  ) {
    try {
      let propertyId: string | null = null;
      let address: string | null = null;
      if (lotId) {
        const { rows } = await getPool().query(
          `SELECT p.id, p.address FROM auction_lots al LEFT JOIN properties p ON p.id = al.property_id WHERE al.id = $1`,
          [lotId],
        );
        propertyId = rows[0]?.id ?? null;
        address = rows[0]?.address ?? null;
      }
      let auctionTitle: string | null = null;
      if (auctionId) {
        const { rows } = await getPool().query(`SELECT title FROM auctions WHERE id = $1`, [auctionId]);
        auctionTitle = rows[0]?.title ?? null;
      }
      const label = address ?? auctionTitle ?? "a property";
      await dispatchEvent(
        type,
        {
          propertyId,
          propertyAddress: address ?? label,
          link: propertyId && lotId ? `/properties/${propertyId}?lot=${lotId}` : auctionId ? `/auctions/${auctionId}` : "/dashboard/watched",
        },
        { userId },
      );
    } catch (err) {
      logger.warn(`Notification dispatch failed for ${type}`, { error: (err as Error).message });
    }
  }

  app.post("/api/v1/watchlist", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    if (!body.auctionId && !body.lotId) {
      throw new ValidationError("auctionId or lotId required");
    }
    const inserted = await getPool().query(
      `INSERT INTO watchlist (user_id, auction_id, lot_id)
       VALUES ($1,$2,$3)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [ctx.userId, body.auctionId ?? null, body.lotId ?? null],
    );
    if (inserted.rows[0]) {
      await notifyWatchChange(ctx.userId, body.lotId ?? null, body.auctionId ?? null, "PROPERTY_WATCHED");
      return c.json(json({ id: inserted.rows[0].id }), 201);
    }
    const existing = await getPool().query(
      `SELECT id FROM watchlist WHERE user_id=$1 AND auction_id IS NOT DISTINCT FROM $2 AND lot_id IS NOT DISTINCT FROM $3`,
      [ctx.userId, body.auctionId ?? null, body.lotId ?? null],
    );
    return c.json(json({ id: existing.rows[0]?.id ?? null }));
  });
  app.delete("/api/v1/watchlist/:id", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `SELECT lot_id, auction_id FROM watchlist WHERE id=$1 AND user_id=$2`,
      [c.req.param("id"), ctx.userId],
    );
    await getPool().query(`DELETE FROM watchlist WHERE id=$1 AND user_id=$2`, [c.req.param("id"), ctx.userId]);
    if (rows[0]) {
      await notifyWatchChange(ctx.userId, rows[0].lot_id ?? null, rows[0].auction_id ?? null, "PROPERTY_UNWATCHED");
    }
    return c.json(json({ deleted: true }));
  });

  // ---- Saved searches ----
  app.post("/api/v1/saved-searches", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    if (!body.name) throw new ValidationError("name is required");
    const { rows } = await getPool().query(
      `INSERT INTO saved_searches (user_id, name, filters_json, alerts_enabled)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [ctx.userId, body.name, JSON.stringify(body.filters ?? body.query ?? {}), Boolean(body.alertsEnabled ?? false)],
    );
    return c.json(json({ id: rows[0].id }), 201);
  });
  app.patch("/api/v1/saved-searches/:id", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    await getPool().query(
      `UPDATE saved_searches
       SET name = COALESCE($1, name),
           filters_json = COALESCE($2::jsonb, filters_json),
           alerts_enabled = COALESCE($3::boolean, alerts_enabled),
           status = CASE
             WHEN $4::boolean IS TRUE THEN 'active'
             WHEN $4::boolean IS FALSE THEN 'paused'
             ELSE status END
       WHERE id=$5 AND user_id=$6`,
      [
        body.name ?? null,
        body.filters || body.query ? JSON.stringify(body.filters ?? body.query) : null,
        typeof body.alertsEnabled === "boolean" ? body.alertsEnabled : null,
        typeof body.paused === "boolean" ? !body.paused : null,
        c.req.param("id"),
        ctx.userId,
      ],
    );
    return c.json(json({ id: c.req.param("id") }));
  });
  app.delete("/api/v1/saved-searches/:id", async (c) => {
    const ctx = requireUser(c);
    await getPool().query(`DELETE FROM saved_searches WHERE id=$1 AND user_id=$2`, [c.req.param("id"), ctx.userId]);
    return c.json(json({ deleted: true }));
  });

  // ---- Messages ----
  app.post("/api/v1/messages", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    if (!body.body) throw new ValidationError("body is required");
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      let threadId = body.threadId;
      if (!threadId) {
        const t = await client.query(
          `INSERT INTO message_threads (subject, participant_ids) VALUES ($1,$2) RETURNING id`,
          [body.subject ?? "Support", [ctx.userId, ...(body.toUserId ? [body.toUserId] : [])]],
        );
        threadId = t.rows[0].id;
      }
      const m = await client.query(
        `INSERT INTO messages (thread_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id`,
        [threadId, ctx.userId, body.body],
      );
      await client.query("COMMIT");
      return c.json(json({ threadId, messageId: m.rows[0].id }), 201);
    } finally {
      await client.release();
    }
  });

  // ---- Support ----
  app.post("/api/v1/support", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    if (!body.subject || !body.message) throw new ValidationError("subject and message required");
    return transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO support_tickets (user_id, subject, status, priority) VALUES ($1,$2,'open','normal') RETURNING id`,
        [ctx.userId, body.subject],
      );
      const ticketId = rows[0].id as string;
      await client.query(
        `INSERT INTO support_ticket_events (ticket_id, event_type, actor_id, payload)
         VALUES ($1,'created',$2,$3)`,
        [ticketId, ctx.userId, JSON.stringify({ message: body.message })],
      );
      return c.json(json({ id: ticketId }), 201);
    });
  });

  // ---- Registrations ----
  app.get("/api/v1/registrations", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(
      `SELECT * FROM auction_registrations WHERE user_id=$1 ORDER BY created_at DESC`,
      [ctx.userId],
    );
    return c.json(json(rows));
  });
  app.get("/api/v1/admin/registrations", async (c) => {
    requirePermission(c, "auction.close");
    const auctionId = c.req.query("auctionId");
    const where = auctionId ? `WHERE auction_id=$1` : "";
    const { rows } = await getPool().query(
      `SELECT * FROM auction_registrations ${where} ORDER BY created_at DESC LIMIT 200`,
      auctionId ? [auctionId] : [],
    );
    return c.json(json(rows));
  });

  // ---- Documents ----
  app.post("/api/v1/documents", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    if (!body.bodyBase64) throw new ValidationError("bodyBase64 required");
    const buffer = Buffer.from(String(body.bodyBase64), "base64");
    const checksum = createHash("sha256").update(buffer).digest("hex");
    const id = await storeDocument({
      ownerId: ctx.userId,
      resourceType: body.resourceType ?? "user_upload",
      resourceId: body.resourceId ?? null,
      accessScope: body.accessScope ?? "owner_only",
      mimeType: body.mimeType ?? "application/octet-stream",
      sizeBytes: buffer.length,
      checksum,
      body: buffer,
    });
    return c.json(json({ id }), 201);
  });
  app.get("/api/v1/documents/:id/url", async (c) => {
    const ctx = requireUser(c);
    const url = await getDocumentUrl(c.req.param("id"), ctx);
    return c.json(json({ url }));
  });

  // ---- KYC ----
  app.post("/api/v1/kyc/submit", async (c) => {
    const ctx = requireUser(c);
    const body = await c.req.json().catch(() => ({}));
    const kycId = await submitKyc(ctx.userId, Array.isArray(body.documents) ? body.documents : []);
    try {
      await dispatchEvent(
        "KYC_SUBMITTED",
        { kycId, link: "/dashboard/verify" },
        { userId: ctx.userId },
      );
    } catch (err) {
      logger.warn("Notification dispatch failed for KYC", { error: (err as Error).message });
    }
    return c.json(json({ id: kycId }), 201);
  });
  app.get("/api/v1/kyc/status", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT * FROM kyc_verifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1`, [ctx.userId]);
    return c.json(json(rows[0] ?? null));
  });

  // ---- Manual voucher funding ----
  app.get("/api/v1/my/vouchers", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await listMyVoucherSubmissions(ctx.userId)));
  });
  app.post("/api/v1/vouchers/submissions", async (c) => {
    const ctx = requireUser(c);
    let body: VoucherSubmissionInput;
    try {
      body = (await c.req.json()) as VoucherSubmissionInput;
    } catch {
      throw new ValidationError("A valid voucher submission is required");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ValidationError("A valid voucher submission is required");
    }
    const result = await createVoucherSubmission(body, ctx);
    return c.json(json(result), 201);
  });

  // ---- Payments / invoices ----
  app.get("/api/v1/payments", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT * FROM payments WHERE user_id=$1 ORDER BY created_at DESC`, [ctx.userId]);
    return c.json(json(rows));
  });
  app.get("/api/v1/invoices/:id", async (c) => {
    const ctx = requireUser(c);
    const { rows } = await getPool().query(`SELECT * FROM invoices WHERE id=$1`, [c.req.param("id")]);
    if (!rows[0] || rows[0].user_id !== ctx.userId) throw new NotFoundError("Invoice not found");
    return c.json(json(rows[0]));
  });
  app.post("/api/v1/invoices/:id/pay", async (c) => {
    const ctx = requireUser(c);
    const id = c.req.param("id");
    await transaction(async (client) => {
      const inv = await client.query(`SELECT * FROM invoices WHERE id=$1 FOR UPDATE`, [id]);
      if (!inv.rows[0] || inv.rows[0].user_id !== ctx.userId) throw new NotFoundError("Invoice not found");
      if (inv.rows[0].status === "paid") throw new ConflictError("Invoice already paid");
      const acct = await client.query(
        `SELECT * FROM funds_accounts WHERE user_id=$1 AND currency='USDC' FOR UPDATE`,
        [ctx.userId],
      );
      if (!acct.rows[0]) throw new NotFoundError("Funds account not found");
      const amount = Number(inv.rows[0].total);
      if (amount <= 0) throw new AppError("PAYMENT_MISMATCH", "Invoice total is invalid", 422);
      const available = Number(acct.rows[0].available_balance);
      if (available < amount) {
        throw new AppError("INSUFFICIENT_FUNDS", "Insufficient available balance to pay invoice", 409, {
          available,
          required: amount,
        });
      }
      await client.query(
        `UPDATE funds_accounts SET available_balance = available_balance - $1, updated_at=now() WHERE id=$2`,
        [amount, acct.rows[0].id],
      );
      await client.query(
        `INSERT INTO ledger_entries
           (funds_account_id, entry_type, direction, amount, currency, reference_type, reference_id, balance_after, metadata, category)
         VALUES ($1,'purchase','debit',$2,'USDC','invoice',$3,$4,$5,'auction_proceeds')`,
        [acct.rows[0].id, amount, id, available - amount, JSON.stringify({ invoiceId: id })],
      );
      await client.query(`UPDATE invoices SET status='paid', paid_at=now() WHERE id=$1`, [id]);
    });
    return c.json(json({ id, status: "paid" }));
  });
  app.get("/api/v1/admin/payments", async (c) => {
    requirePermission(c, "funds.view");
    const { rows } = await getPool().query(`SELECT * FROM payments ORDER BY created_at DESC LIMIT 200`);
    return c.json(json(rows));
  });

  // ---- Awards ----
  app.get("/api/v1/me/awards", async (c) => {
    const ctx = requireUser(c);
    return c.json(json(await listAwardsForUser(ctx.userId)));
  });
  app.get("/api/v1/admin/auctions/:id/awards", async (c) => {
    requireAdmin(c);
    return c.json(json(await listAwardsForAuction(c.req.param("id"))));
  });

  // ---- Certificate verification (public) ----
  app.get("/api/v1/certificates/:certificateNumber/verify", async (c) => {
    const token = c.req.query("token") ?? undefined;
    const res = await verifyCertificate(c.req.param("certificateNumber"), token);
    return c.json(json(res));
  });

  // ---- Public site content (editable pages/settings) ----
  app.get("/api/v1/site-content/:slug", async (c) => {
    return cachePublicResponse(
      c.req.raw,
      async () => {
        const slug = c.req.param("slug");
        await checkContentSlug(slug);
        const content = await getSiteContent(slug);
        if (!content) return c.json(json({ slug, body: {}, updatedAt: null }));
        return c.json(json(content));
      },
      60,
    );
  });

  // ---- Admin ----
  app.get("/api/v1/admin/dashboard", async (c) => {
    requireAdmin(c);
    const q = (sql: string) => getPool().query(sql);
    const [users, auctions, deposits, properties, lots, bids, activeAuctions, pendingKyc, countyRows, funds] =
      await Promise.all([
        q(`SELECT count(*)::int AS c FROM users`),
        q(`SELECT count(*)::int AS c FROM auctions WHERE status <> 'cancelled'`),
        q(`SELECT count(*)::int AS c FROM crypto_deposits WHERE status='confirmed'`),
        q(`SELECT count(*)::int AS c FROM properties`),
        q(`SELECT count(*)::int AS c FROM auction_lots`),
        q(`SELECT count(*)::int AS c FROM bids`),
        q(`SELECT count(*)::int AS c FROM auctions WHERE status IN ('scheduled','registration_open','registration_closed','live','paused')`),
        q(`SELECT count(*)::int AS c FROM kyc_verifications WHERE status IN ('submitted','processing','manual_review')`),
        q(`SELECT count(*)::int AS c FROM jurisdictions WHERE status='active'`),
        q(`SELECT COALESCE(SUM(available_balance + held_balance + pending_balance),0)::numeric(14,2)::text AS s FROM funds_accounts`),
      ]);
    const { rows: recent } = await getPool().query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.timestamp AS created_at, u.email
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.timestamp DESC LIMIT 12`,
    );
    return c.json(
      json({
        users: users.rows[0].c,
        auctions: auctions.rows[0].c,
        activeAuctions: activeAuctions.rows[0].c,
        confirmedDeposits: deposits.rows[0].c,
        properties: properties.rows[0].c,
        lots: lots.rows[0].c,
        bids: bids.rows[0].c,
        pendingKyc: pendingKyc.rows[0].c,
        counties: countyRows.rows[0].c,
        totalFunds: funds.rows[0].s ?? "0",
        recent,
      }),
    );
  });
  app.get("/api/v1/admin/users", async (c) => {
    requireAdmin(c);
    const { rows } = await getPool().query(
      `SELECT u.id, u.email, u.status, u.email_verified, u.created_at,
              COALESCE(json_agg(r.name) FILTER (WHERE r.name IS NOT NULL), '[]') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
       GROUP BY u.id ORDER BY u.created_at DESC LIMIT 200`,
    );
    return c.json(json(rows));
  });
  app.patch("/api/v1/admin/users/:id/status", async (c) => {
    const ctx = requirePermission(c, "user.suspend");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    await getPool().query(`UPDATE users SET status=$1 WHERE id=$2`, [body.status, id]);
    await recordAdminAction({ actorUserId: ctx.userId, action: "USER_SUSPENDED", targetUserId: id, reason: body.reason });
    await writeAudit(null, { actorUserId: ctx.userId, action: "USER_SUSPENDED", entityType: "user", entityId: id, afterJson: { status: body.status } });
    return c.json(json({ id, status: body.status }));
  });
  app.patch("/api/v1/admin/users/:id/role", async (c) => {
    const ctx = requirePermission(c, "user.suspend");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    if (body.action === "add") await assignRole(id, body.role, ctx.userId);
    else if (body.action === "remove") await revokeRole(id, body.role);
    else throw new ValidationError("action must be add or remove");
    return c.json(json({ id, role: body.role, action: body.action }));
  });

  // ---- Admin: broadcasts (announcements to users) ----
  app.get("/api/v1/admin/broadcasts", async (c) => {
    requirePermission(c, "comms.broadcast");
    return c.json(json({ broadcasts: await listBroadcasts(), emailConfigured: isEmailConfigured() }));
  });
  app.post("/api/v1/admin/broadcasts", async (c) => {
    const ctx = requirePermission(c, "comms.broadcast");
    const body = await c.req.json().catch(() => ({}));
    const result = await sendBroadcast({
      senderUserId: ctx.userId,
      title: String(body.title ?? ""),
      body: body.body != null ? String(body.body) : undefined,
      subject: body.subject != null ? String(body.subject) : undefined,
      link: body.link != null ? String(body.link) : undefined,
      sendInApp: Boolean(body.sendInApp),
      sendEmail: Boolean(body.sendEmail),
      audience: body.audience === "selected" ? "selected" : "all",
      userIds: Array.isArray(body.userIds) ? body.userIds.map((v: unknown) => String(v)) : undefined,
    });
    await recordAdminAction({ actorUserId: ctx.userId, action: "BROADCAST_SENT", targetUserId: undefined, reason: result.id });
    await writeAudit(null, {
      actorUserId: ctx.userId,
      action: "BROADCAST_SENT",
      entityType: "admin_broadcast",
      entityId: result.id,
      afterJson: { title: body.title, audience: body.audience, recipientCount: result.recipientCount },
    });
    return c.json(json(result), 201);
  });
  app.get("/api/v1/admin/broadcasts/:id", async (c) => {
    requirePermission(c, "comms.broadcast");
    const broadcast = await getBroadcast(c.req.param("id"));
    if (!broadcast) throw new NotFoundError("Broadcast not found");
    return c.json(json(broadcast));
  });
  app.get("/api/v1/admin/auctions", async (c) => {
    requireAdmin(c);
    const items = await listAuctions({});
    return c.json(json(items.items, { total: items.total }));
  });
  app.get("/api/v1/admin/kyc", async (c) => {
    requirePermission(c, "kyc.review");
    return c.json(json(await listKyc({ status: c.req.query("status") ?? undefined })));
  });
  app.post("/api/v1/admin/kyc/:id/review", async (c) => {
    const ctx = requirePermission(c, "kyc.review");
    const body = await c.req.json().catch(() => ({}));
    await reviewKyc(c.req.param("id"), Boolean(body.approve), ctx, body.reason);
    return c.json(json({ id: c.req.param("id"), approved: Boolean(body.approve) }));
  });
  app.get("/api/v1/admin/funds", async (c) => {
    requirePermission(c, "funds.view");
    const { rows } = await getPool().query(`SELECT * FROM funds_accounts ORDER BY created_at DESC LIMIT 200`);
    return c.json(json(rows));
  });
  app.get("/api/v1/admin/ledger", async (c) => {
    requirePermission(c, "funds.view");
    const { rows } = await getPool().query(`SELECT * FROM ledger_entries ORDER BY created_at DESC LIMIT 200`);
    return c.json(json(rows));
  });
  app.get("/api/v1/admin/vouchers/catalog", async (c) => {
    requirePermission(c, "voucher.catalog.manage");
    return c.json(json(await listAdminVoucherCatalog()));
  });
  app.post("/api/v1/admin/vouchers/catalog", async (c) => {
    const ctx = requirePermission(c, "voucher.catalog.manage");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ValidationError("A valid voucher brand is required");
    }
    return c.json(json(await saveVoucherCatalog(body as VoucherCatalogInput, ctx)), 201);
  });
  app.put("/api/v1/admin/vouchers/catalog/:id", async (c) => {
    const ctx = requirePermission(c, "voucher.catalog.manage");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ValidationError("A valid voucher brand is required");
    }
    return c.json(
      json(await saveVoucherCatalog({ ...(body as VoucherCatalogInput), id: c.req.param("id") }, ctx)),
    );
  });
  app.post("/api/v1/admin/vouchers/catalog/:id/logo", async (c) => {
    const ctx = requirePermission(c, "voucher.catalog.manage");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ValidationError("A valid image upload is required");
    }
    return c.json(
      json(await uploadVoucherCatalogLogo(c.req.param("id"), body, ctx)),
    );
  });
  app.get("/api/v1/admin/vouchers", async (c) => {
    requirePermission(c, "voucher.review");
    return c.json(
      json(
        await listAdminVoucherSubmissions({
          status: c.req.query("status"),
          catalogId: c.req.query("catalogId"),
          search: c.req.query("search"),
          from: c.req.query("from"),
          to: c.req.query("to"),
        }),
      ),
    );
  });
  app.get("/api/v1/admin/vouchers/:id/code", async (c) => {
    const ctx = requirePermission(c, "voucher.code.view");
    return c.json(json({ code: await revealVoucherCode(c.req.param("id"), ctx) }));
  });
  app.get("/api/v1/admin/vouchers/:id/receipt", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    return c.json(json({ url: await getVoucherReceiptUrl(c.req.param("id"), ctx) }));
  });
  app.post("/api/v1/admin/vouchers/:id/review/start", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    const body = await c.req.json().catch(() => ({}));
    return c.json(json(await startVoucherReview(c.req.param("id"), ctx, body.note)));
  });
  app.post("/api/v1/admin/vouchers/:id/review/await-exchange", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    const body = await c.req.json().catch(() => ({}));
    return c.json(json(await markAwaitingExchange(c.req.param("id"), ctx, body.note)));
  });
  app.post("/api/v1/admin/vouchers/:id/review/approve", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new ValidationError("Settlement details are required");
    return c.json(json(await approveVoucherSubmission(c.req.param("id"), ctx, body)));
  });
  app.post("/api/v1/admin/vouchers/:id/review/reject", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new ValidationError("A rejection reason is required");
    return c.json(
      json(await rejectVoucherSubmission(c.req.param("id"), ctx, body.reason, body.note)),
    );
  });
  app.post("/api/v1/admin/vouchers/:id/credit", async (c) => {
    const ctx = requirePermission(c, "voucher.review");
    return c.json(json(await creditApprovedVoucher(c.req.param("id"), ctx)));
  });
  app.get("/api/v1/admin/vouchers/:id", async (c) => {
    requirePermission(c, "voucher.review");
    return c.json(json(await getAdminVoucherSubmission(c.req.param("id"))));
  });
  app.get("/api/v1/admin/certificates", async (c) => {
    requireAdmin(c);
    return c.json(json(await listCertificates({ status: (c.req.query("status") as any) ?? undefined })));
  });
  app.post("/api/v1/admin/certificates/:id/revoke", async (c) => {
    const ctx = requirePermission(c, "certificate.revoke");
    const body = await c.req.json().catch(() => ({}));
    await revokeCertificate(c.req.param("id"), ctx.userId, body.reason ?? "admin revoke");
    return c.json(json({ id: c.req.param("id"), revoked: true }));
  });
  app.get("/api/v1/admin/redemptions", async (c) => {
    requirePermission(c, "redemption.view");
    return c.json(json(await listRedemptions({ status: (c.req.query("status") as any) ?? undefined })));
  });
  app.post("/api/v1/admin/redemptions/:id/complete", async (c) => {
    requirePermission(c, "redemption.manage");
    await completeRedemption(c.req.param("id"));
    return c.json(json({ id: c.req.param("id"), completed: true }));
  });
  app.get("/api/v1/admin/audit", async (c) => {
    requirePermission(c, "audit.view");
    return c.json(json(await listAudit({ action: c.req.query("action") ?? undefined, entityType: c.req.query("entityType") ?? undefined })));
  });

  // ---- Admin: jurisdictions ----
  app.get("/api/v1/admin/jurisdictions", async (c) => {
    requireAdmin(c);
    return c.json(json({ jurisdictions: await listJurisdictionsAdmin(), states: await listStatesAdmin() }));
  });
  app.post("/api/v1/admin/jurisdictions", async (c) => {
    const ctx = requirePermission(c, "property.edit");
    const body = await c.req.json().catch(() => ({}));
    if (!body.name || !body.jurisdictionType) throw new ValidationError("name and jurisdictionType are required");
    const id = await createJurisdiction({
      jurisdictionType: body.jurisdictionType,
      name: body.name,
      stateId: body.stateId ?? undefined,
      parentId: body.parentId ?? undefined,
      officialCode: body.officialCode ?? undefined,
      metadata: body.metadata ?? undefined,
    });
    await recordAdminAction({ actorUserId: ctx.userId, action: "JURISDICTION_CREATED", targetUserId: undefined, reason: body.name });
    return c.json(json({ id }), 201);
  });
  app.patch("/api/v1/admin/jurisdictions/:id", async (c) => {
    const ctx = requirePermission(c, "property.edit");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    await getJurisdiction(id);
    await updateJurisdiction(id, { name: body.name, officialCode: body.officialCode, status: body.status });
    await recordAdminAction({ actorUserId: ctx.userId, action: "JURISDICTION_UPDATED", targetUserId: undefined, reason: body.name });
    return c.json(json({ id }));
  });
  app.delete("/api/v1/admin/jurisdictions/:id", async (c) => {
    const ctx = requirePermission(c, "property.edit");
    const id = c.req.param("id");
    await getJurisdiction(id);
    await updateJurisdiction(id, { status: "inactive" });
    await recordAdminAction({ actorUserId: ctx.userId, action: "JURISDICTION_DEACTIVATED", targetUserId: undefined, reason: c.req.query("reason") ?? undefined });
    return c.json(json({ id, deactivated: true }));
  });

  // ---- Admin: site content ----
  app.get("/api/v1/admin/site-content", async (c) => {
    requirePermission(c, "content.manage");
    return c.json(json(await listSiteContent()));
  });
  app.put("/api/v1/admin/site-content/:slug", async (c) => {
    const ctx = requirePermission(c, "content.manage");
    const slug = c.req.param("slug");
    await checkContentSlug(slug);
    const body = await c.req.json().catch(() => ({}));
    const updated = await upsertSiteContent(slug, body ?? {}, ctx.userId);
    await recordAdminAction({ actorUserId: ctx.userId, action: "CONTENT_UPDATED", targetUserId: undefined, reason: slug });
    return c.json(json(updated));
  });

  // ---- Admin: roles & permissions ----
  app.get("/api/v1/admin/roles", async (c) => {
    requirePermission(c, "system.manage");
    const q = (sql: string) => getPool().query(sql);
    const [roles, perms, grants] = await Promise.all([
      q(`SELECT id, name, description FROM roles ORDER BY name`),
      q(`SELECT id, name, description FROM permissions ORDER BY name`),
      q(
        `SELECT rp.role_id::text AS role_id, p.name AS permission
         FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id`,
      ),
    ]);
    const byRole = new Map<string, string[]>();
    for (const g of grants.rows) {
      const arr = byRole.get(g.role_id) ?? [];
      arr.push(g.permission);
      byRole.set(g.role_id, arr);
    }
    return c.json(
      json({
        roles: roles.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          permissions: (byRole.get(r.id) ?? []).sort(),
        })),
        permissions: perms.rows.map((p: any) => ({
          id: p.id,
          name: p.name,
          description: p.description,
        })),
      }),
    );
  });
  app.put("/api/v1/admin/roles/:id/permissions", async (c) => {
    const ctx = requirePermission(c, "system.manage");
    const roleId = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const names = body?.permissions;
    if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) {
      throw new ValidationError("permissions must be an array of permission names");
    }
    const requested = Array.from(new Set<string>(names as string[]));
    const { rows: permRows } = await getPool().query(`SELECT id, name FROM permissions`);
    const validIds = new Map<string, string>(permRows.map((p: any) => [p.name, p.id]));
    const unknown = requested.filter((n) => !validIds.has(n));
    if (unknown.length > 0) {
      throw new ValidationError(`Unknown permissions: ${unknown.join(", ")}`);
    }
    const { rows: roleRows } = await getPool().query(`SELECT id, name FROM roles WHERE id = $1`, [roleId]);
    if (!roleRows[0]) throw new NotFoundError("Role not found");

    // Guard: never allow the last role that can manage the system to lose it,
    // otherwise nobody could edit roles again.
    const hasSystemManage = requested.includes("system.manage");
    if (!hasSystemManage) {
      const { rows: keepRows } = await getPool().query(
        `SELECT count(*)::int AS c
         FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
         WHERE p.name = 'system.manage' AND rp.role_id <> $1`,
        [roleId],
      );
      if ((keepRows[0]?.c ?? 0) === 0) {
        throw new ForbiddenError(
          "At least one role must keep the system.manage permission, otherwise roles can no longer be edited.",
        );
      }
    }

    await transaction(async (client) => {
      await client.query(`DELETE FROM role_permissions WHERE role_id = $1`, [roleId]);
      for (const name of requested) {
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [roleId, validIds.get(name)],
        );
      }
    });
    await recordAdminAction({
      actorUserId: ctx.userId,
      action: "ROLE_PERMISSIONS_UPDATED",
      targetUserId: undefined,
      reason: `${roleRows[0].name}: ${requested.join(", ") || "(none)"}`,
    });
    return c.json(
      json({ id: roleId, name: roleRows[0].name, permissions: requested.sort() }),
    );
  });

  return app;
}

export type { AuthContext };
