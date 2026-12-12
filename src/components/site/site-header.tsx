import { Link, useLocation } from "@tanstack/react-router";
import { Bell, ChevronDown, Landmark, Menu } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { profileQuery, unreadNotificationsQuery } from "@/lib/queries/dashboard";
import { ProfileMenu } from "@/components/site/profile-menu";
import { ThemeToggle } from "@/components/site/theme-toggle";
import { Sheet, SheetTrigger, SheetContent, SheetOverlay, SheetClose } from "@/components/ui/sheet";
import { useSiteContent } from "@/lib/site-content";

export function BrandName({ name }: { name: string }) {
  const idx = name.indexOf(" ");
  if (idx === -1) return <>{name}</>;
  return (
    <>
      {name.slice(0, idx)}
      <span className="text-gold">{name.slice(idx)}</span>
    </>
  );
}

type NavItem = { to: string; label: string };

const linkCls =
  "relative text-sm font-500 text-ink-muted transition-colors hover:text-navy active:top-px";
const linkActive = "text-navy font-600";

function isExternal(to: string) {
  return /^https?:\/\//.test(to) || to.startsWith("mailto:");
}

function NavLink({ to, label }: NavItem) {
  if (isExternal(to)) {
    return (
      <a
        href={to}
        className={linkCls}
        target={to.startsWith("http") ? "_blank" : undefined}
        rel={to.startsWith("http") ? "noreferrer" : undefined}
      >
        {label}
      </a>
    );
  }
  return (
    <Link to={to} className={linkCls} activeProps={{ className: linkActive }}>
      {label}
    </Link>
  );
}

function MobileNavLink({ to, label }: NavItem) {
  if (isExternal(to)) {
    return (
      <a
        href={to}
        className="rounded-md px-4 py-3 text-sm font-500 text-ink transition-colors hover:bg-surface-alt"
        target={to.startsWith("http") ? "_blank" : undefined}
        rel={to.startsWith("http") ? "noreferrer" : undefined}
      >
        {label}
      </a>
    );
  }
  return (
    <SheetClose asChild>
      <Link
        to={to}
        className="rounded-md px-4 py-3 text-sm font-500 text-ink transition-colors hover:bg-surface-alt"
        activeProps={{ className: "bg-navy/5 text-navy font-600" }}
      >
        {label}
      </Link>
    </SheetClose>
  );
}

export function SiteHeader() {
  const { user, loading } = useSession();
  const { data: unread } = useQuery(unreadNotificationsQuery(user?.id));
  const { data: profile } = useQuery(profileQuery(user?.id));
  const { siteName, siteTagline, announcementText, announcementEnabled, logo } =
    useSiteContent("settings");
  const { navLinks } = useSiteContent("navigation");
  const nav: NavItem[] = (navLinks as NavItem[]).filter((l) => l.label && l.to);

  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.href]);

  const initials = (user?.email ?? "?").slice(0, 1).toUpperCase();

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
      {announcementEnabled && announcementText.trim() && (
        <div className="bg-navy text-primary-foreground">
          <div className="container-tight py-2 text-center text-xs font-500 tracking-wide">
            {announcementText}
          </div>
        </div>
      )}
      <div className="container-tight flex h-14 items-center gap-2 sm:gap-4 md:h-16 lg:gap-8">
        <Link
          to={user ? "/dashboard" : "/"}
          className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5 lg:flex-initial"
        >
          {logo ? (
            <img
              src={logo}
              alt={siteName}
              className="h-8 w-auto max-w-[120px] object-contain sm:max-w-[150px] md:h-9"
            />
          ) : (
            <span className="hidden size-9 place-items-center rounded-md bg-navy text-gold sm:grid">
              <Landmark className="size-5" strokeWidth={2.25} />
            </span>
          )}
          <span className="flex flex-col leading-none">
            <span className="max-w-[calc(100vw-220px)] truncate font-display text-[14px] font-700 tracking-tight text-navy sm:max-w-none sm:text-[15px]">
              <BrandName name={siteName} />
            </span>
            <span className="mt-0.5 hidden text-[9px] font-600 uppercase tracking-[0.28em] text-ink-muted sm:block">
              {siteTagline}
            </span>
          </span>
        </Link>

        <nav className="hidden items-center gap-5 border-l border-hairline pl-6 lg:flex">
          {nav.map((item) => (
            <NavLink key={item.to + item.label} {...item} />
          ))}
          {!loading && user && (
            <Link to="/dashboard" className={linkCls} activeProps={{ className: linkActive }}>
              Dashboard
            </Link>
          )}
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-3 lg:gap-5">
          {loading ? null : user ? (
            <>
              <Link
                to="/dashboard/notifications"
                aria-label={
                  unread && unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
                }
                className="relative flex items-center gap-2 rounded-md p-1.5 text-ink-muted transition-colors hover:text-navy"
              >
                <Bell className="size-5" strokeWidth={1.75} />
                {typeof unread === "number" && unread > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-700 leading-[18px] text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </Link>
              <ProfileMenu
                trigger={
                  <button className="flex items-center gap-1.5 rounded-full border border-hairline bg-surface p-0.5 text-ink transition-colors hover:border-navy/40 hover:bg-surface-alt sm:gap-2 sm:pr-2.5">
                    {profile?.avatar ? (
                      <img
                        src={profile.avatar}
                        alt=""
                        className="size-8 rounded-full object-cover md:size-7"
                      />
                    ) : (
                      <span className="grid size-8 place-items-center rounded-full bg-navy text-xs font-600 text-gold md:size-7">
                        {initials}
                      </span>
                    )}
                    <span className="hidden max-w-[9rem] truncate text-navy md:inline">
                      {user.email?.split("@")[0]}
                    </span>
                    <ChevronDown className="hidden size-4 text-ink-muted md:block" />
                  </button>
                }
              />
            </>
          ) : (
            <>
              <Link
                to="/auth"
                className="hidden text-sm font-500 text-ink-muted transition-colors hover:text-navy sm:inline-block"
              >
                Log in
              </Link>
              <Link
                to="/auth"
                search={{ mode: "signup" }}
                className="inline-flex h-10 whitespace-nowrap items-center rounded-md bg-gold px-2.5 text-xs font-600 text-navy shadow-sm transition-colors hover:bg-gold-soft sm:px-4 sm:text-sm"
              >
                <span className="sm:hidden">Sign Up</span>
                <span className="hidden sm:inline">Create Account</span>
              </Link>
            </>
          )}
          <ThemeToggle />
          {/* Keep the menu at the far edge so it cannot collide with the brand. */}
          <div className="lg:hidden">
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <button
                  type="button"
                  aria-label="Open navigation menu"
                  className="grid size-10 place-items-center rounded-full border border-hairline bg-surface text-ink shadow-sm transition-colors hover:border-navy/40 hover:bg-surface-alt"
                >
                  <Menu className="size-5" strokeWidth={1.75} />
                </button>
              </SheetTrigger>
              <SheetOverlay />
              <SheetContent side="left" className="w-[280px] overflow-y-auto">
                {!loading && !user && (
                  <div className="space-y-2 px-4 pb-4 pt-6">
                    <SheetClose asChild>
                      <Link
                        to="/auth"
                        className="block w-full rounded-md border border-hairline bg-surface px-4 py-2.5 text-center text-sm font-600 text-navy transition-colors hover:bg-surface-alt"
                      >
                        Log in
                      </Link>
                    </SheetClose>
                    <SheetClose asChild>
                      <Link
                        to="/auth"
                        search={{ mode: "signup" }}
                        className="block w-full rounded-md bg-gold px-4 py-2.5 text-center text-sm font-600 text-navy"
                      >
                        Create Account
                      </Link>
                    </SheetClose>
                  </div>
                )}
                <nav className="flex flex-col gap-1 py-4">
                  {nav.map((item) => (
                    <MobileNavLink key={item.to + item.label} {...item} />
                  ))}
                  {!loading && user && (
                    <SheetClose asChild>
                      <Link
                        to="/dashboard"
                        className="rounded-md px-4 py-3 text-sm font-500 text-ink transition-colors hover:bg-surface-alt"
                        activeProps={{ className: "bg-navy/5 text-navy font-600" }}
                      >
                        Dashboard
                      </Link>
                    </SheetClose>
                  )}
                </nav>
                <div className="border-t border-hairline p-4">
                  <SheetClose asChild>
                    <Link
                      to="/about"
                      className="flex items-center gap-2 text-sm font-500 text-ink-muted transition-colors hover:text-navy"
                    >
                      About Us
                    </Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link
                      to="/support"
                      className="mt-3 flex items-center gap-2 text-sm font-500 text-ink-muted transition-colors hover:text-navy"
                    >
                      Help &amp; Support
                    </Link>
                  </SheetClose>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}
