import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Film, MapPin } from "lucide-react";
import { useState } from "react";
import { PageSkeleton } from "@/components/site/page-skeleton";
import { countyPropertiesQuery } from "@/lib/queries/discovery";

export const Route = createFileRoute("/states/$state/$county")({
  component: CountyPropertiesPage,
});

const formatMoney = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

function CountyPropertiesPage() {
  const { state, county } = Route.useParams();
  const [page, setPage] = useState(1);
  const { data, isPending, isError, error } = useQuery(countyPropertiesQuery(state, county, page));

  if (isPending) return <PageSkeleton rows={5} />;
  if (isError) {
    return (
      <div className="container-tight py-10 text-center sm:py-14">
        <h1 className="font-display text-2xl font-600 text-navy">
          Couldn’t load county properties
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          {error instanceof Error ? error.message : "Please try again."}
        </p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="container-tight py-10 text-center sm:py-14">
        <h1 className="font-display text-2xl font-600 text-navy">County not found</h1>
        <Link to="/states" className="mt-3 inline-flex text-sm text-navy underline">
          Browse all states
        </Link>
      </div>
    );
  }

  const pageCount = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="container-tight py-6 sm:py-8 lg:py-12">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
        <Link to="/states" className="hover:text-navy">
          All states
        </Link>
        <span aria-hidden="true">/</span>
        <Link
          to="/states/$state"
          params={{ state: data.state.code.toLowerCase() }}
          className="hover:text-navy"
        >
          {data.state.name}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-ink">{data.county.name}</span>
      </div>

      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-600 text-navy sm:text-4xl">
            {data.county.name} County
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Published upcoming and live auction properties in {data.state.name}.
          </p>
        </div>
        <div className="text-sm text-ink-muted">
          {data.total} {data.total === 1 ? "property" : "properties"}
        </div>
      </div>

      {data.items.length > 0 ? (
        <>
          <div className="mt-5 grid gap-4 sm:mt-7 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map((property) => {
              const photos = [property.imageUrl, ...(property.gallery ?? [])].filter(
                (url): url is string => Boolean(url),
              );
              const lotId = property.lotId ?? undefined;
              const auctionId = property.auctionId ?? undefined;
              return (
                <article
                  key={property.id}
                  className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-surface"
                >
                  {photos[0] ? (
                    <img
                      src={photos[0]}
                      alt={`${property.address} property`}
                      loading="lazy"
                      className="aspect-[16/10] w-full bg-surface-alt object-cover"
                    />
                  ) : (
                    <div className="grid aspect-[16/10] place-items-center bg-surface-alt text-ink-muted">
                      <MapPin className="size-7" aria-hidden="true" />
                      <span className="sr-only">No property photo available</span>
                    </div>
                  )}
                  {photos.length > 1 && (
                    <div className="grid grid-cols-4 gap-1 border-t border-hairline p-1">
                      {photos.slice(1, 5).map((photo, index) => (
                        <img
                          key={`${property.id}-photo-${index}`}
                          src={photo}
                          alt={`${property.address}, photo ${index + 2}`}
                          loading="lazy"
                          className="aspect-square w-full rounded-sm object-cover"
                        />
                      ))}
                    </div>
                  )}
                  {property.videoUrl && (
                    <div className="border-t border-hairline p-2">
                      <div className="mb-1 flex items-center gap-1.5 text-xs font-500 text-ink-muted">
                        <Film className="size-3.5" aria-hidden="true" />
                        Property video
                      </div>
                      <video
                        src={property.videoUrl}
                        controls
                        preload="metadata"
                        className="aspect-video w-full rounded-md bg-black"
                      />
                    </div>
                  )}
                  <div className="p-3 sm:p-4">
                    <h2 className="break-words font-display text-lg font-600 text-navy">
                      {property.address}
                    </h2>
                    <p className="mt-0.5 break-words text-sm text-ink-muted">
                      {[property.city, property.state, property.postalCode]
                        .filter(Boolean)
                        .join(", ")}
                      {property.parcelId ? ` · Parcel ${property.parcelId}` : ""}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-3 border-t border-hairline pt-3">
                      <div>
                        <div className="text-xs text-ink-muted">Taxes owed</div>
                        <div className="font-600 tabular-nums text-navy">
                          {property.taxesOwed != null ? formatMoney(property.taxesOwed) : "—"}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-ink-muted">Interest rate</div>
                        <div className="font-600 tabular-nums text-navy">
                          {property.currentRate != null
                            ? `${property.currentRate.toFixed(2)}%`
                            : property.startingRate != null
                              ? `${property.startingRate.toFixed(2)}%`
                              : "—"}
                        </div>
                      </div>
                    </div>
                    <Link
                      to="/properties/$id"
                      params={{ id: property.id }}
                      search={{ lot: lotId, auction: auctionId }}
                      className="mt-3 inline-flex min-h-10 items-center rounded-md border border-hairline px-3 text-sm font-500 text-navy hover:border-navy"
                    >
                      View property details
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
          {pageCount > 1 && (
            <nav
              className="mt-5 flex items-center justify-between gap-3"
              aria-label="Property pages"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
                className="min-h-11 rounded-md border border-hairline px-4 text-sm font-500 text-ink disabled:opacity-50"
              >
                Previous
              </button>
              <span className="text-sm text-ink-muted">
                Page {page} of {pageCount}
              </span>
              <button
                type="button"
                disabled={page >= pageCount}
                onClick={() => setPage((current) => current + 1)}
                className="min-h-11 rounded-md border border-hairline px-4 text-sm font-500 text-ink disabled:opacity-50"
              >
                Next
              </button>
            </nav>
          )}
        </>
      ) : (
        <div className="mt-5 rounded-xl border border-hairline bg-surface p-6 text-center sm:mt-7 sm:p-8">
          <h2 className="font-display text-lg font-600 text-navy">No published properties yet</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Properties will appear here when an admin publishes an upcoming or live auction.
          </p>
        </div>
      )}
    </div>
  );
}
