import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useHydrated } from "@/hooks/use-hydrated";
import { useEffect, useState } from "react";
import { auctionDetailQuery } from "@/lib/queries/discovery";
import { loaderPrefetch } from "@/lib/queries/prefetch";
import { PageSkeleton } from "@/components/site/page-skeleton";
import { SmartBackButton } from "@/components/site/smart-back";

export const Route = createFileRoute("/auctions/$id")({
  pendingMs: 0,
  pendingComponent: () => <PageSkeleton rows={4} />,
  head: ({ loaderData }) => {
    const d = loaderData as { title: string; liens: unknown[]; county: { name: string; state: string } } | undefined;
    return {
      meta: [
        { title: d ? `${d.title} — Auction Ledger` : "Auction" },
        { name: "description", content: d ? `${d.liens.length} liens in ${d.county?.name ?? "this auction"}, ${d.county?.state ?? ""}.` : "Auction details" },
      ],
    };
  },
  loader: ({ context, params }) => loaderPrefetch(() => context.queryClient.ensureQueryData(auctionDetailQuery(params.id)))(),
  component: AuctionDetailPage,
  errorComponent: ({ error, reset }) => {
    const router = useRouter();
    return (
      <div className="container-tight py-20 text-center">
        <h1 className="font-display text-2xl text-navy">Couldn't load auction</h1>
        <p className="mt-2 text-sm text-ink-muted">
          {error instanceof Error ? error.message : "Please try again in a moment."}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <button className="rounded bg-navy px-4 py-2 text-sm text-primary-foreground" onClick={() => { router.invalidate(); reset(); }}>Retry</button>
          <SmartBackButton to="/auctions" className="rounded border border-hairline bg-surface px-4 py-2 text-sm text-navy hover:border-navy" />
        </div>
      </div>
    );
  },
  notFoundComponent: () => (
    <div className="container-tight py-20 text-center">
      <h1 className="font-display text-2xl text-navy">Auction not found.</h1>
      <SmartBackButton to="/auctions" className="mt-4 inline-flex text-sm text-navy underline underline-offset-4" label="← Back to auctions" />
    </div>
  ),
});

const fmt$ = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function AuctionDetailPage() {
  const { id } = Route.useParams();
  const { data: a } = useQuery(auctionDetailQuery(id));
  const hydrated = useHydrated();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (a === undefined) return <PageSkeleton rows={4} />;
  if (!a) return <div className="container-tight py-20"><h1 className="font-display text-2xl text-navy">Auction not found.</h1><SmartBackButton to="/auctions" className="mt-4 inline-flex text-sm text-navy underline underline-offset-4" label="← Back to auctions" /></div>;
  const starts = new Date(a.starts_at).getTime();
  const ends = new Date(a.ends_at).getTime();
  const isLive = now >= starts && now < ends;
  const target = isLive ? ends : starts;
  const remaining = Math.max(0, target - now);

  return (
    <div className="container-tight py-6 sm:py-8 lg:py-10">
      <Link to="/auctions" className="text-sm text-ink-muted hover:text-navy">← All auctions</Link>
      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_320px]">
        <div>
          <h1 className="font-display text-3xl font-600 text-navy sm:text-4xl">{a.title}</h1>
          <p className="mt-1 text-ink-muted">{a.county ? `${a.county.name}, ${a.county.state}` : "Nationwide sale"}</p>

          <div className="mt-6">
            <h2 className="font-display text-xl font-600 text-navy">Properties in this auction ({a.liens.length})</h2>
            <div className="mt-4 overflow-hidden rounded-xl border border-hairline bg-surface">
              {a.liens.length === 0 ? (
                <p className="p-8 text-center text-sm text-ink-muted">No liens listed yet.</p>
              ) : (
                <ul className="divide-y divide-hairline">
                  {a.liens.map((l) => (
                    <li key={l.id} className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
                      {l.property.image_url && <img src={l.property.image_url} alt="" className="size-12 shrink-0 rounded-md object-cover sm:size-16" />}
                      <div className="min-w-0 flex-1">
                        <Link to="/properties/$id" params={{ id: l.property.id }} search={{ lot: l.id, auction: a.id }} className="font-600 text-navy hover:underline">{l.property.address}</Link>
                        <div className="mt-0.5 text-xs leading-relaxed text-ink-muted">{l.property.city}, {l.property.state} {l.property.zip} · Parcel {l.property.parcel_id ?? "—"}</div>
                        <div className="mt-1 flex gap-3 text-xs sm:hidden"><span className="text-ink-muted">Taxes <strong className="ml-1 text-navy tabular-nums">{fmt$(l.taxes_owed)}</strong></span><span className="text-ink-muted">Rate <strong className="ml-1 text-navy tabular-nums">{(l.current_rate ?? l.starting_rate).toFixed(2)}%</strong></span></div>
                      </div>
                      <div className="hidden shrink-0 text-right text-sm sm:block"><div className="text-xs text-ink-muted">Taxes</div><div className="font-600 tabular-nums">{fmt$(l.taxes_owed)}</div></div>
                      <div className="hidden shrink-0 text-right text-sm sm:block"><div className="text-xs text-ink-muted">Rate</div><div className="font-600 tabular-nums">{(l.current_rate ?? l.starting_rate).toFixed(2)}%</div></div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl border border-hairline bg-surface p-5">
            <div className="text-xs uppercase tracking-wider text-ink-muted">{isLive ? "Ends in" : "Starts in"}</div>
            <div className="mt-2 font-display text-3xl font-600 text-navy">
              {hydrated ? formatCountdown(remaining) : "—"}
            </div>
            <div className="mt-2 text-xs text-ink-muted">
              {new Date(a.starts_at).toLocaleString()} → {new Date(a.ends_at).toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-5">
            <div className="text-xs uppercase tracking-wider text-ink-muted">Status</div>
            <div className="mt-1 font-600 capitalize text-navy">{a.status}</div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function formatCountdown(ms: number) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${d}d ${h}h ${m}m ${sec}s`;
}