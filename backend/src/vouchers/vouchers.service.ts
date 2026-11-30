import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { getPool, transaction, forUpdate } from "../db/pool.js";
import { writeAudit } from "../audit/audit.service.js";
import { getStorageProvider, storeDocument } from "../providers/storage/index.js";
import { ConfigurationError, ConflictError, NotFoundError, ValidationError } from "../shared/errors.js";
import type { AuthContext } from "../auth/rbac.js";
import { decryptVoucherCode, encryptVoucherCode } from "./voucher-crypto.js";
import { logger } from "../shared/logger.js";

const RECEIPT_LIMIT_BYTES = 5 * 1024 * 1024;
const LOGO_LIMIT_BYTES = 2 * 1024 * 1024;
const RECEIPT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const LOGO_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface VoucherCatalogInput {
  id?: string;
  name: string;
  description: string;
  logoUrl?: string | null;
  purchaseUrl: string;
  countryCode: string;
  currency: string;
  voucherType: string;
  denominationsCents: number[];
  minimumAmountCents: number;
  maximumAmountCents: number;
  instructions: string;
  receiptRequired: boolean;
  status: "active" | "inactive";
}

export interface VoucherReceiptInput {
  base64: string;
  mimeType: string;
  fileName: string;
}

export interface VoucherSubmissionInput {
  catalogId: string;
  countryCode: string;
  currency: string;
  faceValueCents: number;
  voucherCode: string;
  purchaseReference?: string;
  customerNote?: string;
  receipt?: VoucherReceiptInput;
  authorized: boolean;
  notCreditedAcknowledged: boolean;
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new ValidationError(`${label} is required and must be no more than ${maxLength} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new ValidationError(`${label} must be no more than ${maxLength} characters`);
  }
  return value.trim() || null;
}

function positiveCents(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new ValidationError(`${label} must be a positive amount`);
  return parsed;
}

function httpsUrl(value: unknown, label: string, optional = false): string | null {
  if (optional && (value == null || value === "")) return null;
  if (typeof value !== "string") throw new ValidationError(`${label} must be a secure HTTPS URL`);
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
      throw new Error("invalid URL");
    }
    return url.toString();
  } catch {
    throw new ValidationError(`${label} must be a secure HTTPS URL`);
  }
}

function validateCatalog(input: VoucherCatalogInput) {
  const name = requiredText(input.name, "Brand name", 120);
  const description = optionalText(input.description, "Description", 1000) ?? "";
  const purchaseUrl = httpsUrl(input.purchaseUrl, "Purchase URL")!;
  const logoUrl = httpsUrl(input.logoUrl, "Logo URL", true);
  const countryCode = requiredText(input.countryCode, "Country code", 2).toUpperCase();
  const currency = requiredText(input.currency, "Currency", 3).toUpperCase();
  const voucherType = requiredText(input.voucherType, "Voucher type", 80);
  const instructions = optionalText(input.instructions, "Customer instructions", 2000) ?? "";
  const minimumAmountCents = positiveCents(input.minimumAmountCents, "Minimum amount");
  const maximumAmountCents = positiveCents(input.maximumAmountCents, "Maximum amount");
  if (minimumAmountCents > maximumAmountCents) {
    throw new ValidationError("Maximum amount must be at least the minimum amount");
  }
  if (!Array.isArray(input.denominationsCents) || input.denominationsCents.length > 50) {
    throw new ValidationError("Provide up to 50 valid voucher denominations");
  }
  const denominationsCents = [...new Set(input.denominationsCents.map((amount) =>
    positiveCents(amount, "Voucher denomination"),
  ))].sort((a, b) => a - b);
  if (
    input.status === "active" &&
    (!denominationsCents.length ||
      denominationsCents.some((amount) => amount < minimumAmountCents || amount > maximumAmountCents))
  ) {
    throw new ValidationError("Active brands need denominations within the configured amount range");
  }
  return {
    name,
    description,
    logoUrl,
    purchaseUrl,
    countryCode,
    currency,
    voucherType,
    denominationsCents,
    minimumAmountCents,
    maximumAmountCents,
    instructions,
    receiptRequired: Boolean(input.receiptRequired),
    status: input.status === "active" ? "active" : "inactive",
  };
}

function validateReceipt(receipt: VoucherReceiptInput): { body: Buffer; mimeType: string; fileName: string } {
  if (!RECEIPT_MIME_TYPES.has(receipt.mimeType)) {
    throw new ValidationError("Receipt must be a JPG, PNG, WebP image or PDF");
  }
  if (
    typeof receipt.base64 !== "string" ||
    receipt.base64.length > Math.ceil(RECEIPT_LIMIT_BYTES * 4 / 3) + 8 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(receipt.base64)
  ) {
    throw new ValidationError("Receipt file is invalid or exceeds the 5 MB limit");
  }
  const body = Buffer.from(receipt.base64, "base64");
  if (!body.length || body.length > RECEIPT_LIMIT_BYTES) {
    throw new ValidationError("Receipt file is invalid or exceeds the 5 MB limit");
  }
  const validSignature =
    (receipt.mimeType === "image/jpeg" && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) ||
    (receipt.mimeType === "image/png" && body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (receipt.mimeType === "image/webp" && body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP") ||
    (receipt.mimeType === "application/pdf" && body.toString("ascii", 0, 5) === "%PDF-");
  if (!validSignature) throw new ValidationError("Receipt file contents do not match its file type");
  return {
    body,
    mimeType: receipt.mimeType,
    fileName: requiredText(receipt.fileName, "Receipt file name", 180).replace(/[^\w.-]/g, "_"),
  };
}

function newReference(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `VCH-${date}-${randomBytes(5).toString("hex").toUpperCase()}`;
}

export async function listPublicVoucherCatalog() {
  const { rows } = await getPool().query(
    `SELECT id, name, description, logo_url, purchase_url, country_code, currency,
            voucher_type, denominations_cents, minimum_amount_cents,
            maximum_amount_cents, instructions, receipt_required
     FROM voucher_catalog WHERE status='active' ORDER BY name`,
  );
  return rows.map((row) => ({
    ...row,
    denominations_cents: (row.denominations_cents as unknown[]).map(Number),
    minimum_amount_cents: Number(row.minimum_amount_cents),
    maximum_amount_cents: Number(row.maximum_amount_cents),
  }));
}

export async function listAdminVoucherCatalog() {
  const { rows } = await getPool().query(
    `SELECT id, name, description, logo_url, purchase_url, country_code, currency,
            voucher_type, denominations_cents, minimum_amount_cents,
            maximum_amount_cents, instructions, receipt_required, status,
            created_at, updated_at
     FROM voucher_catalog ORDER BY updated_at DESC`,
  );
  return rows.map((row) => ({
    ...row,
    denominations_cents: (row.denominations_cents as unknown[]).map(Number),
    minimum_amount_cents: Number(row.minimum_amount_cents),
    maximum_amount_cents: Number(row.maximum_amount_cents),
  }));
}

export async function saveVoucherCatalog(input: VoucherCatalogInput, actor: AuthContext) {
  const values = validateCatalog(input);
  return transaction(async (client) => {
    let result;
    if (input.id) {
      result = await client.query(
        `UPDATE voucher_catalog
         SET name=$1, description=$2, logo_url=$3, purchase_url=$4, country_code=$5,
             currency=$6, voucher_type=$7, denominations_cents=$8,
             minimum_amount_cents=$9, maximum_amount_cents=$10, instructions=$11,
             receipt_required=$12, status=$13, updated_by=$14, updated_at=now()
         WHERE id=$15 RETURNING id`,
        [
          values.name, values.description, values.logoUrl, values.purchaseUrl,
          values.countryCode, values.currency, values.voucherType, values.denominationsCents,
          values.minimumAmountCents, values.maximumAmountCents, values.instructions,
          values.receiptRequired, values.status, actor.userId, input.id,
        ],
      );
      if (!result.rows[0]) throw new NotFoundError("Voucher brand not found");
    } else {
      result = await client.query(
        `INSERT INTO voucher_catalog
         (name, description, logo_url, purchase_url, country_code, currency, voucher_type,
          denominations_cents, minimum_amount_cents, maximum_amount_cents, instructions,
          receipt_required, status, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING id`,
        [
          values.name, values.description, values.logoUrl, values.purchaseUrl,
          values.countryCode, values.currency, values.voucherType, values.denominationsCents,
          values.minimumAmountCents, values.maximumAmountCents, values.instructions,
          values.receiptRequired, values.status, actor.userId,
        ],
      );
    }
    const id = result.rows[0].id as string;
    await writeAudit(client, {
      actorUserId: actor.userId,
      action: input.id ? "VOUCHER_CATALOG_UPDATED" : "VOUCHER_CATALOG_CREATED",
      entityType: "voucher_catalog",
      entityId: id,
      afterJson: { ...values, denominationsCents: values.denominationsCents },
    });
    return { id };
  });
}

export async function uploadVoucherCatalogLogo(
  id: string,
  input: { base64: string; mimeType: string },
  actor: AuthContext,
) {
  const provider = getStorageProvider();
  if (provider.name !== "s3") {
    throw new ConfigurationError("S3-compatible object storage must be configured before uploading voucher logos");
  }
  if (!LOGO_MIME_TYPES.has(input.mimeType)) {
    throw new ValidationError("Logo must be a JPG, PNG or WebP image");
  }
  if (
    typeof input.base64 !== "string" ||
    input.base64.length > Math.ceil(LOGO_LIMIT_BYTES * 4 / 3) + 8 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(input.base64)
  ) {
    throw new ValidationError("Logo file is invalid or exceeds the 2 MB limit");
  }
  const body = Buffer.from(input.base64, "base64");
  if (!body.length || body.length > LOGO_LIMIT_BYTES) {
    throw new ValidationError("Logo file is invalid or exceeds the 2 MB limit");
  }
  const validSignature =
    (input.mimeType === "image/jpeg" && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) ||
    (input.mimeType === "image/png" && body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (input.mimeType === "image/webp" && body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP");
  if (!validSignature) throw new ValidationError("Logo file contents do not match its image type");

  const { rows: catalogRows } = await getPool().query(
    `SELECT id FROM voucher_catalog WHERE id=$1`,
    [id],
  );
  if (!catalogRows[0]) throw new NotFoundError("Voucher brand not found");
  const documentId = await storeDocument({
    ownerId: actor.userId,
    resourceType: "voucher_catalog_logo",
    resourceId: id,
    accessScope: "public",
    mimeType: input.mimeType,
    sizeBytes: body.length,
    checksum: createChecksum(body),
    body,
  });
  const logoUrl = `/api/v1/public/vouchers/catalog/${id}/logo`;
  try {
    await transaction(async (client) => {
      const { rows } = await client.query(
        `SELECT id FROM voucher_catalog WHERE id=$1 ${forUpdate()}`,
        [id],
      );
      if (!rows[0]) throw new NotFoundError("Voucher brand not found");
      await client.query(
        `UPDATE documents SET status='replaced', updated_at=now()
         WHERE resource_type='voucher_catalog_logo' AND resource_id=$1
           AND id<>$2 AND status='active'`,
        [id, documentId],
      );
      await client.query(
        `UPDATE voucher_catalog SET logo_url=$1, updated_by=$2, updated_at=now() WHERE id=$3`,
        [logoUrl, actor.userId, id],
      );
      await writeAudit(client, {
        actorUserId: actor.userId,
        action: "VOUCHER_CATALOG_LOGO_UPDATED",
        entityType: "voucher_catalog",
        entityId: id,
        afterJson: { logoUrl, documentId },
      });
    });
  } catch (error) {
    try {
      const { rows } = await getPool().query<{ storage_key: string }>(
        `SELECT storage_key FROM documents WHERE id=$1`,
        [documentId],
      );
      if (rows[0]) {
        await provider.deleteObject(rows[0].storage_key);
        await getPool().query(`DELETE FROM documents WHERE id=$1`, [documentId]);
      }
    } catch (cleanupError) {
      logger.error("Voucher logo upload cleanup failed", {
        documentId,
        error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
      });
    }
    throw error;
  }
  return { id, logoUrl };
}

export async function getPublicVoucherCatalogLogoUrl(id: string): Promise<string> {
  const { rows } = await getPool().query<{ storage_key: string }>(
    `SELECT d.storage_key
     FROM voucher_catalog c
     JOIN documents d ON d.resource_id=c.id
     WHERE c.id=$1 AND c.status='active'
       AND c.logo_url=$2 AND d.resource_type='voucher_catalog_logo'
       AND d.access_scope='public' AND d.status='active'
     ORDER BY d.created_at DESC LIMIT 1`,
    [id, `/api/v1/public/vouchers/catalog/${id}/logo`],
  );
  if (!rows[0]) throw new NotFoundError("Voucher brand logo not found");
  return getStorageProvider().getSignedUrl(rows[0].storage_key, 300);
}

export async function createVoucherSubmission(input: VoucherSubmissionInput, actor: AuthContext) {
  if (!input.authorized || !input.notCreditedAcknowledged) {
    throw new ValidationError("Confirm that you are authorized to submit this voucher and understand it must be reviewed");
  }
  const countryCode = requiredText(input.countryCode, "Country code", 2).toUpperCase();
  const currency = requiredText(input.currency, "Currency", 3).toUpperCase();
  const faceValueCents = positiveCents(input.faceValueCents, "Voucher face value");
  const voucherCode = requiredText(input.voucherCode, "Voucher code", 200);
  const purchaseReference = optionalText(input.purchaseReference, "Purchase reference", 150);
  const customerNote = optionalText(input.customerNote, "Customer note", 500);
  const code = encryptVoucherCode(voucherCode);
  const { rows: catalogRows } = await getPool().query(
    `SELECT id, name, country_code, currency, denominations_cents, minimum_amount_cents,
            maximum_amount_cents, receipt_required, status
     FROM voucher_catalog WHERE id=$1`,
    [input.catalogId],
  );
  const catalog = catalogRows[0];
  if (!catalog || catalog.status !== "active") throw new NotFoundError("Active voucher brand not found");
  const denominations = (catalog.denominations_cents as unknown[]).map(Number);
  if (
    countryCode !== catalog.country_code ||
    currency !== catalog.currency ||
    faceValueCents < Number(catalog.minimum_amount_cents) ||
    faceValueCents > Number(catalog.maximum_amount_cents) ||
    !denominations.includes(faceValueCents)
  ) {
    throw new ValidationError("Voucher country, currency or denomination is not supported");
  }
  if (catalog.receipt_required && !input.receipt) {
    throw new ValidationError("A purchase receipt is required for this voucher");
  }

  const receipt = input.receipt ? validateReceipt(input.receipt) : null;
  const submissionId = randomUUID();
  let documentId: string | null = null;
  if (receipt) {
    documentId = await storeDocument({
      ownerId: actor.userId,
      resourceType: "voucher_receipt",
      resourceId: submissionId,
      accessScope: "owner_only",
      mimeType: receipt.mimeType,
      sizeBytes: receipt.body.length,
      checksum: createChecksum(receipt.body),
      body: receipt.body,
    });
  }

  try {
    return await transaction(async (client) => {
      const { rows: lockedCatalogRows } = await client.query(
        `SELECT id, country_code, currency, denominations_cents, minimum_amount_cents,
                maximum_amount_cents, receipt_required, status
         FROM voucher_catalog WHERE id=$1 ${forUpdate()}`,
        [catalog.id],
      );
      const lockedCatalog = lockedCatalogRows[0];
      if (!lockedCatalog || lockedCatalog.status !== "active") {
        throw new NotFoundError("Active voucher brand not found");
      }
      const lockedDenominations = (lockedCatalog.denominations_cents as unknown[]).map(Number);
      if (
        countryCode !== lockedCatalog.country_code ||
        currency !== lockedCatalog.currency ||
        faceValueCents < Number(lockedCatalog.minimum_amount_cents) ||
        faceValueCents > Number(lockedCatalog.maximum_amount_cents) ||
        !lockedDenominations.includes(faceValueCents) ||
        (lockedCatalog.receipt_required && !receipt)
      ) {
        throw new ValidationError("Voucher catalogue details changed; refresh and try again");
      }
      const reference = newReference();
      const { rows } = await client.query(
        `INSERT INTO voucher_submissions
         (id, transaction_reference, customer_id, catalog_id, country_code, currency,
          face_value_cents, voucher_code_ciphertext, voucher_code_nonce, voucher_code_tag,
          voucher_code_fingerprint, voucher_code_last4, purchase_reference,
          receipt_document_id, customer_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id, transaction_reference, status, created_at`,
        [
          submissionId, reference, actor.userId, catalog.id, countryCode, currency,
          faceValueCents, code.ciphertext, code.nonce, code.tag, code.fingerprint,
          code.last4, purchaseReference, documentId, customerNote,
        ],
      );
      await client.query(
        `INSERT INTO voucher_submission_events
         (voucher_submission_id, actor_user_id, action, to_status, metadata)
         VALUES ($1,$2,'submitted','pending_review',$3)`,
        [submissionId, actor.userId, JSON.stringify({ faceValueCents, currency, catalogId: catalog.id })],
      );
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, payload)
         VALUES ($1,'VOUCHER_SUBMITTED','Voucher submitted','Your voucher was submitted for administrator review. Your balance has not been credited.',$2)`,
        [actor.userId, JSON.stringify({ link: "/dashboard/funds", transactionReference: reference })],
      );
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, payload)
         SELECT DISTINCT ur.user_id, 'VOUCHER_REVIEW_REQUIRED', 'Voucher requires review',
                'A new voucher submission is awaiting review.',
                jsonb_build_object('link','/admin/vouchers','transactionReference',$1)
         FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id=ur.role_id
         JOIN permissions p ON p.id=rp.permission_id AND p.name='voucher.review'`,
        [reference],
      );
      return rows[0];
    });
  } catch (error) {
    if (documentId) {
      try {
        await removeReceiptDocument(documentId);
      } catch {
        // The orphaned document is private and can be removed during storage cleanup.
      }
    }
    if (isUniqueViolation(error)) throw new ConflictError("This voucher code has already been submitted");
    throw error;
  }
}

function createChecksum(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

async function removeReceiptDocument(documentId: string): Promise<void> {
  const { rows } = await getPool().query<{ storage_key: string }>(
    `SELECT storage_key FROM documents WHERE id=$1`,
    [documentId],
  );
  if (!rows[0]) return;
  await getStorageProvider().deleteObject(rows[0].storage_key);
  await getPool().query(`DELETE FROM documents WHERE id=$1`, [documentId]);
}

export async function listMyVoucherSubmissions(customerId: string) {
  const { rows } = await getPool().query(
    `SELECT v.id, v.transaction_reference, c.name AS brand_name, v.face_value_cents,
            v.currency, v.status, v.rejection_reason, v.customer_credit_cents,
            v.created_at, v.credited_at
     FROM voucher_submissions v
     JOIN voucher_catalog c ON c.id=v.catalog_id
     WHERE v.customer_id=$1 ORDER BY v.created_at DESC LIMIT 100`,
    [customerId],
  );
  return rows.map((row) => ({
    ...row,
    face_value_cents: Number(row.face_value_cents),
    customer_credit_cents: row.customer_credit_cents == null ? null : Number(row.customer_credit_cents),
  }));
}

export async function listAdminVoucherSubmissions(filters: {
  status?: string;
  catalogId?: string;
  search?: string;
  from?: string;
  to?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    where.push(clause.replace("?", `$${params.length}`));
  };
  if (filters.status && filters.status !== "all") {
    if (!["pending_review", "under_verification", "awaiting_exchange_confirmation", "approved", "credited", "rejected"].includes(filters.status)) {
      throw new ValidationError("Invalid voucher status filter");
    }
    add("v.status=?", filters.status);
  }
  if (filters.catalogId) add("v.catalog_id=?", filters.catalogId);
  if (filters.search) {
    const search = requiredText(filters.search, "Search", 120);
    params.push(`%${search}%`);
    const param = `$${params.length}`;
    where.push(`(u.full_name ILIKE ${param} OR u.email ILIKE ${param} OR v.transaction_reference ILIKE ${param})`);
  }
  if (filters.from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.from)) throw new ValidationError("Invalid start date");
    add("v.created_at >= ?::date", filters.from);
  }
  if (filters.to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.to)) throw new ValidationError("Invalid end date");
    add("v.created_at < (?::date + INTERVAL '1 day')", filters.to);
  }
  const sqlWhere = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { rows } = await getPool().query(
    `SELECT v.id, v.transaction_reference, v.customer_id, u.full_name, u.email,
            c.id AS catalog_id, c.name AS brand_name, v.face_value_cents, v.currency,
            v.country_code, v.voucher_code_last4, v.purchase_reference,
            v.receipt_document_id, v.customer_note, v.status, v.rejection_reason,
            v.exchange_provider_reference, v.exchange_received_cents,
            v.exchange_currency, v.exchange_rate, v.exchange_fees_cents,
            v.customer_credit_cents, v.internal_review_notes,
            v.reviewed_by, v.approved_by, v.approved_at, v.rejected_by,
            v.rejected_at, v.credited_at, v.credit_ledger_entry_id, v.created_at
     FROM voucher_submissions v
     JOIN users u ON u.id=v.customer_id
     JOIN voucher_catalog c ON c.id=v.catalog_id
     ${sqlWhere}
     ORDER BY v.created_at DESC LIMIT 200`,
    params,
  );
  return rows.map((row) => ({
    ...row,
    face_value_cents: Number(row.face_value_cents),
    exchange_received_cents: row.exchange_received_cents == null ? null : Number(row.exchange_received_cents),
    exchange_fees_cents: row.exchange_fees_cents == null ? null : Number(row.exchange_fees_cents),
    customer_credit_cents: row.customer_credit_cents == null ? null : Number(row.customer_credit_cents),
  }));
}

export async function getAdminVoucherSubmission(id: string) {
  const { rows } = await getPool().query(
    `SELECT v.id, v.transaction_reference, v.customer_id, u.full_name, u.email,
            c.id AS catalog_id, c.name AS brand_name, v.face_value_cents, v.currency,
            v.country_code, v.voucher_code_last4, v.purchase_reference,
            v.receipt_document_id, v.customer_note, v.status, v.rejection_reason,
            v.exchange_provider_reference, v.exchange_received_cents,
            v.exchange_currency, v.exchange_rate, v.exchange_fees_cents,
            v.customer_credit_cents, v.settlement_confirmed, v.internal_review_notes,
            v.reviewed_by, v.approved_by, v.approved_at, v.rejected_by,
            v.rejected_at, v.credited_at, v.credit_ledger_entry_id, v.created_at
     FROM voucher_submissions v JOIN users u ON u.id=v.customer_id
     JOIN voucher_catalog c ON c.id=v.catalog_id WHERE v.id=$1`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("Voucher submission not found");
  const { rows: events } = await getPool().query(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.note, e.metadata, e.created_at,
            u.full_name AS actor_name, u.email AS actor_email
     FROM voucher_submission_events e LEFT JOIN users u ON u.id=e.actor_user_id
     WHERE e.voucher_submission_id=$1 ORDER BY e.created_at`,
    [id],
  );
  const item = rows[0];
  return {
    ...item,
    face_value_cents: Number(item.face_value_cents),
    exchange_received_cents: item.exchange_received_cents == null ? null : Number(item.exchange_received_cents),
    exchange_fees_cents: item.exchange_fees_cents == null ? null : Number(item.exchange_fees_cents),
    customer_credit_cents: item.customer_credit_cents == null ? null : Number(item.customer_credit_cents),
    events,
  };
}

export async function revealVoucherCode(id: string, actor: AuthContext): Promise<string> {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT transaction_reference, status, voucher_code_ciphertext, voucher_code_nonce, voucher_code_tag
       FROM voucher_submissions WHERE id=$1`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (!voucher.voucher_code_ciphertext || ["credited", "rejected"].includes(voucher.status)) {
      throw new ConflictError("Voucher code has been securely destroyed");
    }
    await writeAudit(client, {
      actorUserId: actor.userId,
      action: "VOUCHER_CODE_REVEALED",
      entityType: "voucher_submission",
      entityId: id,
      afterJson: { transactionReference: voucher.transaction_reference },
    });
    await client.query(
      `INSERT INTO voucher_submission_events (voucher_submission_id, actor_user_id, action, from_status, to_status)
       VALUES ($1,$2,'voucher_code_revealed',$3,$3)`,
      [id, actor.userId, voucher.status],
    );
    return decryptVoucherCode({
      ciphertext: voucher.voucher_code_ciphertext as Buffer,
      nonce: voucher.voucher_code_nonce as Buffer,
      tag: voucher.voucher_code_tag as Buffer,
    });
  });
}

export async function getVoucherReceiptUrl(id: string, actor: AuthContext): Promise<string> {
  const { rows } = await getPool().query(
    `SELECT v.receipt_document_id, d.storage_key
     FROM voucher_submissions v
     JOIN documents d ON d.id=v.receipt_document_id
     WHERE v.id=$1 AND d.resource_type='voucher_receipt' AND d.resource_id=v.id`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("Voucher receipt not found");
  const url = await getStorageProvider().getSignedUrl(rows[0].storage_key, 300);
  await getPool().query(
    `INSERT INTO document_access_logs (document_id, actor_id, action, ip_address, user_agent)
     VALUES ($1,$2,'signed_url','server','server')`,
    [rows[0].receipt_document_id, actor.userId],
  );
  await writeAudit(null, {
    actorUserId: actor.userId,
    action: "VOUCHER_RECEIPT_ACCESSED",
    entityType: "voucher_submission",
    entityId: id,
  });
  return url;
}

async function addReviewEvent(
  client: Parameters<Parameters<typeof transaction>[0]>[0],
  input: { id: string; actorId: string; action: string; from: string; to: string; note?: string | null },
) {
  await client.query(
    `INSERT INTO voucher_submission_events
     (voucher_submission_id, actor_user_id, action, from_status, to_status, note)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [input.id, input.actorId, input.action, input.from, input.to, input.note ?? null],
  );
  await writeAudit(client, {
    actorUserId: input.actorId,
    action: `VOUCHER_${input.action.toUpperCase()}`,
    entityType: "voucher_submission",
    entityId: input.id,
    afterJson: { from: input.from, to: input.to },
  });
}

export async function startVoucherReview(id: string, actor: AuthContext, note?: string) {
  const reviewNote = optionalText(note, "Internal note", 1000);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT status FROM voucher_submissions WHERE id=$1 ${forUpdate()}`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (voucher.status !== "pending_review") throw new ConflictError("Voucher is no longer pending review");
    await client.query(
      `UPDATE voucher_submissions SET status='under_verification', reviewed_by=$1,
       internal_review_notes=COALESCE($2,internal_review_notes), updated_at=now() WHERE id=$3`,
      [actor.userId, reviewNote, id],
    );
    await addReviewEvent(client, { id, actorId: actor.userId, action: "review_started", from: voucher.status, to: "under_verification", note: reviewNote });
    return { id, status: "under_verification" };
  });
}

export async function markAwaitingExchange(id: string, actor: AuthContext, note?: string) {
  const reviewNote = optionalText(note, "Internal note", 1000);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT status FROM voucher_submissions WHERE id=$1 ${forUpdate()}`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (voucher.status !== "under_verification") throw new ConflictError("Voucher is not under verification");
    await client.query(
      `UPDATE voucher_submissions SET status='awaiting_exchange_confirmation',
       internal_review_notes=CASE WHEN $1::text IS NULL THEN internal_review_notes
         ELSE concat_ws(E'\\n',internal_review_notes,$1) END,
       updated_at=now() WHERE id=$2`,
      [reviewNote, id],
    );
    await addReviewEvent(client, { id, actorId: actor.userId, action: "awaiting_exchange_confirmation", from: voucher.status, to: "awaiting_exchange_confirmation", note: reviewNote });
    return { id, status: "awaiting_exchange_confirmation" };
  });
}

export async function approveVoucherSubmission(
  id: string,
  actor: AuthContext,
  input: {
    settlementConfirmed: boolean;
    providerReference: string;
    amountReceivedCents: number;
    exchangeCurrency: string;
    exchangeRate: number;
    feesCents: number;
    creditAmountCents: number;
    note?: string;
  },
) {
  if (input.settlementConfirmed !== true) {
    throw new ValidationError("Confirm that the exchange provider completed settlement and funds were received");
  }
  const providerReference = requiredText(input.providerReference, "Exchange provider reference", 150);
  const amountReceived = positiveCents(input.amountReceivedCents, "Amount received");
  const exchangeCurrency = requiredText(input.exchangeCurrency, "Settlement currency", 3).toUpperCase();
  if (exchangeCurrency !== "USD") throw new ValidationError("Settlement must be recorded in USD");
  const exchangeRate = Number(input.exchangeRate);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 1_000_000) {
    throw new ValidationError("Exchange rate must be a positive finite number");
  }
  const fees = Number(input.feesCents);
  if (!Number.isSafeInteger(fees) || fees < 0 || fees >= amountReceived) {
    throw new ValidationError("Fees must be non-negative and less than the amount received");
  }
  const creditAmount = positiveCents(input.creditAmountCents, "Customer credit amount");
  if (creditAmount > amountReceived - fees) {
    throw new ValidationError("Customer credit cannot exceed settled funds after exchange fees");
  }
  const note = optionalText(input.note, "Internal note", 1000);

  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT status FROM voucher_submissions WHERE id=$1 ${forUpdate()}`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (voucher.status !== "awaiting_exchange_confirmation") {
      throw new ConflictError("Voucher must be awaiting exchange confirmation before approval");
    }
    await client.query(
      `UPDATE voucher_submissions
       SET status='approved', exchange_provider_reference=$1, exchange_received_cents=$2,
           exchange_currency=$3, exchange_rate=$4, exchange_fees_cents=$5,
           customer_credit_cents=$6, settlement_confirmed=true, approved_by=$7,
           approved_at=now(), internal_review_notes=CASE WHEN $8::text IS NULL
             THEN internal_review_notes ELSE concat_ws(E'\\n',internal_review_notes,$8) END,
           updated_at=now()
       WHERE id=$9`,
      [providerReference, amountReceived, exchangeCurrency, exchangeRate, fees, creditAmount, actor.userId, note, id],
    );
    await addReviewEvent(client, { id, actorId: actor.userId, action: "settlement_confirmed_and_approved", from: voucher.status, to: "approved", note });
    return { id, status: "approved" };
  });
}

export async function rejectVoucherSubmission(id: string, actor: AuthContext, reason: string, note?: string) {
  const rejectionReason = requiredText(reason, "Rejection reason", 1000);
  const reviewNote = optionalText(note, "Internal note", 1000);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT status FROM voucher_submissions WHERE id=$1 ${forUpdate()}`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (["credited", "rejected"].includes(voucher.status)) throw new ConflictError("Voucher submission is already complete");
    await client.query(
      `UPDATE voucher_submissions
       SET status='rejected', rejection_reason=$1, rejected_by=$2, rejected_at=now(),
           voucher_code_ciphertext=NULL, voucher_code_nonce=NULL, voucher_code_tag=NULL,
           internal_review_notes=CASE WHEN $3::text IS NULL THEN internal_review_notes
             ELSE concat_ws(E'\\n',internal_review_notes,$3) END,
           updated_at=now()
       WHERE id=$4`,
      [rejectionReason, actor.userId, reviewNote, id],
    );
    await addReviewEvent(client, { id, actorId: actor.userId, action: "rejected", from: voucher.status, to: "rejected", note: rejectionReason });
    const customer = await client.query(
      `SELECT customer_id, transaction_reference FROM voucher_submissions WHERE id=$1`,
      [id],
    );
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, payload)
       VALUES ($1,'VOUCHER_REJECTED','Voucher submission update',
               'Your voucher submission was not accepted. Review the reason in your funding history.',
               $2)`,
      [
        customer.rows[0].customer_id,
        JSON.stringify({ link: "/dashboard/funds", transactionReference: customer.rows[0].transaction_reference }),
      ],
    );
    return { id, status: "rejected" };
  });
}

export async function creditApprovedVoucher(id: string, actor: AuthContext) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT customer_id, transaction_reference, status, settlement_confirmed,
              customer_credit_cents, currency, approved_by
       FROM voucher_submissions WHERE id=$1 ${forUpdate()}`,
      [id],
    );
    const voucher = rows[0];
    if (!voucher) throw new NotFoundError("Voucher submission not found");
    if (voucher.status !== "approved" || voucher.settlement_confirmed !== true) {
      throw new ConflictError("Voucher requires confirmed settlement and approval before credit");
    }
    const amount = Number(voucher.customer_credit_cents);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new ValidationError("Voucher credit amount is invalid");

    await client.query(
      `INSERT INTO funds_accounts (user_id, currency) VALUES ($1,'USDC')
       ON CONFLICT (user_id,currency) DO NOTHING`,
      [voucher.customer_id],
    );
    const accountResult = await client.query(
      `SELECT id, available_balance, held_balance
       FROM funds_accounts WHERE user_id=$1 AND currency='USDC' ${forUpdate()}`,
      [voucher.customer_id],
    );
    const account = accountResult.rows[0];
    if (!account) throw new NotFoundError("Customer funds account not found");
    const availableAfter = Number(account.available_balance) + amount;
    await client.query(
      `UPDATE funds_accounts SET available_balance=$1, updated_at=now() WHERE id=$2`,
      [availableAfter, account.id],
    );
    const ledger = await client.query(
      `INSERT INTO ledger_entries
       (funds_account_id, entry_type, direction, amount, currency, reference_type,
        reference_id, idempotency_key, balance_after, metadata, category)
       VALUES ($1,'deposit','credit',$2,'USDC','voucher_submission',$3,$4,$5,$6,'customer_deposit')
       RETURNING id`,
      [
        account.id,
        amount,
        id,
        `voucher:${id}`,
        availableAfter + Number(account.held_balance),
        JSON.stringify({
          transactionReference: voucher.transaction_reference,
          customerId: voucher.customer_id,
          approvedBy: voucher.approved_by ?? actor.userId,
        }),
      ],
    );
    await client.query(
      `UPDATE voucher_submissions
       SET status='credited', credited_at=now(), credit_ledger_entry_id=$1,
           voucher_code_ciphertext=NULL, voucher_code_nonce=NULL, voucher_code_tag=NULL,
           updated_at=now()
       WHERE id=$2`,
      [ledger.rows[0].id, id],
    );
    await client.query(
      `INSERT INTO voucher_submission_events
       (voucher_submission_id, actor_user_id, action, from_status, to_status, metadata)
       VALUES ($1,$2,'wallet_credited','approved','credited',$3)`,
      [id, actor.userId, JSON.stringify({ amountCents: amount, currency: "USDC", ledgerEntryId: ledger.rows[0].id })],
    );
    await writeAudit(client, {
      actorUserId: actor.userId,
      action: "VOUCHER_WALLET_CREDITED",
      entityType: "voucher_submission",
      entityId: id,
      afterJson: { transactionReference: voucher.transaction_reference, amountCents: amount, ledgerEntryId: ledger.rows[0].id },
    });
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, payload)
       VALUES ($1,'VOUCHER_CREDITED','Voucher credited','Your verified voucher has been credited to your account balance.',$2)`,
      [voucher.customer_id, JSON.stringify({ link: "/dashboard/funds", transactionReference: voucher.transaction_reference })],
    );
    return { id, status: "credited", ledgerEntryId: ledger.rows[0].id, amountCents: amount };
  });
}
