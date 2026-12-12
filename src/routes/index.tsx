import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
  scheduledAuctionPageQuery,
  scheduledAuctionQuery,
  type ScheduledPropertyRow,
} from "@/lib/queries/auctions";
import { propertyDetailQuery } from "@/lib/queries/property-detail";
import { loaderPrefetch } from "@/lib/queries/prefetch";
import { useHydrated } from "@/hooks/use-hydrated";
import { useSession } from "@/hooks/use-session";
import { useSiteContent } from "@/lib/site-content";
import { PageSeo } from "@/components/site/page-seo";
import { PageSkeleton } from "@/components/site/page-skeleton";
import { BACKEND_URL } from "@/lib/backend-proxy";
import {
  CalendarDays,
  Clock,
  Tag,
  MapPin,
  DollarSign,
  Gavel,
  Users2,
  Check,
  Search,
  Eye,
  ShieldCheck,
  Info,
  ArrowRight,
} from "lucide-react";

const DEFAULT_HOME_SEO = {
  seoTitle: "Upcoming Tax Lien Auction — Auction Ledger",
  seoDescription:
    "Browse upcoming multi-state tax lien auctions. Register to bid on secured tax lien certificates.",
};

type HomeHeadData = { seoTitle: string; seoDescription: string };

async function fetchHomeSeo(queryClient: QueryClient): Promise<HomeHeadData> {
  try {
    const isServer = typeof window === "undefined";
    const url = isServer ? `${BACKEND_URL}/api/v1/site-content/home` : "/api/v1/site-content/home";
    const res = await fetch(url, {
      signal: AbortSignal.timeout(isServer ? 1500 : 6000),
      headers: { accept: "application/json" },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { slug?: string; body?: Record<string, unknown>; updatedAt?: string | null };
      };
      const data = json.data;
      if (data && typeof data.body === "object" && data.body !== null) {
        // Seed the content query so useSiteContent("home") doesn't refetch.
        queryClient.setQueryData(["site-content", "home"], {
          slug: "home",
          body: data.body,
          updatedAt: data.updatedAt ?? null,
        });
        const b = data.body as { seoTitle?: unknown; seoDescription?: unknown };
        return {
          seoTitle:
            typeof b.seoTitle === "string" && b.seoTitle.trim()
              ? b.seoTitle
              : DEFAULT_HOME_SEO.seoTitle,
          seoDescription:
            typeof b.seoDescription === "string" && b.seoDescription.trim()
              ? b.seoDescription
              : DEFAULT_HOME_SEO.seoDescription,
        };
      }
    }
  } catch {
    // timeout/offline — fall through to defaults
  }
  return DEFAULT_HOME_SEO;
}

export const Route = createFileRoute("/")({
  pendingMs: 300,
  pendingComponent: () => <PageSkeleton rows={6} />,
  loader: async ({ context }) => {
    // SSR fetch of the admin-edited home SEO so Google reads the copy the
    // admin typed in Content → Pages → Home, not a hardcoded string.
    const seo = await fetchHomeSeo(context.queryClient);
    await loaderPrefetch(() => context.queryClient.ensureQueryData(scheduledAuctionQuery))();
    return { seo };
  },
  head: ({ loaderData }) => {
    const { seoTitle, seoDescription } = loaderData?.seo ?? DEFAULT_HOME_SEO;
    return {
      meta: [
        { title: seoTitle },
        { name: "description", content: seoDescription },
        { property: "og:title", content: seoTitle },
        { property: "og:description", content: seoDescription },
        { property: "og:url", content: "/" },
      ],
      links: [{ rel: "canonical", href: "/" }],
    };
  },
  component: HomePage,
  errorComponent: () => (
    <div className="container-tight py-20 text-center">
      <h1 className="font-display text-2xl font-600 text-navy">We couldn't load auctions</h1>
      <p className="mt-2 text-sm text-ink-muted">
        We're temporarily unable to load the upcoming auctions. Please try again shortly.
      </p>
    </div>
  ),
  notFoundComponent: () => (
    <div className="container-tight py-20 text-center">
      <h1 className="font-display text-2xl font-600 text-navy">No auctions scheduled</h1>
    </div>
  ),
});

function HomePage() {
  const content = useSiteContent("home");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(filters.search), 250);
    return () => clearTimeout(timeout);
  }, [filters.search]);

  const featuredLotId =
    typeof content.featuredLotId === "string" ? content.featuredLotId : undefined;
  const { data, isPending, isError, refetch } = useQuery(
    scheduledAuctionPageQuery({ ...filters, search }, page, featuredLotId),
  );

  if (isPending && !data) return <PageSkeleton rows={6} />;

  if (isError) {
    return (
      <div className="container-tight py-20 text-center">
        <h1 className="font-display text-2xl font-600 text-navy">
          We couldn't load upcoming auctions
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          We're temporarily unable to load the upcoming auctions. Please try again shortly.
        </p>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-5 inline-flex items-center rounded-md bg-navy px-5 py-2.5 text-sm font-600 text-primary-foreground shadow-sm transition-colors hover:bg-navy-deep"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!data) return <PageSkeleton rows={6} />;
  const auctionDate = data.nextStartsAt ? new Date(data.nextStartsAt) : null;
  const filtersActive =
    filters.search.trim() !== "" ||
    filters.county !== "" ||
    filters.type !== "" ||
    filters.amount !== "";

  return (
    <div className="bg-background pb-16">
      <PageSeo title={content.seoTitle} description={content.seoDescription} />
      <div className="container-tight pt-10">
        <HeroRow
          auctionDate={auctionDate}
          showAuctionDate={content.showAuctionDate}
          showCountdown={content.showCountdown}
        />
        {content.showStats && (
          <StatsRow
            totalProperties={data.totalProperties}
            totalCounties={data.totalCounties}
            totalTaxesOwed={data.totalTaxesOwed}
            auctionDate={auctionDate}
            statOverrides={{
              properties: content.homeStatProperties,
              counties: content.homeStatCounties,
              taxesOwed: content.homeStatTaxesOwed,
              auctionDate: content.homeStatAuctionDate,
              registeredBidders: content.homeStatRegisteredBidders,
            }}
          />
        )}
        {data.featuredProperty && <FeaturedPropertyCard property={data.featuredProperty} />}
        {content.showFilterBar && (
          <FilterBar
            counties={data.counties}
            filters={filters}
            onChange={(next) => {
              setFilters(next);
              setPage(1);
            }}
          />
        )}
        <PropertyTable
          properties={data.properties}
          filtersActive={filtersActive}
          total={data.matchingProperties}
          page={data.page}
          pageSize={data.pageSize}
          totalPages={data.totalPages}
          onPageChange={setPage}
        />
        {content.showRegisterBanner && <RegisterBanner />}
      </div>
    </div>
  );
}

function FeaturedPropertyCard({ property }: { property: ScheduledPropertyRow }) {
  const { data } = useQuery(
    propertyDetailQuery(property.property_id, {
      lotId: property.lien_id,
      auctionId: property.auction_id,
    }),
  );
  const image = data?.image_url ?? property.image_url;
  const gallery = [...new Set([image, ...(data?.gallery_urls ?? [])].filter(Boolean))] as string[];
  const location = [property.city, property.state].filter(Boolean).join(", ");

  return (
    <section className="my-6 overflow-hidden rounded-xl border border-hairline bg-surface shadow-sm">
      <div className="grid md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="relative min-h-52 bg-surface-alt md:min-h-72">
          {gallery.length ? (
            <img
              src={gallery[0]}
              alt={`Featured property at ${property.address}`}
              className="absolute inset-0 size-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-ink-muted">
              Property media unavailable
            </div>
          )}
          {data?.video_url && (
            <video
              src={data.video_url}
              controls
              preload="metadata"
              className="absolute inset-0 size-full bg-black object-contain"
              aria-label={`Video tour of ${property.address}`}
            />
          )}
        </div>
        <div className="flex flex-col justify-center p-4 sm:p-6 lg:p-8">
          <div className="text-xs font-600 uppercase tracking-wider text-ink-muted">
            Featured auction property
          </div>
          <h2 className="mt-2 font-display text-xl font-600 leading-tight text-navy sm:text-2xl">
            {property.address}
          </h2>
          {location && <p className="mt-1 text-sm text-ink-muted">{location}</p>}
          {property.description && (
            <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-ink-muted">
              {property.description}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <span className="font-600 text-navy">
              ${(property.taxes_owed / 100).toLocaleString("en-US")} taxes owed
            </span>
            <span className="text-ink-muted">{property.auction_title}</span>
          </div>
          <Link
            to="/properties/$id"
            params={{ id: property.property_id }}
            search={{ lot: property.lien_id, auction: property.auction_id, returnTo: "/" }}
            className="mt-5 inline-flex min-h-11 w-fit items-center gap-2 rounded-md bg-navy px-4 py-2.5 text-sm font-600 text-primary-foreground transition-colors hover:bg-navy-deep"
          >
            View property details <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
      {gallery.length > 1 && (
        <div className="flex gap-2 overflow-x-auto border-t border-hairline p-3">
          {gallery.slice(1).map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              className="size-16 shrink-0 rounded-md object-cover sm:size-20"
            />
          ))}
        </div>
      )}
    </section>
  );
}

type Filters = { search: string; county: string; type: string; amount: string };
const EMPTY_FILTERS: Filters = { search: "", county: "", type: "", amount: "" };

const AMOUNT_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All Amounts" },
  { value: "lt5", label: "Under $5,000" },
  { value: "5to15", label: "$5,000 – $15,000" },
  { value: "gt15", label: "Over $15,000" },
];

function HeroRow({
  auctionDate,
  showAuctionDate,
  showCountdown,
}: {
  auctionDate: Date | null;
  showAuctionDate: boolean;
  showCountdown: boolean;
}) {
  const { heroTitle, heroSubtitle } = useSiteContent("home");
  return (
    <section className="grid gap-4 lg:grid-cols-[1fr_auto_auto] lg:items-end lg:gap-6">
      <div>
        <h1 className="font-display text-3xl font-600 tracking-tight text-navy sm:text-4xl lg:text-5xl">
          {heroTitle}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-ink-muted sm:mt-3 sm:text-[15px]">
          {heroSubtitle}
        </p>
      </div>
      {auctionDate && showAuctionDate && (
        <HeroCard
          icon={<CalendarDays className="size-6 text-navy" strokeWidth={1.75} />}
          label="Auction Date"
          primary={auctionDate.toLocaleDateString("en-US", {
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
          secondary={auctionDate.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
            timeZone: "America/New_York",
          })}
        />
      )}
      {auctionDate && showCountdown && <CountdownCard target={auctionDate} />}
    </section>
  );
}

function HeroCard({
  icon,
  label,
  primary,
  secondary,
}: {
  icon: React.ReactNode;
  label: string;
  primary: string;
  secondary: string;
}) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-hairline bg-surface px-5 py-4 shadow-sm">
      <div className="grid size-11 place-items-center rounded-lg bg-navy/5">{icon}</div>
      <div>
        <div className="text-xs font-500 uppercase tracking-wider text-ink-muted">{label}</div>
        <div className="font-display text-lg font-600 text-navy leading-tight">{primary}</div>
        <div className="text-xs text-ink-muted">{secondary}</div>
      </div>
    </div>
  );
}

function CountdownCard({ target }: { target: Date }) {
  const hydrated = useHydrated();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const diff = hydrated ? Math.max(0, target.getTime() - now) : 0;
  const days = Math.floor(diff / 86_400_000);
  const hrs = Math.floor((diff % 86_400_000) / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  const secs = Math.floor((diff % 60_000) / 1000);

  return (
    <div className="flex items-center gap-4 rounded-xl border border-hairline bg-surface px-5 py-4 shadow-sm">
      <div className="grid size-11 place-items-center rounded-lg bg-navy/5">
        <Clock className="size-6 text-navy" strokeWidth={1.75} />
      </div>
      <div>
        <div className="text-xs font-500 uppercase tracking-wider text-ink-muted">
          Auction Starts In
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5 font-display text-2xl font-600 tabular-nums text-destructive">
          <TimePart n={days} />
          <Sep />
          <TimePart n={hrs} />
          <Sep />
          <TimePart n={mins} />
          <Sep />
          <TimePart n={secs} />
        </div>
        <div className="mt-1 grid grid-cols-4 gap-1.5 text-[10px] font-600 uppercase tracking-wider text-ink-muted">
          <span>Days</span>
          <span>Hrs</span>
          <span>Mins</span>
          <span>Secs</span>
        </div>
      </div>
    </div>
  );
}

function TimePart({ n }: { n: number }) {
  return <span className="min-w-[2ch] text-center">{String(n).padStart(2, "0")}</span>;
}
function Sep() {
  return <span className="text-destructive/60">:</span>;
}

function StatsRow({
  totalProperties,
  totalCounties,
  totalTaxesOwed,
  auctionDate,
  statOverrides,
}: {
  totalProperties: number;
  totalCounties: number;
  totalTaxesOwed: number;
  auctionDate: Date | null;
  statOverrides: {
    properties: string;
    counties: string;
    taxesOwed: string;
    auctionDate: string;
    registeredBidders: string;
  };
}) {
  const money = (totalTaxesOwed / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
  const dateDisplay =
    statOverrides.auctionDate ||
    (auctionDate
      ? auctionDate.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "TBD");
  return (
    <section className="mt-5 grid gap-4 rounded-xl border border-hairline bg-surface p-3 sm:mt-6 sm:p-5 lg:grid-cols-[1fr_auto] lg:p-6">
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 sm:gap-6 lg:grid-cols-5">
        <Stat
          icon={<Tag className="size-6" strokeWidth={1.5} />}
          value={statOverrides.properties || String(totalProperties)}
          label={
            <>
              Properties
              <br />
              Scheduled
            </>
          }
        />
        <Stat
          icon={<MapPin className="size-6" strokeWidth={1.5} />}
          value={statOverrides.counties || String(totalCounties)}
          label={
            <>
              Counties
              <br />
              Included
            </>
          }
        />
        <Stat
          icon={<DollarSign className="size-6" strokeWidth={1.5} />}
          value={statOverrides.taxesOwed || money}
          label="Total Taxes Owed"
        />
        <Stat
          icon={<Gavel className="size-6" strokeWidth={1.5} />}
          value={dateDisplay}
          label="Auction Date"
        />
        <Stat
          icon={<Users2 className="size-6" strokeWidth={1.5} />}
          value={statOverrides.registeredBidders || "—"}
          label={
            <>
              Registered
              <br />
              Bidders
            </>
          }
        />
      </div>
      <WhyInvestCard />
    </section>
  );
}

function Stat({
  icon,
  value,
  label,
}: {
  icon: React.ReactNode;
  value: string;
  label: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 text-navy/60">{icon}</div>
      <div>
        <div className="font-display text-xl font-600 text-navy leading-tight">{value}</div>
        <div className="mt-0.5 text-xs leading-tight text-ink-muted">{label}</div>
      </div>
    </div>
  );
}

function WhyInvestCard() {
  const { whyInvest } = useSiteContent("home");
  const items = whyInvest.map((i) => i.text);
  return (
    <div className="rounded-lg bg-navy-deep p-5 text-primary-foreground lg:w-[300px]">
      <div className="text-sm font-600 text-gold">Why Invest in Tax Liens?</div>
      <ul className="mt-3 space-y-1.5">
        {items.map((t) => (
          <li key={t} className="flex items-start gap-2 text-xs text-primary-foreground/85">
            <Check className="mt-0.5 size-3.5 shrink-0 text-gold" strokeWidth={2.5} />
            <span>{t}</span>
          </li>
        ))}
      </ul>
      <Link
        to="/resources"
        className="mt-3 inline-flex items-center gap-1 text-xs font-500 text-gold hover:underline"
      >
        Learn More <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

function FilterBar({
  counties,
  filters,
  onChange,
}: {
  counties: string[];
  filters: Filters;
  onChange: (f: Filters) => void;
}) {
  const active =
    filters.search.trim() !== "" ||
    filters.county !== "" ||
    filters.type !== "" ||
    filters.amount !== "";
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => onChange({ ...filters, [k]: v });

  return (
    <section className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface p-2.5 sm:mt-6 sm:gap-3 sm:p-3">
      <div className="relative min-w-0 flex-[1_1_100%] sm:min-w-[280px] sm:flex-1 lg:flex-[1_1_240px]">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          value={filters.search}
          onChange={(e) => set("search", e.target.value)}
          placeholder="Search by Address, City, County or Parcel ID..."
          className="h-10 w-full rounded-md border border-hairline bg-surface pl-9 pr-3 text-sm placeholder:text-ink-muted focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15"
        />
      </div>
      <FilterSelect label="County" value={filters.county} onChange={(v) => set("county", v)}>
        <option value="">All Counties</option>
        {counties.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label="Property type" value={filters.type} onChange={(v) => set("type", v)}>
        <option value="">All Property Types</option>
        <option value="residential">Residential</option>
        <option value="land">Land</option>
        <option value="commercial">Commercial</option>
      </FilterSelect>
      <FilterSelect label="Amount" value={filters.amount} onChange={(v) => set("amount", v)}>
        {AMOUNT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </FilterSelect>
      <button
        type="button"
        onClick={() => onChange(EMPTY_FILTERS)}
        disabled={!active}
        className="ml-auto inline-flex h-10 shrink-0 items-center rounded-md bg-navy px-3 text-sm font-600 text-primary-foreground shadow-sm transition-colors hover:bg-navy-deep disabled:opacity-40 sm:px-5"
      >
        Reset
      </button>
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 min-w-0 flex-1 basis-[calc(50%-0.25rem)] rounded-md border border-hairline bg-surface px-2 text-sm text-ink focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15 sm:min-w-[170px] sm:flex-none"
    >
      {children}
    </select>
  );
}

function PropertyTable({
  properties,
  filtersActive,
  total,
  page,
  pageSize,
  totalPages,
  onPageChange,
}: {
  properties: ScheduledPropertyRow[];
  filtersActive: boolean;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  const fmt = (n: number) =>
    (n / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const firstResult = (page - 1) * pageSize + 1;
  const lastResult = Math.min(page * pageSize, total);

  if (properties.length === 0) {
    return (
      <section className="mt-8 rounded-xl border border-hairline bg-surface p-10 text-center">
        <p className="text-sm text-ink-muted">
          {filtersActive
            ? "No properties match your filters. Try clearing them."
            : "No properties for auction yet. Check back soon."}
        </p>
      </section>
    );
  }

  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h2 className="font-display text-lg font-600 text-navy">
          Liens for Auction ({total.toLocaleString("en-US")})
        </h2>
        <p className="text-xs text-ink-muted">
          Showing {firstResult.toLocaleString("en-US")}–{lastResult.toLocaleString("en-US")} of{" "}
          {total.toLocaleString("en-US")}
        </p>
      </div>
      {/* Mobile cards */}
      <div className="space-y-3 sm:hidden">
        {properties.map((p) => (
          <PropertyCard key={p.lien_id} p={p} fmt={fmt} />
        ))}
      </div>
      {/* Desktop table */}
      <div className="hidden sm:block">
        <div className="overflow-hidden rounded-xl border border-hairline bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="border-b border-hairline bg-surface-alt text-left text-xs font-600 uppercase tracking-wider text-ink-muted">
                  <th className="px-5 py-3">Property Details</th>
                  <th className="px-3 py-3">County</th>
                  <th className="px-3 py-3">Parcel ID</th>
                  <th className="px-3 py-3 text-right">Taxes Owed</th>
                  <th className="px-3 py-3 text-right">
                    <span className="inline-flex items-center gap-1">
                      Interest Rate <Info className="size-3.5 text-ink-muted/70" />
                    </span>
                  </th>
                  <th className="px-3 py-3 text-right">Min. Bid</th>
                  <th className="px-3 py-3">Property Type</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {properties.map((p) => (
                  <tr
                    key={p.lien_id}
                    className="border-b border-hairline/60 last:border-b-0 hover:bg-surface-alt/60"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        {p.image_url ? (
                          <img
                            src={p.image_url}
                            alt={`${p.address} exterior`}
                            loading="lazy"
                            className="size-12 rounded-md object-cover"
                          />
                        ) : (
                          <div className="size-12 rounded-md bg-surface-alt" />
                        )}
                        <div>
                          <div className="font-600 text-navy">{p.address}</div>
                          <div className="text-xs text-ink-muted">
                            {p.city}, {p.state} {p.zip}
                          </div>
                          <div className="text-xs text-ink-muted">
                            {p.description ?? p.property_type}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-4 text-ink">{p.county}</td>
                    <td className="px-3 py-4 font-mono text-xs text-ink-muted">{p.parcel_id}</td>
                    <td className="px-3 py-4 text-right tabular-nums text-ink">
                      {fmt(p.taxes_owed)}
                    </td>
                    <td className="px-3 py-4 text-right tabular-nums text-ink">
                      {(p.current_rate ?? p.starting_rate).toFixed(2)}%
                    </td>
                    <td className="px-3 py-4 text-right tabular-nums font-600 text-navy">
                      {fmt(p.min_bid)}
                    </td>
                    <td className="px-3 py-4 text-ink capitalize">{p.property_type}</td>
                    <td className="px-3 py-4">
                      <StatusPill status={p.auction_status} />
                    </td>
                    <td className="px-3 py-4 text-right">
                      <Link
                        to="/properties/$id"
                        params={{ id: p.property_id }}
                        search={{ lot: p.lien_id, auction: p.auction_id, returnTo: "/" }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-hairline px-3 py-1.5 text-xs font-500 text-ink transition-colors hover:border-navy hover:text-navy"
                      >
                        <Eye className="size-3.5" /> View Details
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {totalPages > 1 && (
        <nav
          aria-label="Property result pages"
          className="mt-4 flex items-center justify-between gap-3"
        >
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            className="inline-flex h-10 items-center rounded-md border border-hairline bg-surface px-4 text-sm font-500 text-ink hover:border-navy disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-sm text-ink-muted">
            Page {page.toLocaleString("en-US")} of {totalPages.toLocaleString("en-US")}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            className="inline-flex h-10 items-center rounded-md border border-hairline bg-surface px-4 text-sm font-500 text-ink hover:border-navy disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}

function PropertyCard({ p, fmt }: { p: ScheduledPropertyRow; fmt: (n: number) => string }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-3 sm:p-4">
      <div className="flex items-center gap-3">
        {p.image_url ? (
          <img
            src={p.image_url}
            alt={`${p.address} exterior`}
            loading="lazy"
            className="size-12 rounded-md object-cover"
          />
        ) : (
          <div className="size-12 rounded-md bg-surface-alt" />
        )}
        <div className="min-w-0 flex-1">
          <div className="font-600 text-navy">{p.address}</div>
          <div className="text-xs text-ink-muted">
            {p.city}, {p.state} {p.zip}
          </div>
          <div className="text-xs text-ink-muted">{p.description ?? p.property_type}</div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div>
          <div className="text-xs text-ink-muted">Taxes Owed</div>
          <div className="font-600 text-navy tabular-nums">{fmt(p.taxes_owed)}</div>
        </div>
        <div className="text-right">
          <div className="text-xs text-ink-muted">Interest Rate</div>
          <div className="font-600 text-navy tabular-nums">
            {(p.current_rate ?? p.starting_rate).toFixed(2)}%
          </div>
        </div>
        <div>
          <div className="text-xs text-ink-muted">Min. Bid</div>
          <div className="font-600 text-navy tabular-nums">{fmt(p.min_bid)}</div>
        </div>
        <div>
          <div className="text-xs text-ink-muted">Status</div>
          <StatusPill status={p.auction_status} />
        </div>
      </div>
      <div className="mt-3">
        <Link
          to="/properties/$id"
          params={{ id: p.property_id }}
          search={{ lot: p.lien_id, auction: p.auction_id, returnTo: "/" }}
          className="inline-flex items-center gap-1.5 rounded-md border border-hairline px-3 py-1.5 text-xs font-500 text-ink transition-colors hover:border-navy hover:text-navy"
        >
          <Eye className="size-3.5" /> View Details
        </Link>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: ScheduledPropertyRow["auction_status"] }) {
  const map = {
    draft: { bg: "bg-muted", fg: "text-ink-muted", label: "Draft" },
    scheduled: { bg: "bg-navy/5", fg: "text-navy", label: "Upcoming" },
    live: { bg: "bg-success-soft", fg: "text-success", label: "Live" },
    closed: { bg: "bg-muted", fg: "text-ink-muted", label: "Closed" },
    canceled: { bg: "bg-destructive/10", fg: "text-destructive", label: "Canceled" },
  }[status];
  return (
    <span
      className={`inline-flex items-center rounded-full ${map.bg} px-2.5 py-1 text-xs font-500 ${map.fg}`}
    >
      {map.label}
    </span>
  );
}

function RegisterBanner() {
  const { user, loading } = useSession();
  const { ctaTitle, ctaSubtitle } = useSiteContent("home");
  const signedIn = !loading && !!user;
  return (
    <section className="mt-6 flex flex-col items-start justify-between gap-3 rounded-xl border border-gold-soft bg-gold-soft/40 p-4 sm:mt-8 sm:flex-row sm:items-center sm:p-5 lg:p-6">
      <div className="flex items-start gap-4">
        <div className="grid size-11 place-items-center rounded-lg bg-gold text-navy">
          {signedIn ? (
            <Check className="size-6" strokeWidth={1.75} />
          ) : (
            <ShieldCheck className="size-6" strokeWidth={1.75} />
          )}
        </div>
        <div>
          <div className="font-display text-lg font-600 text-navy">
            {signedIn ? "You're all set to bid." : ctaTitle}
          </div>
          <p className="text-sm text-ink-muted">
            {signedIn
              ? "Add funds to your ledger, review the properties below, and place your bids when the auction goes live."
              : ctaSubtitle}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          to={signedIn ? "/dashboard" : "/auth"}
          className="inline-flex items-center gap-2 rounded-md bg-navy px-5 py-2.5 text-sm font-600 text-primary-foreground hover:bg-navy-deep"
        >
          {signedIn ? "Go to Dashboard" : "Create Account"}
          <ArrowRight className="size-4" />
        </Link>
        <Link
          to="/how-it-works"
          className="inline-flex items-center rounded-md border border-navy/20 bg-surface px-5 py-2.5 text-sm font-600 text-navy hover:border-navy"
        >
          How It Works
        </Link>
      </div>
    </section>
  );
}
