import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Plus, Save } from "lucide-react";
import { request } from "@/lib/backend-auth";
import type { VoucherCatalogItem } from "@/lib/backend";

export const Route = createFileRoute("/admin/vouchers")({
  component: AdminVouchers,
});

type VoucherStatus =
  | "pending_review"
  | "under_verification"
  | "awaiting_exchange_confirmation"
  | "approved"
  | "credited"
  | "rejected";
type AdminVoucher = {
  id: string;
  transaction_reference: string;
  customer_id: string;
  full_name: string | null;
  email: string;
  brand_name: string;
  face_value_cents: number;
  currency: string;
  country_code: string;
  voucher_code_last4: string;
  purchase_reference: string | null;
  customer_note?: string | null;
  receipt_document_id: string | null;
  status: VoucherStatus;
  rejection_reason: string | null;
  exchange_provider_reference: string | null;
  exchange_received_cents: number | null;
  exchange_fees_cents: number | null;
  customer_credit_cents: number | null;
  created_at: string;
};
type VoucherDetail = AdminVoucher & {
  internal_review_notes: string | null;
  events: Array<{
    id: string;
    action: string;
    note: string | null;
    actor_name: string | null;
    actor_email: string | null;
    created_at: string;
  }>;
};

const money = (cents: number | null | undefined, currency = "USD") => {
  if (cents == null) return "—";
  try {
    return (cents / 100).toLocaleString("en-US", { style: "currency", currency });
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
};

const emptyCatalog = {
  name: "",
  description: "",
  logo_url: "",
  purchase_url: "",
  country_code: "US",
  currency: "USD",
  voucher_type: "",
  denominations: "",
  instructions: "",
  receipt_required: true,
  status: "inactive" as "active" | "inactive",
};

function encodeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the logo image"));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Could not read the logo image"));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function AdminVouchers() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"review" | "catalog">("review");
  const [filter, setFilter] = useState("pending_review");
  const [editing, setEditing] = useState<string | null>(null);
  const [catalogFormOpen, setCatalogFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyCatalog);
  const [storedLogoUrl, setStoredLogoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["admin-vouchers", filter],
    queryFn: () =>
      request<AdminVoucher[]>(`/api/v1/admin/vouchers?status=${encodeURIComponent(filter)}`),
    enabled: tab === "review",
  });
  const { data: catalog = [] } = useQuery({
    queryKey: ["admin-voucher-catalog"],
    queryFn: () =>
      request<(VoucherCatalogItem & { status: "active" | "inactive" })[]>(
        "/api/v1/admin/vouchers/catalog",
      ),
    enabled: tab === "catalog",
  });
  const { data: detail } = useQuery({
    queryKey: ["admin-voucher-detail", detailId],
    queryFn: () => request<VoucherDetail>(`/api/v1/admin/vouchers/${detailId}`),
    enabled: tab === "review" && !!detailId,
  });

  function invalidate() {
    qc.invalidateQueries({ queryKey: ["admin-vouchers"] });
    qc.invalidateQueries({ queryKey: ["admin-voucher-catalog"] });
    qc.invalidateQueries({ queryKey: ["voucher-catalog"] });
  }

  async function act(id: string, action: string, payload?: object) {
    setBusy(true);
    try {
      await request(`/api/v1/admin/vouchers/${id}${action}`, {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      });
      toast.success("Voucher updated");
      invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update voucher");
    } finally {
      setBusy(false);
    }
  }

  async function beginReview(row: AdminVoucher) {
    const note = window.prompt("Optional internal review note") ?? "";
    await act(row.id, "/review/start", { note });
  }

  async function awaitExchange(row: AdminVoucher) {
    const note = window.prompt("Optional note for the review history") ?? "";
    await act(row.id, "/review/await-exchange", { note });
  }

  async function approve(row: AdminVoucher) {
    const providerReference = window.prompt("Verified settlement provider/reference:");
    if (!providerReference?.trim()) return;
    const received = window.prompt("Amount received in USD:");
    if (!received) return;
    const fees = window.prompt("Exchange/settlement fees in USD:", "0");
    if (fees == null) return;
    const credit = window.prompt("Customer credit in USD:");
    if (!credit) return;
    const exchangeRate = window.prompt("USD received per 1 unit of voucher currency:", "1");
    if (!exchangeRate) return;
    const note = window.prompt("Optional internal note") ?? "";
    if (
      !window.confirm("Confirm that the provider settlement has completed and funds were received?")
    )
      return;
    await act(row.id, "/review/approve", {
      settlementConfirmed: true,
      providerReference,
      amountReceivedCents: Math.round(Number(received) * 100),
      exchangeCurrency: "USD",
      exchangeRate: Number(exchangeRate),
      feesCents: Math.round(Number(fees) * 100),
      creditAmountCents: Math.round(Number(credit) * 100),
      note,
    });
  }

  async function reject(row: AdminVoucher) {
    const reason = window.prompt("Reason for rejection:");
    if (!reason?.trim()) return;
    const note = window.prompt("Optional internal note") ?? "";
    await act(row.id, "/review/reject", { reason, note });
  }

  async function revealCode(row: AdminVoucher) {
    try {
      const result = await request<{ code: string }>(`/api/v1/admin/vouchers/${row.id}/code`);
      window.alert(`Voucher code: ${result.code}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not reveal voucher code");
    }
  }

  async function openReceipt(row: AdminVoucher) {
    try {
      const result = await request<{ url: string }>(`/api/v1/admin/vouchers/${row.id}/receipt`);
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open receipt");
    }
  }

  function editCatalog(item?: VoucherCatalogItem & { status: "active" | "inactive" }) {
    setEditing(item?.id ?? null);
    setCatalogFormOpen(true);
    setStoredLogoUrl(
      item?.logo_url?.startsWith("/api/v1/public/vouchers/catalog/") ? item.logo_url : null,
    );
    setForm(
      item
        ? {
            name: item.name,
            description: item.description ?? "",
            logo_url: item.logo_url?.startsWith("/api/v1/public/vouchers/catalog/")
              ? ""
              : (item.logo_url ?? ""),
            purchase_url: item.purchase_url,
            country_code: item.country_code,
            currency: item.currency,
            voucher_type: item.voucher_type,
            denominations: item.denominations_cents
              .map((value) => (value / 100).toString())
              .join(", "),
            instructions: item.instructions ?? "",
            receipt_required: item.receipt_required,
            status: item.status,
          }
        : { ...emptyCatalog },
    );
  }

  async function saveCatalog(event: React.FormEvent) {
    event.preventDefault();
    const denominations = form.denominations.split(",").map((value) => Number(value.trim()));
    if (
      !denominations.length ||
      denominations.some((value) => !Number.isFinite(value) || value <= 0)
    ) {
      return toast.error("Enter valid voucher denominations separated by commas");
    }
    const amountCents = denominations.map((value) => Math.round(value * 100));
    setBusy(true);
    try {
      const body = {
        name: form.name,
        description: form.description,
        logoUrl: form.logo_url || storedLogoUrl,
        purchaseUrl: form.purchase_url,
        countryCode: form.country_code,
        currency: form.currency,
        voucherType: form.voucher_type,
        denominationsCents: amountCents,
        minimumAmountCents: Math.min(...amountCents),
        maximumAmountCents: Math.max(...amountCents),
        instructions: form.instructions,
        receiptRequired: form.receipt_required,
        status: form.status,
      };
      await request(`/api/v1/admin/vouchers/catalog${editing ? `/${editing}` : ""}`, {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      toast.success(editing ? "Voucher brand updated" : "Voucher brand created");
      setEditing(null);
      setCatalogFormOpen(false);
      setStoredLogoUrl(null);
      setForm({ ...emptyCatalog });
      invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save voucher brand");
    } finally {
      setBusy(false);
    }
  }

  async function uploadLogo(id: string, file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return toast.error("Choose a JPG, PNG or WebP logo");
    }
    if (file.size > 2 * 1024 * 1024) return toast.error("Logo must be 2 MB or smaller");
    setBusy(true);
    try {
      await request(`/api/v1/admin/vouchers/catalog/${id}/logo`, {
        method: "POST",
        body: JSON.stringify({ base64: await encodeImage(file), mimeType: file.type }),
      });
      toast.success("Voucher brand logo updated");
      invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload voucher logo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-600 text-navy">Voucher Funding</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Review submitted vouchers and manage the public voucher catalogue.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab("review")}
            className={`rounded-md px-3 py-2 text-sm font-600 ${tab === "review" ? "bg-navy text-primary-foreground" : "border border-hairline"}`}
          >
            Submissions
          </button>
          <button
            onClick={() => setTab("catalog")}
            className={`rounded-md px-3 py-2 text-sm font-600 ${tab === "catalog" ? "bg-navy text-primary-foreground" : "border border-hairline"}`}
          >
            Catalogue
          </button>
        </div>
      </div>

      {tab === "review" && (
        <>
          {detail && (
            <section className="mt-4 rounded-xl border border-hairline bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-600 text-navy">
                    Submission details · {detail.transaction_reference}
                  </h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    Purchase reference: {detail.purchase_reference || "—"}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    Customer note: {detail.customer_note || "—"}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    Internal notes: {detail.internal_review_notes || "—"}
                  </p>
                </div>
                <button className="action" onClick={() => setDetailId(null)}>
                  Close
                </button>
              </div>
              <h3 className="mt-3 text-xs font-600 uppercase tracking-wider text-ink-muted">
                Review history
              </h3>
              <ol className="mt-2 space-y-2">
                {detail.events.map((event) => (
                  <li key={event.id} className="border-l-2 border-hairline pl-3 text-xs">
                    <span className="font-600">{event.action.replaceAll("_", " ")}</span>
                    {" · "}
                    {event.actor_name || event.actor_email || "System"}
                    {" · "}
                    {new Date(event.created_at).toLocaleString()}
                    {event.note && <p className="mt-0.5 text-ink-muted">{event.note}</p>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          <div className="mt-5 flex justify-end">
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="h-9 rounded-md border border-hairline bg-surface px-2 text-sm"
            >
              <option value="pending_review">Pending review</option>
              <option value="under_verification">Under verification</option>
              <option value="awaiting_exchange_confirmation">Awaiting settlement</option>
              <option value="approved">Approved / awaiting credit</option>
              <option value="credited">Credited</option>
              <option value="rejected">Rejected</option>
              <option value="all">All submissions</option>
            </select>
          </div>
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline bg-surface">
            {isLoading ? (
              <p className="p-8 text-center text-sm text-ink-muted">Loading submissions…</p>
            ) : !rows.length ? (
              <p className="p-8 text-center text-sm text-ink-muted">No vouchers in this status.</p>
            ) : (
              <table className="w-full min-w-[1100px] text-sm">
                <thead className="border-b border-hairline bg-surface-alt text-left text-xs uppercase tracking-wider text-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Submitted</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Voucher</th>
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Settlement / Credit</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b border-hairline/50 align-top last:border-0"
                    >
                      <td className="px-3 py-3 text-xs">
                        {new Date(row.created_at).toLocaleString()}
                        <br />
                        <span className="font-mono">{row.transaction_reference}</span>
                      </td>
                      <td className="px-3 py-3">
                        {row.full_name || row.customer_id.slice(0, 8)}
                        <br />
                        <span className="text-xs text-ink-muted">{row.email}</span>
                      </td>
                      <td className="px-3 py-3">
                        {row.brand_name}
                        <br />
                        <span className="text-xs text-ink-muted">
                          {money(row.face_value_cents, row.currency)} · {row.country_code}
                        </span>
                        {row.purchase_reference && (
                          <span className="mt-1 block text-xs text-ink-muted">
                            Ref: {row.purchase_reference}
                          </span>
                        )}
                        {row.customer_note && (
                          <span className="mt-1 block max-w-48 text-xs text-ink-muted">
                            Note: {row.customer_note}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        •••• {row.voucher_code_last4}
                        <br />
                        <button
                          className="text-xs text-navy underline"
                          onClick={() => revealCode(row)}
                        >
                          Reveal securely
                        </button>
                      </td>
                      <td className="px-3 py-3 text-xs">
                        Received: {money(row.exchange_received_cents)}
                        <br />
                        Credit: {money(row.customer_credit_cents)}
                        <br />
                        Fees: {money(row.exchange_fees_cents)}
                      </td>
                      <td className="px-3 py-3">
                        <span className="rounded bg-surface-alt px-2 py-1 text-xs">
                          {row.status.replaceAll("_", " ")}
                        </span>
                        {row.rejection_reason && (
                          <p className="mt-1 max-w-40 text-xs text-red-700">
                            {row.rejection_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            className="action"
                            onClick={() => setDetailId(detailId === row.id ? null : row.id)}
                          >
                            Details
                          </button>
                          {row.receipt_document_id && (
                            <button className="action" onClick={() => openReceipt(row)}>
                              Receipt <ExternalLink className="inline size-3" />
                            </button>
                          )}
                          {row.status === "pending_review" && (
                            <button
                              disabled={busy}
                              className="action"
                              onClick={() => beginReview(row)}
                            >
                              Start review
                            </button>
                          )}
                          {row.status === "under_verification" && (
                            <button
                              disabled={busy}
                              className="action"
                              onClick={() => awaitExchange(row)}
                            >
                              Await settlement
                            </button>
                          )}
                          {row.status === "awaiting_exchange_confirmation" && (
                            <>
                              <button
                                disabled={busy}
                                className="action"
                                onClick={() => approve(row)}
                              >
                                Confirm &amp; approve
                              </button>
                              <button
                                disabled={busy}
                                className="action danger"
                                onClick={() => reject(row)}
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {row.status === "under_verification" && (
                            <button
                              disabled={busy}
                              className="action danger"
                              onClick={() => reject(row)}
                            >
                              Reject
                            </button>
                          )}
                          {row.status === "approved" && (
                            <button
                              disabled={busy}
                              className="action"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    "Credit the approved amount to the customer wallet?",
                                  )
                                )
                                  void act(row.id, "/credit");
                              }}
                            >
                              Credit wallet
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === "catalog" && (
        <>
          <div className="mt-5 flex justify-end">
            <button className="action" onClick={() => editCatalog()}>
              <Plus className="inline size-4" /> Add voucher brand
            </button>
          </div>
          {catalogFormOpen ? (
            <form
              onSubmit={saveCatalog}
              className="mt-4 grid gap-3 rounded-xl border border-hairline bg-surface p-5 sm:grid-cols-2"
            >
              <h2 className="font-display text-lg font-600 text-navy sm:col-span-2">
                {editing ? "Edit voucher brand" : "New voucher brand"}
              </h2>
              <Field
                label="Brand name"
                value={form.name}
                onChange={(name) => setForm({ ...form, name })}
                required
              />
              <Field
                label="Voucher type"
                value={form.voucher_type}
                onChange={(voucher_type) => setForm({ ...form, voucher_type })}
                required
              />
              <Field
                label="Country code"
                value={form.country_code}
                onChange={(country_code) => setForm({ ...form, country_code })}
                required
                maxLength={2}
              />
              <Field
                label="Currency code"
                value={form.currency}
                onChange={(currency) => setForm({ ...form, currency })}
                required
                maxLength={3}
              />
              <Field
                label="Official purchase URL (HTTPS)"
                value={form.purchase_url}
                onChange={(purchase_url) => setForm({ ...form, purchase_url })}
                required
                type="url"
              />
              <Field
                label="Logo URL (HTTPS, optional)"
                value={form.logo_url}
                onChange={(logo_url) => setForm({ ...form, logo_url })}
                type="url"
              />
              <label className="text-sm sm:col-span-2">
                Description
                <textarea
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  className="input mt-1 min-h-16 py-2"
                />
              </label>
              <label className="text-sm sm:col-span-2">
                Customer instructions
                <textarea
                  value={form.instructions}
                  onChange={(event) => setForm({ ...form, instructions: event.target.value })}
                  className="input mt-1 min-h-16 py-2"
                />
              </label>
              <label className="text-sm sm:col-span-2">
                Denominations (e.g. 25, 50, 100)
                <input
                  required
                  value={form.denominations}
                  onChange={(event) => setForm({ ...form, denominations: event.target.value })}
                  className="input mt-1"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.receipt_required}
                  onChange={(event) => setForm({ ...form, receipt_required: event.target.checked })}
                />{" "}
                Require purchase receipt
              </label>
              <label className="text-sm">
                Status
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm({ ...form, status: event.target.value as "active" | "inactive" })
                  }
                  className="input mt-1"
                >
                  <option value="inactive">Inactive</option>
                  <option value="active">Active</option>
                </select>
              </label>
              <div className="flex gap-2 sm:col-span-2">
                <button disabled={busy} className="action">
                  <Save className="inline size-4" /> {busy ? "Saving…" : "Save brand"}
                </button>
                <button
                  type="button"
                  className="action"
                  onClick={() => {
                    setEditing(null);
                    setCatalogFormOpen(false);
                    setStoredLogoUrl(null);
                    setForm({ ...emptyCatalog });
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
          <div className="mt-4 overflow-x-auto rounded-xl border border-hairline bg-surface">
            {!catalog.length ? (
              <p className="p-8 text-center text-sm text-ink-muted">No brands configured.</p>
            ) : (
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b border-hairline bg-surface-alt text-left text-xs uppercase tracking-wider text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">Brand</th>
                    <th className="px-4 py-2">Country / Currency</th>
                    <th className="px-4 py-2">Denominations</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2">Edit</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.map((item) => (
                    <tr key={item.id} className="border-b border-hairline/50 last:border-0">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {item.logo_url && (
                            <img
                              src={item.logo_url}
                              alt=""
                              className="size-8 rounded object-contain"
                            />
                          )}
                          <span>
                            {item.name}
                            <br />
                            <span className="text-xs text-ink-muted">{item.voucher_type}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {item.country_code} / {item.currency}
                      </td>
                      <td className="px-4 py-3">
                        {item.denominations_cents
                          .map((value) => money(value, item.currency))
                          .join(", ")}
                      </td>
                      <td className="px-4 py-3">{item.status}</td>
                      <td className="px-4 py-3">
                        <div className="flex gap-2">
                          <button className="action" onClick={() => editCatalog(item)}>
                            Edit
                          </button>
                          <label className="action cursor-pointer">
                            Upload logo
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              disabled={busy}
                              className="sr-only"
                              onChange={(event) => {
                                void uploadLogo(item.id, event.target.files?.[0]);
                                event.currentTarget.value = "";
                              }}
                            />
                          </label>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      <style>{`.action{border:1px solid var(--hairline);border-radius:6px;padding:5px 8px;font-size:12px;font-weight:600;color:var(--navy)}.action:disabled{opacity:.5}.action.danger{color:#b91c1c}.input{min-height:36px;border-radius:6px;border:1px solid var(--hairline);background:var(--surface);padding:0 10px;font-size:14px;width:100%;display:block}`}</style>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  maxLength,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  maxLength?: number;
  type?: string;
}) {
  return (
    <label className="text-sm">
      {label}
      <input
        type={type}
        required={required}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="input mt-1"
      />
    </label>
  );
}
