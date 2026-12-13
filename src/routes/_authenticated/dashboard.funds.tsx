import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Bell,
  ChevronDown,
  ExternalLink,
  Info,
  Landmark,
  Lock,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useSession } from "@/hooks/use-session";
import {
  getFunds,
  getMyVoucherSubmissions,
  getVoucherCatalog,
  sendMessage,
  submitVoucher,
} from "@/lib/backend";

export const Route = createFileRoute("/_authenticated/dashboard/funds")({
  head: () => ({
    meta: [
      { title: "Add Funds — Auction Ledger" },
      { name: "description", content: "Submit a voucher to fund your Auction Ledger account." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: FundsPage,
});

const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtCurrency = (cents: number, currency: string) => {
  try {
    return (cents / 100).toLocaleString("en-US", { style: "currency", currency });
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
};

type VoucherReceiptFile = { base64: string; mimeType: string; fileName: string };

function readReceipt(file: File): Promise<VoucherReceiptFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected receipt"));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Could not read the selected receipt"));
        return;
      }
      resolve({
        base64: reader.result.slice(reader.result.indexOf(",") + 1),
        mimeType: file.type,
        fileName: file.name,
      });
    };
    reader.readAsDataURL(file);
  });
}

function FundsPage() {
  const { user } = useSession();
  const qc = useQueryClient();
  const [selectedCatalogId, setSelectedCatalogId] = useState("");
  const [faceValue, setFaceValue] = useState("");
  const [voucherCode, setVoucherCode] = useState("");
  const [purchaseReference, setPurchaseReference] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [notCredited, setNotCredited] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [payoutDetails, setPayoutDetails] = useState("");
  const [busy, setBusy] = useState(false);

  const { data: funds } = useQuery({
    queryKey: ["funds", user?.id],
    enabled: !!user?.id,
    queryFn: getFunds,
  });
  const { data: catalog = [] } = useQuery({
    queryKey: ["voucher-catalog"],
    queryFn: getVoucherCatalog,
    staleTime: 5 * 60 * 1000,
  });
  const { data: submissions = [] } = useQuery({
    queryKey: ["my-vouchers", user?.id],
    enabled: !!user?.id,
    queryFn: getMyVoucherSubmissions,
  });
  const chosenCatalog = catalog.find((item) => item.id === selectedCatalogId) ?? catalog[0];
  useEffect(() => {
    if (!selectedCatalogId && catalog.length) setSelectedCatalogId(catalog[0].id);
  }, [catalog, selectedCatalogId]);

  const rows = [
    ...submissions.map((item) => ({
      id: item.id,
      created_at: item.created_at,
      amount: (item.customer_credit_cents ?? item.face_value_cents) / 100,
      method: `Voucher — ${item.brand_name} (${item.transaction_reference})`,
      status: item.status,
    })),
  ].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));

  async function submitVoucherForm(event: React.FormEvent) {
    event.preventDefault();
    if (!chosenCatalog) return toast.error("No voucher brands are available yet");
    const denomination = Number(faceValue);
    if (!Number.isSafeInteger(denomination) || denomination <= 0) {
      return toast.error("Choose a valid voucher denomination");
    }
    if (receiptFile && receiptFile.size > 5 * 1024 * 1024) {
      return toast.error("Receipt must be 5 MB or smaller");
    }
    setBusy(true);
    try {
      const receipt = receiptFile ? await readReceipt(receiptFile) : undefined;
      await submitVoucher({
        catalogId: chosenCatalog.id,
        countryCode: chosenCatalog.country_code,
        currency: chosenCatalog.currency,
        faceValueCents: denomination,
        voucherCode,
        purchaseReference: purchaseReference || undefined,
        customerNote: customerNote || undefined,
        receipt,
        authorized,
        notCreditedAcknowledged: notCredited,
      });
      toast.success("Voucher submitted for review. Your balance has not been credited.");
      setVoucherCode("");
      setPurchaseReference("");
      setCustomerNote("");
      setReceiptFile(null);
      setAuthorized(false);
      setNotCredited(false);
      setFaceValue("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["my-vouchers"] }),
        qc.invalidateQueries({ queryKey: ["funds"] }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit voucher");
    } finally {
      setBusy(false);
    }
  }

  async function notifyMe(methodLabel: string) {
    try {
      await sendMessage({
        subject: `Notify me: ${methodLabel}`,
        body: `Please notify me when ${methodLabel} funding becomes available.`,
      });
      toast.success(`We'll notify you when ${methodLabel} is available.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send");
    }
  }

  async function withdraw(event: React.FormEvent) {
    event.preventDefault();
    const value = Number(withdrawAmount);
    if (!(value > 0)) return toast.error("Enter a valid amount");
    if (value > Number(funds?.available ?? 0)) return toast.error("Amount exceeds your balance");
    setBusy(true);
    try {
      await sendMessage({
        subject: "Withdrawal request",
        body: `Please process a payout of $${value.toFixed(2)}. Payout details: ${payoutDetails || "(not provided)"}.`,
      });
      toast.success("Withdrawal request submitted for review.");
      setWithdrawAmount("");
      setPayoutDetails("");
      qc.invalidateQueries({ queryKey: ["messages"] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="font-display text-2xl font-600 text-navy sm:text-3xl lg:text-4xl">
        Add Funds
      </h1>
      <p className="mt-1 text-[15px] text-ink-muted">Securely fund your investment account.</p>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface p-4">
        <div>
          <div className="text-[11px] font-500 uppercase tracking-wider text-ink-muted">
            Available Balance
          </div>
          <div className="mt-0.5 font-display text-2xl font-600 text-success tabular-nums">
            {fmt(funds?.available ?? 0)}
          </div>
        </div>
        <p className="hidden max-w-[300px] text-right text-xs text-ink-muted sm:block">
          Voucher submissions are reviewed before any funds are credited.
        </p>
      </div>
      <details className="group mt-3 rounded-xl border border-hairline bg-surface-alt p-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-600 text-navy [&::-webkit-details-marker]:hidden">
          <Info className="size-4" /> How voucher funding works
          <ChevronDown className="ml-auto size-4 text-ink-muted transition-transform group-open:rotate-180" />
        </summary>
        <p className="mt-2 text-sm text-ink-muted">
          Submit a supported voucher and its purchase details. An administrator verifies the voucher
          and settlement before approving a credit. Submitting a voucher does not immediately add
          money to your balance.
        </p>
      </details>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
        <section className="min-w-0">
          <h2 className="font-display text-lg font-600 text-navy">Voucher Funding</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Submit an eligible voucher for administrator review.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-xl border-2 border-success bg-success-soft/40 p-3.5">
              <div className="grid size-9 place-items-center rounded-full bg-success/15 text-success">
                <Wallet className="size-4.5" />
              </div>
              <div className="mt-2.5 font-600 text-navy">Voucher</div>
              <span className="mt-1 inline-block rounded bg-success/15 px-2 py-0.5 text-xs font-500 text-success">
                Available
              </span>
              <p className="mt-2 text-xs text-ink-muted">
                Submit an eligible voucher code for administrator review.
              </p>
            </div>
            <div className="rounded-xl border border-hairline bg-surface p-3.5">
              <div className="grid size-9 place-items-center rounded-full bg-gold/20 text-navy">
                <Landmark className="size-4.5" />
              </div>
              <div className="mt-2.5 font-600 text-navy">Bank Transfer (ACH / Wire)</div>
              <span className="mt-1 inline-block rounded bg-gold/25 px-2 py-0.5 text-xs font-500 text-navy">
                Coming Soon
              </span>
              <p className="mt-2 text-xs text-ink-muted">
                Bank transfer funding is not available yet.
              </p>
              <button
                type="button"
                onClick={() => notifyMe("Bank Transfer (ACH / Wire)")}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-hairline px-3 py-2 text-xs font-600 text-navy"
              >
                Notify Me <Bell className="size-3.5" />
              </button>
            </div>
          </div>

          <form
            onSubmit={submitVoucherForm}
            className="mt-5 space-y-4 rounded-xl border border-hairline bg-surface p-5"
          >
            <div>
              <h3 className="font-display text-lg font-600 text-navy">Submit a Voucher</h3>
              <p className="mt-1 text-sm text-ink-muted">
                Your code is encrypted and held for review; it will not be credited automatically.
              </p>
            </div>
            {!catalog.length ? (
              <p className="rounded-lg bg-surface-alt p-4 text-sm text-ink-muted">
                Voucher brands are not configured yet. Please check back later or contact support.
              </p>
            ) : (
              <>
                <label className="block text-sm font-500 text-navy">
                  Voucher brand
                  <select
                    required
                    value={chosenCatalog?.id ?? ""}
                    onChange={(event) => {
                      setSelectedCatalogId(event.target.value);
                      setFaceValue("");
                      setReceiptFile(null);
                    }}
                    className="input mt-1"
                  >
                    {catalog.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.country_code} · {item.currency}
                      </option>
                    ))}
                  </select>
                </label>
                {chosenCatalog && (
                  <>
                    <div className="rounded-lg bg-surface-alt p-3 text-sm text-ink-muted">
                      {chosenCatalog.logo_url && (
                        <img
                          src={chosenCatalog.logo_url}
                          alt={`${chosenCatalog.name} logo`}
                          className="mb-2 h-10 max-w-32 object-contain"
                        />
                      )}
                      {chosenCatalog.description}
                      {chosenCatalog.instructions && (
                        <p className="mt-1">{chosenCatalog.instructions}</p>
                      )}
                      <a
                        className="mt-2 inline-flex items-center gap-1 font-600 text-navy underline"
                        href={chosenCatalog.purchase_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Visit official purchase site <ExternalLink className="size-3.5" />
                      </a>
                    </div>
                    <label className="block text-sm font-500 text-navy">
                      Voucher value ({chosenCatalog.currency})
                      <select
                        required
                        value={faceValue}
                        onChange={(event) => setFaceValue(event.target.value)}
                        className="input mt-1"
                      >
                        <option value="">Select a denomination</option>
                        {chosenCatalog.denominations_cents.map((value) => (
                          <option key={value} value={value}>
                            {fmtCurrency(value, chosenCatalog.currency)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-500 text-navy">
                      Voucher code
                      <input
                        required
                        autoComplete="off"
                        type="password"
                        maxLength={200}
                        value={voucherCode}
                        onChange={(event) => setVoucherCode(event.target.value)}
                        className="input mt-1"
                      />
                    </label>
                    <label className="block text-sm font-500 text-navy">
                      Purchase reference{" "}
                      <span className="font-normal text-ink-muted">(optional)</span>
                      <input
                        maxLength={150}
                        value={purchaseReference}
                        onChange={(event) => setPurchaseReference(event.target.value)}
                        className="input mt-1"
                      />
                    </label>
                    {chosenCatalog.receipt_required && (
                      <label className="block text-sm font-500 text-navy">
                        Purchase receipt
                        <input
                          required
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(event) => setReceiptFile(event.target.files?.[0] ?? null)}
                          className="mt-1 block w-full text-sm"
                        />
                        <span className="mt-1 block text-xs text-ink-muted">
                          JPG, PNG, WebP or PDF, up to 5 MB.
                        </span>
                      </label>
                    )}
                    {!chosenCatalog.receipt_required && (
                      <label className="block text-sm font-500 text-navy">
                        Purchase receipt{" "}
                        <span className="font-normal text-ink-muted">(optional)</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(event) => setReceiptFile(event.target.files?.[0] ?? null)}
                          className="mt-1 block w-full text-sm"
                        />
                      </label>
                    )}
                    <label className="block text-sm font-500 text-navy">
                      Note for the reviewer{" "}
                      <span className="font-normal text-ink-muted">(optional)</span>
                      <textarea
                        maxLength={500}
                        value={customerNote}
                        onChange={(event) => setCustomerNote(event.target.value)}
                        className="input mt-1 min-h-20 py-2"
                      />
                    </label>
                    <label className="flex items-start gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={authorized}
                        onChange={(event) => setAuthorized(event.target.checked)}
                      />
                      I am authorized to submit this voucher and confirm the details are accurate.
                    </label>
                    <label className="flex items-start gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={notCredited}
                        onChange={(event) => setNotCredited(event.target.checked)}
                      />
                      I understand my account will not be credited until review and settlement are
                      confirmed.
                    </label>
                    <button
                      disabled={busy}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy px-5 py-3.5 text-sm font-600 text-primary-foreground disabled:opacity-60"
                    >
                      <Lock className="size-4" />{" "}
                      {busy ? "Submitting…" : "Submit voucher for review"}
                    </button>
                  </>
                )}
              </>
            )}
            <p className="flex items-center gap-1.5 text-xs text-ink-muted">
              <ShieldCheck className="size-3.5 text-success" /> Voucher codes are encrypted and
              visible only to authorized reviewers.
            </p>
          </form>
        </section>
        <aside className="space-y-4">
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <div className="flex items-center gap-1.5 text-sm font-600 text-navy">
              <Info className="size-4" />
              Review and crediting
            </div>
            <p className="mt-2 text-xs text-ink-muted">
              Voucher codes are verified by an administrator. Only confirmed settlement can lead to
              an approved wallet credit.
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-alt p-4">
            <div className="flex items-center gap-1.5 text-sm font-600 text-navy">
              <ShieldCheck className="size-4" />
              Security
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-ink-muted">
              <li>Codes are encrypted at rest</li>
              <li>Receipts are private</li>
              <li>Credits are audited</li>
            </ul>
          </div>
        </aside>
      </div>

      <h2 className="mt-8 font-display text-xl font-600 text-navy">Withdraw Funds</h2>
      <form
        onSubmit={withdraw}
        className="mt-3 grid gap-3 rounded-xl border border-hairline bg-surface p-5 sm:grid-cols-3"
      >
        <label className="text-sm">
          Amount (USD)
          <input
            required
            type="number"
            min="1"
            step="0.01"
            value={withdrawAmount}
            onChange={(event) => setWithdrawAmount(event.target.value)}
            className="input mt-1"
          />
        </label>
        <label className="text-sm sm:col-span-2">
          Payout details
          <input
            value={payoutDetails}
            onChange={(event) => setPayoutDetails(event.target.value)}
            className="input mt-1"
            placeholder="How should we contact you about the payout?"
          />
        </label>
        <div>
          <button
            disabled={busy}
            className="rounded-md border border-hairline bg-surface px-5 py-2 text-sm font-600 text-navy disabled:opacity-60"
          >
            {busy ? "Submitting…" : "Request withdrawal"}
          </button>
        </div>
      </form>

      <h2 className="mt-8 font-display text-xl font-600 text-navy">Recent Requests</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-hairline bg-surface">
        {!rows.length ? (
          <p className="p-8 text-center text-sm text-ink-muted">No requests yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-hairline bg-surface-alt text-left text-xs uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="px-4 py-2">Date</th>
                  <th className="px-4 py-2">Amount</th>
                  <th className="px-4 py-2">Method / Reference</th>
                  <th className="px-4 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-hairline/50 last:border-0">
                    <td className="px-4 py-2 text-xs">
                      {new Date(row.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-2 font-600">{fmt(row.amount)}</td>
                    <td className="px-4 py-2 text-xs">{row.method}</td>
                    <td className="px-4 py-2">
                      <StatusPill status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <style>{`.input{min-height:36px;border-radius:6px;border:1px solid var(--hairline);background:var(--surface);padding:0 10px;font-size:14px;width:100%;display:block}`}</style>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const color =
    status === "credited" || status === "completed"
      ? "bg-emerald-100 text-emerald-800"
      : status === "rejected" || status === "failed"
        ? "bg-red-100 text-red-800"
        : status === "approved"
          ? "bg-blue-100 text-blue-800"
          : "bg-amber-100 text-amber-800";
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-500 ${color}`}>
      {status.replaceAll("_", " ")}
    </span>
  );
}
