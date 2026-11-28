import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Landmark, CreditCard, CircleDollarSign, Check, Info, ShieldCheck, Bell,
  Lock, ArrowRight, Wallet, Send, BadgeCheck, PiggyBank, Copy, ChevronDown, ExternalLink,
} from "lucide-react";
import { useSession } from "@/hooks/use-session";
import {
  getFunds, getDeposits, createUsdcDeposit, sendMessage,
  getOnRampConfig, getOnRampOrders, createOnRampOrder,
} from "@/lib/backend";
import {
  NETWORKS, NETWORK_DISPLAY, QUICK_AMOUNTS, USDC_ADDRESSES, type NetworkKey,
} from "@/lib/funding";

export const Route = createFileRoute("/_authenticated/dashboard/funds")({
  head: () => ({
    meta: [
      { title: "Add Funds — Auction Ledger" },
      { name: "description", content: "Securely fund your Auction Ledger account with USDC." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: FundsPage,
});

const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtUSDC = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function FundsPage() {
  const { user } = useSession();
  const qc = useQueryClient();
  const { data: funds } = useQuery({
    queryKey: ["funds", user?.id],
    enabled: !!user?.id,
    queryFn: getFunds,
  });
  const { data: rows = [] } = useQuery({
    queryKey: ["deposits", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const deposits = await getDeposits();
      return deposits.map((d) => ({
        id: d.id,
        kind: "deposit",
        amount: d.expected_amount ?? 0,
        method: `USDC — ${d.network_code}`,
        status: d.status,
        created_at: d.created_at,
      }));
    },
  });

  const { data: onramp } = useQuery({
    queryKey: ["onramp-config"],
    queryFn: getOnRampConfig,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const { data: onrampOrders = [] } = useQuery({
    queryKey: ["onramp", user?.id],
    enabled: !!user?.id,
    queryFn: getOnRampOrders,
  });

  const allRows = [
    ...rows,
    ...onrampOrders.map((o) => ({
      id: o.id,
      kind: "card purchase",
      amount: (o.deliveredCryptoCents ?? o.fiatAmountCents) / 100,
      method: `Card — ${o.cryptoSymbol}`,
      status: o.status,
      created_at: o.createdAt,
    })),
  ].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));

  const pendingOnramp = onrampOrders.some(
    (o) => !["credited", "failed", "cancelled", "expired", "refunded", "verification_failed"].includes(o.status),
  );
  useEffect(() => {
    if (!pendingOnramp) return;
    const t = setInterval(() => {
      qc.invalidateQueries({ queryKey: ["onramp"] });
      qc.invalidateQueries({ queryKey: ["funds"] });
    }, 15000);
    return () => clearInterval(t);
  }, [pendingOnramp, qc]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("onramp")) {
      qc.invalidateQueries({ queryKey: ["onramp"] });
      qc.invalidateQueries({ queryKey: ["funds"] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [amount, setAmount] = useState("5000.00");
  const [network, setNetwork] = useState<NetworkKey>("base");
  const [method, setMethod] = useState<"usdc" | "card">("usdc");
  const [busy, setBusy] = useState(false);
  const [deposit, setDeposit] = useState<{ address: string; id: string } | null>(null);

  const amt = Number(amount) || 0;
  const fee = NETWORKS.find((n) => n.key === network)!.fee;
  const receive = Math.max(amt - fee, 0);

  async function generate() {
    if (!(amt > 0)) return toast.error("Enter a valid amount");
    setBusy(true);
    try {
      const res = await createUsdcDeposit({
        networkCode: network,
        tokenSymbol: "USDC",
        expectedAmountCents: Math.round(amt * 100),
      });
      setDeposit({ address: USDC_ADDRESSES[network], id: res.id });
      toast.success("Deposit created — send USDC to the address below.");
      qc.invalidateQueries({ queryKey: ["deposits"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create deposit");
    } finally {
      setBusy(false);
    }
  }

  async function payWithCard() {
    const cents = Math.round(amt * 100);
    const min = onramp?.minCents ?? 2000;
    const max = onramp?.maxCents ?? 1000000;
    if (cents < min || cents > max) {
      return toast.error(`Enter an amount between ${fmt(min / 100)} and ${fmt(max / 100)}`);
    }
    setBusy(true);
    try {
      const email = (user as { email?: string } | null)?.email;
      const res = await createOnRampOrder({ fiatAmountCents: cents, email });
      window.open(res.widgetUrl, "_blank", "noopener,noreferrer");
      toast.success("Complete your card payment in the new window. Your USDC is credited once confirmed.");
      qc.invalidateQueries({ queryKey: ["onramp"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start card payment");
    } finally {
      setBusy(false);
    }
  }

  async function notifyMe(methodLabel: string) {
    try {
      await sendMessage({ subject: `Notify me: ${methodLabel}`, body: `Please notify me when ${methodLabel} funding becomes available.` });
      toast.success(`We'll notify you when ${methodLabel} is available.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send");
    }
  }

  const [wAmount, setWAmount] = useState("");
  const [wRef, setWRef] = useState("");
  async function withdraw(e: React.FormEvent) {
    e.preventDefault();
    const w = Number(wAmount);
    if (!(w > 0)) return toast.error("Enter a valid amount");
    if (w > Number(funds?.available ?? 0)) return toast.error("Amount exceeds your balance");
    setBusy(true);
    try {
      await sendMessage({
        subject: "Withdrawal request",
        body: `Please process a USDC payout of $${w.toFixed(2)} to ${wRef || "(wallet address not provided)"}.`,
      });
      toast.success("Withdrawal request submitted for review.");
      setWAmount(""); setWRef("");
      qc.invalidateQueries({ queryKey: ["messages"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {/* Page intro */}
      <div>
        <h1 className="font-display text-2xl font-600 text-navy sm:text-3xl lg:text-4xl">Add Funds</h1>
        <p className="mt-1 text-[15px] text-ink-muted">Securely fund your investment account.</p>

        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface p-3 sm:mt-4 sm:p-4">
          <div>
            <div className="text-[11px] font-500 uppercase tracking-wider text-ink-muted">Available Balance</div>
            <div className="mt-0.5 font-display text-2xl font-600 text-success tabular-nums">{fmt(funds?.available ?? 0)}</div>
          </div>
          <p className="hidden max-w-[260px] text-right text-xs text-ink-muted sm:block">
            Add funds to participate in available tax lien investment opportunities. Deposits are
            credited after successful confirmation.
          </p>
          <p className="text-xs text-ink-muted sm:hidden">USDC · Instant &amp; secure</p>
        </div>

        <details className="group mt-3 rounded-xl border border-hairline bg-surface-alt p-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-600 text-navy [&::-webkit-details-marker]:hidden">
            <Info className="size-4 text-navy" />
            How deposits work
            <ChevronDown className="ml-auto size-4 text-ink-muted transition-transform group-open:rotate-180" />
          </summary>
          <p className="mt-2 text-sm text-ink-muted">
            All deposits are securely tracked and credited to your account after successful
            confirmation. Deposited USDC goes to your available balance and can be used to bid on
            tax lien investment opportunities.
          </p>
          <p className="mt-2 text-sm text-ink-muted">
            During our initial rollout we're offering funding through USDC while completing
            integration with additional payment methods, including ACH, wire transfer, and
            debit/credit cards. More options will be introduced as they become available.
          </p>
        </details>
      </div>

      <div className="mt-5 grid gap-5 sm:mt-6 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          {/* 1. method */}
          <h2 className="font-display text-lg font-600 text-navy">Choose Funding Method</h2>
          <p className="mt-1 text-sm text-ink-muted">Select how you'd like to fund your account.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <button
              type="button"
              onClick={() => { setMethod("usdc"); setDeposit(null); }}
              className={`relative rounded-xl border-2 p-3.5 text-left ${method === "usdc" ? "border-success bg-success-soft/40" : "border-hairline bg-surface hover:border-success/50"}`}
            >
              {method === "usdc" && (
                <span className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded-full bg-success text-white"><Check className="size-3" /></span>
              )}
              <div className="grid size-9 place-items-center rounded-full bg-success/15 text-success"><CircleDollarSign className="size-4.5" /></div>
              <div className="mt-2.5 font-600 text-navy">USDC (USD Coin)</div>
              <span className="mt-1 inline-block rounded bg-success/15 px-2 py-0.5 text-xs font-500 text-success">Available</span>
              <p className="mt-2 text-xs text-ink-muted">Deposit using USDC, a stablecoin backed 1:1 by the U.S. dollar.</p>
              <ul className="mt-3 space-y-1 text-xs text-ink">
                {["Fast settlement", "Transparent blockchain verification", "Available 24/7"].map((t) => (
                  <li key={t} className="flex gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-success" />{t}</li>
                ))}
              </ul>
            </button>
            <ComingSoon
              icon={<Landmark className="size-4.5" />}
              title="Bank Transfer (ACH / Wire)"
              body="We're currently completing our U.S. banking integration. Once available, you'll be able to fund your account directly through ACH and wire transfers."
              onNotify={() => notifyMe("Bank Transfer (ACH / Wire)")}
            />
            {onramp?.configured ? (
              <button
                type="button"
                onClick={() => setMethod("card")}
                className={`relative rounded-xl border-2 p-3.5 text-left ${method === "card" ? "border-success bg-success-soft/40" : "border-hairline bg-surface hover:border-success/50"}`}
              >
                {method === "card" && (
                  <span className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded-full bg-success text-white"><Check className="size-3" /></span>
                )}
                <div className="grid size-9 place-items-center rounded-full bg-gold/20 text-navy"><CreditCard className="size-4.5" /></div>
                <div className="mt-2.5 font-600 text-navy">Debit &amp; Credit Card</div>
                <span className="mt-1 inline-block rounded bg-success/15 px-2 py-0.5 text-xs font-500 text-success">Available</span>
                <p className="mt-2 text-xs text-ink-muted">Buy USDC instantly with a debit or credit card. Powered by Transak.</p>
                <ul className="mt-3 space-y-1 text-xs text-ink">
                  {["No crypto wallet needed", "Instant card checkout", "USDC credited on confirmation"].map((t) => (
                    <li key={t} className="flex gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-success" />{t}</li>
                  ))}
                </ul>
              </button>
            ) : (
              <ComingSoon
                icon={<CreditCard className="size-4.5" />}
                title="Debit & Credit Card"
                body="Card funding will be available after the completion of our payment processing integration."
                onNotify={() => notifyMe("Debit & Credit Card")}
              />
            )}
          </div>

          {method === "card" && (
            <div className="mt-4 rounded-xl border border-hairline bg-surface p-5">
              <h3 className="font-display text-lg font-600 text-navy">Pay with Card</h3>
              <p className="mt-1 text-sm text-ink-muted">
                You'll be redirected to our secure payment partner (Transak) to complete the purchase.
                Your USDC is credited to your balance once the blockchain transfer is confirmed.
              </p>
              <label className="mt-3 block text-xs uppercase tracking-wider text-ink-muted">Amount (USD)</label>
              <div className="mt-1 flex items-center gap-2 rounded-lg border border-hairline bg-surface px-3">
                <span className="font-display text-lg text-ink-muted">$</span>
                <input
                  type="number" min="1" step="0.01" value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="h-12 w-full bg-transparent font-display text-xl font-600 text-navy outline-none"
                />
                <span className="text-xs font-500 text-ink-muted">{onramp?.fiatCurrency ?? "USD"}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {QUICK_AMOUNTS.map((q) => (
                  <button key={q} type="button" onClick={() => setAmount(q.toFixed(2))}
                    className={`rounded-md border px-4 py-1.5 text-sm font-500 ${amt === q ? "border-navy bg-navy text-primary-foreground" : "border-hairline bg-surface text-ink hover:border-navy"}`}>
                    ${q.toLocaleString()}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                Card purchases are processed by Transak. Fees are shown before you confirm. Min{" "}
                {fmt((onramp?.minCents ?? 2000) / 100)} · Max {fmt((onramp?.maxCents ?? 1000000) / 100)}.
              </p>
              <button onClick={payWithCard} disabled={busy}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-navy px-5 py-3.5 text-sm font-600 text-primary-foreground disabled:opacity-60">
                <CreditCard className="size-4" /> {busy ? "Starting…" : "Continue with card"} <ExternalLink className="ml-auto size-4" />
              </button>
            </div>
          )}

          {method === "usdc" && (
            <>
          {/* 2. amount */}
          <h2 className="mt-6 font-display text-lg font-600 text-navy">Deposit Amount</h2>
          <p className="mt-1 text-sm text-ink-muted">Enter the amount you'd like to deposit.</p>
          <label className="mt-3 block text-xs uppercase tracking-wider text-ink-muted">Amount (USD Equivalent)</label>
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-hairline bg-surface px-3">
            <span className="font-display text-lg text-ink-muted">$</span>
            <input
              type="number" min="1" step="0.01" value={amount}
              onChange={(e) => { setAmount(e.target.value); setDeposit(null); }}
              className="h-12 w-full bg-transparent font-display text-xl font-600 text-navy outline-none"
            />
            <span className="text-xs font-500 text-ink-muted">USD</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_AMOUNTS.map((q) => {
              const active = amt === q;
              return (
                <button key={q} type="button" onClick={() => { setAmount(q.toFixed(2)); setDeposit(null); }}
                  className={`rounded-md border px-4 py-1.5 text-sm font-500 ${active ? "border-navy bg-navy text-primary-foreground" : "border-hairline bg-surface text-ink hover:border-navy"}`}>
                  ${q.toLocaleString()}
                </button>
              );
            })}
          </div>

          {/* 3. network */}
          <h2 className="mt-6 font-display text-lg font-600 text-navy">Select Network</h2>
          <p className="mt-1 text-sm text-ink-muted">Choose the supported blockchain network.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {NETWORKS.map((n) => {
              const active = n.key === network;
              return (
                <button key={n.key} type="button" onClick={() => { setNetwork(n.key); setDeposit(null); }}
                  className={`flex items-center gap-2 rounded-lg border-2 p-4 text-left ${active ? "border-navy bg-navy/5" : "border-hairline bg-surface hover:border-navy/40"}`}>
                  <span className="grid size-8 place-items-center rounded-full bg-navy/10 text-navy text-xs font-600">{n.label[0]}</span>
                  <span>
                    <span className="block font-600 text-navy">{n.label}</span>
                    {n.sub && <span className="block text-xs text-success">{n.sub}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex gap-2 rounded-lg bg-surface-alt p-3 text-xs text-ink-muted">
            <Info className="mt-0.5 size-4 shrink-0 text-navy" />
            Only send USDC on the selected network. Sending other assets or using an unsupported
            network may result in loss of funds.
          </div>

          <button onClick={generate} disabled={busy}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-navy px-5 py-3.5 text-sm font-600 text-primary-foreground disabled:opacity-60">
            <Lock className="size-4" /> {busy ? "Generating…" : "Generate Deposit Address"} <ArrowRight className="ml-auto size-4" />
          </button>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-muted">
            <ShieldCheck className="size-3.5 text-success" /> Your security is our priority. All transactions are encrypted and securely processed.
          </p>

          {deposit && (
            <div className="mt-4 rounded-xl border border-hairline bg-surface p-5">
              <div className="text-xs uppercase tracking-wider text-ink-muted">Your USDC deposit address · {NETWORK_DISPLAY[network]}</div>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md bg-surface-alt px-3 py-2 font-mono text-xs text-ink">{deposit.address}</code>
                <button onClick={() => { navigator.clipboard.writeText(deposit.address); toast.success("Address copied"); }}
                  className="flex items-center gap-1 rounded-md border border-hairline px-3 py-2 text-xs font-600 text-navy"><Copy className="size-3.5" />Copy</button>
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                Reference <span className="font-mono">{deposit.id.slice(0, 8).toUpperCase()}</span> — send exactly {fmtUSDC(amt)} USDC.
                Your balance updates once the deposit is confirmed.
              </p>
            </div>
          )}

          {/* 4. next */}
          <h2 className="mt-6 font-display text-lg font-600 text-navy">What Happens Next</h2>
          <div className="mt-3 grid gap-4 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-4 sm:p-5">
            <Step icon={<Wallet className="size-5" />} n="1. Create Deposit" body="Generate a unique deposit address or payment request." />
            <Step icon={<Send className="size-5" />} n="2. Send USDC" body="Send USDC to the address provided on the selected network." />
            <Step icon={<BadgeCheck className="size-5" />} n="3. Confirmations" body="We'll wait for the required blockchain confirmations." />
            <Step icon={<PiggyBank className="size-5" />} n="4. Funds Added" body="Your account balance updates and your funds are ready to invest." />
          </div>
            </>
          )}

          {method === "card" && (
            <>
              <h2 className="mt-6 font-display text-lg font-600 text-navy">What Happens Next</h2>
              <div className="mt-3 grid gap-4 rounded-xl border border-hairline bg-surface p-4 sm:grid-cols-4 sm:p-5">
                <Step icon={<CreditCard className="size-5" />} n="1. Enter Amount" body="Choose how much USDC you want to buy with your card." />
                <Step icon={<ExternalLink className="size-5" />} n="2. Pay Securely" body="Complete the payment in the secure Transak window." />
                <Step icon={<BadgeCheck className="size-5" />} n="3. USDC Delivered" body="Transak sends USDC to our wallet on the selected network." />
                <Step icon={<PiggyBank className="size-5" />} n="4. Funds Added" body="We verify the transfer on-chain and credit your balance." />
              </div>
            </>
          )}
        </div>

        {/* right rail */}
        <aside className="space-y-4">
          {method === "usdc" ? (
            <div className="rounded-xl border border-hairline bg-surface p-4">
              <div className="text-sm font-600 text-navy">Deposit Summary</div>
              <Row label="You Send" value={`${fmtUSDC(amt)} USDC`} strong />
              <Row label="Network" value={NETWORK_DISPLAY[network]} strong />
              <Row label="Est. Network Fee" value={`~ ${fee} USDC`} strong />
              <div className="mt-3 text-xs uppercase tracking-wider text-ink-muted">You Will Receive</div>
              <div className="font-display text-lg font-600 text-success">{fmtUSDC(receive)} USDC</div>
            </div>
          ) : (
            <div className="rounded-xl border border-hairline bg-surface p-4">
              <div className="text-sm font-600 text-navy">Card Purchase Summary</div>
              <Row label="You Pay" value={fmt(amt)} strong />
              <Row label="Delivery Network" value={onramp?.network ?? "Base"} strong />
              <Row label="Provider" value={`Transak · ${onramp?.cryptoSymbol ?? "USDC"}`} strong />
              <div className="mt-3 text-xs uppercase tracking-wider text-ink-muted">Est. You Will Receive</div>
              <div className="font-display text-lg font-600 text-success">≈ {fmtUSDC(amt)} USDC</div>
              <p className="mt-2 text-[11px] text-ink-muted">
                Final amount depends on Transak's fees, shown before you confirm. You're credited the
                USDC actually delivered on-chain.
              </p>
            </div>
          )}
          <div className="rounded-xl border border-hairline bg-surface-alt p-4">
            <div className="flex items-center gap-1.5 text-sm font-600 text-navy"><Info className="size-4" />Why USDC?</div>
            <ul className="mt-2 space-y-1 text-xs text-ink">
              {["Fully reserved and regulated", "Widely accepted", "Fast settlement", "Stable value (1 USDC = 1 USD)"].map((t) => (
                <li key={t} className="flex gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-success" />{t}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-alt p-4">
            <div className="flex items-center gap-1.5 text-sm font-600 text-navy"><ShieldCheck className="size-4" />Security</div>
            <p className="mt-2 text-xs text-ink-muted">Your deposits are:</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-ink-muted">
              <li>Recorded on the blockchain</li>
              <li>Monitored automatically</li>
              <li>Linked to your account</li>
              <li>Protected by encrypted infrastructure</li>
            </ul>
          </div>
        </aside>
      </div>

      <h2 className="mt-8 font-display text-xl font-600 text-navy">Withdraw Funds</h2>
      <form onSubmit={withdraw} className="mt-3 grid gap-3 rounded-xl border border-hairline bg-surface p-5 sm:grid-cols-3">
        <label className="text-sm">Amount (USD)
          <input required type="number" min="1" step="0.01" value={wAmount} onChange={(e)=>setWAmount(e.target.value)} className="input mt-1" />
        </label>
        <label className="text-sm sm:col-span-2">Payout USDC wallet address
          <input value={wRef} onChange={(e)=>setWRef(e.target.value)} className="input mt-1" placeholder="0x…" />
        </label>
        <div>
          <button disabled={busy} className="rounded-md border border-hairline bg-surface px-5 py-2 text-sm font-600 text-navy disabled:opacity-60">
            {busy ? "Submitting…" : "Request withdrawal"}
          </button>
        </div>
      </form>

      <h2 className="mt-8 font-display text-xl font-600 text-navy">Recent Requests</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-hairline bg-surface">
        {allRows.length === 0 ? (
          <p className="p-8 text-center text-sm text-ink-muted">No requests yet.</p>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="space-y-3 sm:hidden">
                  {allRows.map((r) => (
                <div key={r.id} className="border-b border-hairline/60 p-4 last:border-0">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-600 capitalize text-navy">{r.kind}</div>
                      <div className="text-xs text-ink-muted">{r.method}</div>
                      <div className="text-xs text-ink-muted">
                        {new Date(r.created_at).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-600 text-navy">{fmt(Number(r.amount))}</div>
                      <StatusPill s={r.status} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {/* Desktop table */}
            <div className="hidden sm:block">
              <table className="w-full text-sm">
                <thead className="border-b border-hairline bg-surface-alt text-left text-xs uppercase tracking-wider text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">Date</th>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Amount</th>
                    <th className="px-4 py-2">Method</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
              {allRows.map((r) => (
                    <tr key={r.id} className="border-b border-hairline/50 last:border-0">
                      <td className="px-4 py-2 text-xs">
                        {new Date(r.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-2 capitalize">{r.kind}</td>
                      <td className="px-4 py-2 font-600">{fmt(Number(r.amount))}</td>
                      <td className="px-4 py-2 text-xs">{r.method}</td>
                      <td className="px-4 py-2">
                        <StatusPill s={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <style>{`.input{height:36px;border-radius:6px;border:1px solid var(--hairline);background:var(--surface);padding:0 10px;font-size:14px;width:100%;display:block}`}</style>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="mt-3">
      <div className="text-xs uppercase tracking-wider text-ink-muted">{label}</div>
      <div className={`text-sm ${strong ? "font-600 text-navy" : "text-ink"}`}>{value}</div>
    </div>
  );
}

function Step({ icon, n, body }: { icon: React.ReactNode; n: string; body: string }) {
  return (
    <div>
      <div className="grid size-10 place-items-center rounded-full bg-navy/10 text-navy">{icon}</div>
      <div className="mt-2 text-sm font-600 text-navy">{n}</div>
      <p className="mt-1 text-xs text-ink-muted">{body}</p>
    </div>
  );
}

function ComingSoon({ icon, title, body, onNotify }: { icon: React.ReactNode; title: string; body: string; onNotify: () => void }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-3.5">
      <div className="grid size-9 place-items-center rounded-full bg-gold/20 text-navy">{icon}</div>
      <div className="mt-2.5 font-600 text-navy">{title}</div>
      <span className="mt-1 inline-block rounded bg-gold/25 px-2 py-0.5 text-xs font-500 text-navy">Coming Soon</span>
      <p className="mt-2 text-xs italic text-ink-muted">{body}</p>
      <button type="button" onClick={onNotify}
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-hairline px-3 py-2 text-xs font-600 text-navy hover:border-navy">
        Notify Me <Bell className="size-3.5" />
      </button>
    </div>
  );
}
function StatusPill({ s }: { s: string }) {
  const map: Record<string, string> = {
    pending: "bg-amber-100 text-amber-800",
    approved: "bg-blue-100 text-blue-800",
    completed: "bg-emerald-100 text-emerald-800",
    rejected: "bg-red-100 text-red-800",
    created: "bg-slate-100 text-slate-700",
    pending_payment: "bg-amber-100 text-amber-800",
    processing: "bg-amber-100 text-amber-800",
    confirming: "bg-amber-100 text-amber-800",
    credited: "bg-emerald-100 text-emerald-800",
    confirmed: "bg-emerald-100 text-emerald-800",
    refunded: "bg-blue-100 text-blue-800",
    failed: "bg-red-100 text-red-800",
    cancelled: "bg-red-100 text-red-800",
    expired: "bg-red-100 text-red-800",
    verification_failed: "bg-red-100 text-red-800",
  };
  return <span className={`rounded px-2 py-0.5 text-xs font-500 ${map[s] ?? "bg-slate-100 text-slate-700"}`}>{s}</span>;
}