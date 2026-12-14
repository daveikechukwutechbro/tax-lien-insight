import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { stateDetailQuery } from "@/lib/queries/discovery";
import { loaderPrefetch } from "@/lib/queries/prefetch";
import { PageSkeleton } from "@/components/site/page-skeleton";

export const Route = createFileRoute("/states/$state")({
  pendingMs: 0,
  pendingComponent: () => <PageSkeleton />,
  head: ({ params }) => ({
    meta: [
      { title: `${params.state} Tax Lien Counties — Auction Ledger` },
      { name: "description", content: `Counties and tax lien auctions in ${params.state}.` },
    ],
  }),
  loader: ({ context, params }) =>
    loaderPrefetch(() => context.queryClient.ensureQueryData(stateDetailQuery(params.state)))(),
  component: StateDetailPage,
  errorComponent: ({ error, reset }) => (
    <StateLoadError title="Couldn't load state" error={error} reset={reset} />
  ),
  notFoundComponent: () => <div className="container-tight py-20">State not found.</div>,
});

function StateLoadError({
  title,
  error,
  reset,
}: {
  title: string;
  error: unknown;
  reset: () => void;
}) {
  const router = useRouter();
  return (
    <div className="container-tight py-20 text-center">
      <h1 className="font-display text-2xl text-navy">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">
        {error instanceof Error ? error.message : "Please try again in a moment."}
      </p>
      <button
        className="mt-4 rounded bg-navy px-4 py-2 text-sm text-primary-foreground"
        onClick={() => {
          router.invalidate();
          reset();
        }}
      >
        Retry
      </button>
    </div>
  );
}

function StateDetailPage() {
  const { state } = Route.useParams();
  const { data } = useQuery(stateDetailQuery(state));
  if (data === undefined) return <PageSkeleton />;
  if (!data) return <div className="container-tight py-20">State not found.</div>;
  return (
    <div className="container-tight py-6 sm:py-8 lg:py-12">
      <Link to="/states" className="text-sm text-ink-muted hover:text-navy">
        ← All states
      </Link>
      <h1 className="mt-3 font-display text-3xl font-600 text-navy sm:mt-4 sm:text-4xl">
        {data.state}
      </h1>
      <p className="text-sm text-ink-muted">
        Browse the counties with active tax lien listings in {data.state}.
      </p>
      <div className="mt-5 grid gap-3 sm:mt-7 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {data.counties.map((c) => (
          <Link
            key={c.id}
            to="/states/$state/$county"
            params={{ state: data.stateCode.toLowerCase(), county: c.id }}
            className="group flex min-h-32 items-center justify-between gap-4 rounded-xl border border-hairline bg-surface p-4 transition-colors hover:border-navy hover:bg-navy/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy sm:p-5"
          >
            <div className="min-w-0">
              <div className="font-display text-lg font-600 text-navy">{c.name}</div>
              <div className="mt-1 text-sm text-ink-muted">{data.stateCode}</div>
            </div>
            <span className="shrink-0 rounded-md bg-gold/20 px-3 py-2 text-xs font-600 text-navy transition-colors group-hover:bg-gold">
              Browse properties
            </span>
          </Link>
        ))}
        {data.counties.length === 0 && (
          <p className="text-sm text-ink-muted">
            No active counties are configured for this state yet.
          </p>
        )}
      </div>
    </div>
  );
}
