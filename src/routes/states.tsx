import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { statesListQuery } from "@/lib/queries/discovery";
import { loaderPrefetch } from "@/lib/queries/prefetch";
import { PageSkeleton } from "@/components/site/page-skeleton";

export const Route = createFileRoute("/states")({
  pendingMs: 0,
  pendingComponent: () => <PageSkeleton />,
  head: () => ({
    meta: [
      { title: "Browse by State — Auction Ledger" },
      {
        name: "description",
        content: "Explore tax lien investment opportunities by state and county.",
      },
      { property: "og:title", content: "Tax Lien Auctions by State" },
      { property: "og:description", content: "Counties and upcoming auctions across the US." },
    ],
    links: [{ rel: "canonical", href: "/states" }],
  }),
  loader: ({ context }) =>
    loaderPrefetch(() => context.queryClient.ensureQueryData(statesListQuery))(),
  component: StatesPage,
  errorComponent: ({ error, reset }) => (
    <StateLoadError title="Couldn't load states" error={error} reset={reset} />
  ),
  notFoundComponent: () => <div className="container-tight py-20">Not found.</div>,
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

function StatesPage() {
  const { data } = useQuery(statesListQuery);
  if (!data) return <PageSkeleton />;
  return (
    <div className="container-tight py-6 sm:py-8 lg:py-12">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-navy text-gold">
          <MapPin className="size-5" />
        </div>
        <div>
          <h1 className="font-display text-3xl font-600 text-navy sm:text-4xl">Browse by State</h1>
          <p className="text-sm text-ink-muted">
            Choose a state to browse its counties and published auction properties.
          </p>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 sm:mt-7 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 xl:grid-cols-5">
        {data.map((s) => (
          <Link
            key={s.state}
            to="/states/$state"
            params={{ state: s.state.toLowerCase() }}
            className="group flex aspect-square min-w-0 flex-col justify-between rounded-xl border border-hairline bg-surface p-3 transition-colors hover:border-navy hover:bg-navy/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy sm:p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-navy/5 text-xs font-700 uppercase tracking-wide text-navy sm:size-10 sm:text-sm">
                {s.state}
              </span>
              <MapPin className="size-4 shrink-0 text-gold" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="break-words font-display text-sm font-600 leading-snug text-navy sm:text-base">
                {s.name}
              </div>
              <div className="mt-1 text-xs text-ink-muted">
                {s.county_count} {s.county_count === 1 ? "county" : "counties"}
              </div>
            </div>
          </Link>
        ))}
        {data.length === 0 && <p className="text-ink-muted">No states are currently available.</p>}
      </div>
    </div>
  );
}
