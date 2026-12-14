import { Link, useLocation } from "@tanstack/react-router";
import { Gavel, LayoutDashboard, Menu, Receipt } from "lucide-react";
import { cn } from "@/lib/utils";

const GROUPS: Record<string, { label: string; icon: typeof LayoutDashboard; match: string[] }> = {
  dashboard: { label: "Dashboard", icon: LayoutDashboard, match: ["/dashboard"] },
  investments: {
    label: "Investments",
    icon: Gavel,
    match: [
      "/dashboard/bids",
      "/dashboard/watched",
      "/dashboard/won",
      "/dashboard/lost",
      "/dashboard/scheduled",
    ],
  },
  transactions: {
    label: "Transactions",
    icon: Receipt,
    match: ["/dashboard/payments", "/dashboard/history", "/dashboard/funds"],
  },
};
const MORE_ROUTES = [
  "/dashboard/profile",
  "/dashboard/verify",
  "/dashboard/notifications",
  "/dashboard/activity",
  "/dashboard/searches",
  "/dashboard/documents",
  "/dashboard/messages",
];

export function MobileBottomNav({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const { pathname } = useLocation();

  const activeKey = Object.entries(GROUPS).find(([, group]) =>
    group.match.some((path) =>
      path === "/dashboard"
        ? pathname === path
        : pathname === path || pathname.startsWith(`${path}/`),
    ),
  )?.[0];
  const moreActive = MORE_ROUTES.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 touch-pan-y overscroll-x-none border-t border-hairline bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80 lg:hidden"
      style={{
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
      }}
      aria-label="Primary"
    >
      <div className="grid h-[var(--mobile-dashboard-nav-height)] grid-cols-4">
        {Object.entries(GROUPS).map(([key, { label, icon: Icon }]) => {
          const active = activeKey === key;
          return (
            <Link
              key={key}
              to={key === "dashboard" ? "/dashboard" : (GROUPS[key].match[0] as never)}
              aria-current={active ? "page" : undefined}
              className="flex flex-col items-center justify-center gap-0.5 pt-1.5"
            >
              <span
                className={cn(
                  "grid size-8 place-items-center rounded-full transition-colors",
                  active ? "bg-navy/10 text-navy" : "text-ink-muted",
                )}
              >
                <Icon className="size-5" strokeWidth={active ? 2.25 : 1.75} />
              </span>
              <span
                className={cn(
                  "text-[10px] font-500 leading-none",
                  active ? "text-navy" : "text-ink-muted",
                )}
              >
                {label}
              </span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          aria-expanded={moreOpen}
          aria-current={moreActive ? "page" : undefined}
          aria-label="More menu"
          className="flex flex-col items-center justify-center gap-0.5 pt-1.5"
        >
          <span
            className={cn(
              "grid size-8 place-items-center rounded-full transition-colors",
              moreOpen || moreActive ? "bg-navy/10 text-navy" : "text-ink-muted",
            )}
          >
            <Menu className="size-5" strokeWidth={moreOpen || moreActive ? 2.25 : 1.75} />
          </span>
          <span
            className={cn(
              "text-[10px] font-500 leading-none",
              moreOpen || moreActive ? "text-navy" : "text-ink-muted",
            )}
          >
            More
          </span>
        </button>
      </div>
    </nav>
  );
}
