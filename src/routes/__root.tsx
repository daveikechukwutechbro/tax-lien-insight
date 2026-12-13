import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useLocation,
  HeadContent,
  Scripts,
  redirect,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { BACKEND_URL } from "@/lib/backend-proxy";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";
import { MobileBottomNav } from "@/components/dashboard/bottom-nav";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Toaster } from "sonner";
import { onAuthChange, logout, emitAuthChange } from "@/lib/backend-auth";
import { useSession } from "@/hooks/use-session";
import { useQueryClient } from "@tanstack/react-query";
import { Landmark, LogOut } from "lucide-react";
import { ADMIN_SITE } from "@/lib/site-mode";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

type RootSettingsBody = Record<string, unknown>;

function settingsStr(s: RootSettingsBody, key: string, fallback: string): string {
  const v = s[key];
  return typeof v === "string" && v.trim() !== "" ? v : fallback;
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: ({ location }: any) => {
    if (ADMIN_SITE) {
      const allowed = ["/admin", "/auth", "/verify", "/reset"];
      const isAllowed = allowed.some(
        (p) => location.pathname === p || location.pathname.startsWith(p + "/"),
      );
      if (!isAllowed) {
        throw redirect({ to: "/admin", replace: true });
      }
    }
  },
  // Server-side fetch of site settings so the SEO Google reads (title,
  // description, favicon) is present in the initial HTML, not only after
  // hydration. Falls back to empty settings on any failure or timeout.
  loader: async ({ context }): Promise<{ settings: RootSettingsBody }> => {
    if (ADMIN_SITE) return { settings: {} };
    const empty = { settings: {} as RootSettingsBody };
    try {
      const isServer = typeof window === "undefined";
      const url = isServer
        ? `${BACKEND_URL}/api/v1/site-content/settings`
        : "/api/v1/site-content/settings";
      const res = await fetch(url, {
        signal: AbortSignal.timeout(isServer ? 1500 : 6000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) return empty;
      const json = (await res.json()) as {
        data?: { slug?: string; body?: unknown; updatedAt?: string | null };
      };
      const data = json.data;
      if (!data || typeof data.body !== "object" || data.body === null) return empty;
      // Seed the content query so the settings hook doesn't refetch on mount.
      context.queryClient.setQueryData(["site-content", "settings"], {
        slug: "settings",
        body: data.body,
        updatedAt: data.updatedAt ?? null,
      });
      return { settings: data.body as RootSettingsBody };
    } catch {
      return empty;
    }
  },
  head: ({ loaderData }) => {
    const s = loaderData?.settings ?? {};
    const siteName = settingsStr(s, "siteName", "Auction Ledger");
    const title = settingsStr(
      s,
      "seoSiteTitle",
      "Auction Ledger — Tax Lien Certificates & Auction Marketplace",
    );
    const description = settingsStr(
      s,
      "seoSiteDescription",
      "Browse upcoming multi-state tax lien auctions, review property and lien data, and place bids on secured tax lien certificates.",
    );
    const favicon = settingsStr(s, "favicon", "/favicon.ico");
    const defaultTheme = settingsStr(s, "defaultTheme", "light");
    return {
      meta: [
        { charSet: "utf-8" },
        {
          name: "viewport",
          content:
            "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
        },
        { title },
        { name: "description", content: description },
        { name: "author", content: siteName },
        { property: "og:site_name", content: siteName },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "al-default-theme", content: defaultTheme },
      ],
      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        { rel: "preconnect", href: "https://fonts.googleapis.com" },
        { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
        },
        {
          rel: "icon",
          href: favicon,
          ...(favicon.endsWith(".ico") ? { type: "image/x-icon" } : {}),
        },
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // Runs before first paint. Precedence: visitor's stored choice >
  // admin default theme (Site settings) > system preference.
  const themeInitScript = `try{var s=localStorage.getItem("al-theme");var m=document.querySelector('meta[name="al-default-theme"]');var f=m?m.getAttribute("content"):"light";var d=s?(s==="dark"):(f==="dark"||matchMedia("(prefers-color-scheme:dark)").matches);if(d){document.documentElement.classList.add("dark");document.documentElement.style.colorScheme="dark"}}catch(e){}`;
  return (
    <html lang="en">
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function AdminShell() {
  const router = useRouter();
  const qc = useQueryClient();

  async function signOut() {
    await qc.cancelQueries().catch(() => {});
    qc.clear();
    const pendingLogout = logout();
    if (router.state.location.pathname !== "/") {
      await router.navigate({ to: "/", replace: true });
    }
    emitAuthChange();
    await pendingLogout.catch(() => {});
    router.invalidate().catch(() => {});
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="container-tight flex h-14 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-md bg-navy text-gold">
              <Landmark className="size-5" strokeWidth={2.25} />
            </span>
            <span className="font-display text-[15px] font-700 tracking-tight text-navy">
              Auction<span className="text-gold">Ledger</span>
              <span className="ml-2 rounded bg-navy/5 px-1.5 py-0.5 text-[10px] font-600 uppercase tracking-widest text-navy">
                Admin
              </span>
            </span>
          </div>
          <button
            onClick={signOut}
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface px-3 py-1.5 text-sm font-500 text-ink transition-colors hover:border-navy/40 hover:bg-surface-alt"
          >
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <Toaster richColors position="top-right" closeButton />
    </div>
  );
}

function PreviewBanner() {
  const location = useLocation();
  const slug = new URLSearchParams(location.search).get("preview");
  if (!slug) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-gold-soft bg-gold-soft/60 px-4 py-2 text-center text-xs font-600 text-navy">
      <span>Previewing unsaved draft — visitors still see the published version.</span>
      <button
        type="button"
        onClick={() => {
          try {
            window.sessionStorage.removeItem(`al-preview:${slug}`);
          } catch {
            /* ignore */
          }
          const params = new URLSearchParams(window.location.search);
          params.delete("preview");
          const qs = params.toString();
          window.location.href = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
        }}
        className="rounded-md bg-navy px-2.5 py-1 text-[11px] text-primary-foreground transition-colors hover:bg-navy-deep"
      >
        Exit preview
      </button>
    </div>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const { user, loading } = useSession();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileInputFocused, setMobileInputFocused] = useState(false);
  useEffect(() => setMenuOpen(false), [location.href]);

  useEffect(() => {
    const isMobile = () => window.matchMedia("(max-width: 1023px)").matches;
    const isTextEntry = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      target.matches(
        'input:not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea, select, [contenteditable="true"]',
      );
    const updateFocus = (target: EventTarget | null) => {
      setMobileInputFocused(isMobile() && isTextEntry(target));
    };
    const onFocusIn = (event: FocusEvent) => updateFocus(event.target);
    const onFocusOut = () => {
      window.setTimeout(() => updateFocus(document.activeElement), 0);
    };
    const onResize = () => updateFocus(document.activeElement);

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    window.addEventListener("resize", onResize);
    updateFocus(document.activeElement);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    const sub = onAuthChange(() => {
      router.invalidate();
      queryClient.invalidateQueries();
    });
    return () => sub();
  }, [router, queryClient]);

  if (ADMIN_SITE) {
    return (
      <QueryClientProvider client={queryClient}>
        <AdminShell />
      </QueryClientProvider>
    );
  }

  const signedIn = !loading && !!user;
  const mobileNavVisible = signedIn && !mobileInputFocused;

  return (
    <QueryClientProvider client={queryClient}>
      <div className="flex min-h-screen min-w-0 flex-col bg-background text-foreground">
        <PreviewBanner />
        <SiteHeader />
        <main
          className={
            mobileNavVisible
              ? "min-w-0 flex-1 pb-[calc(var(--mobile-dashboard-nav-height)+env(safe-area-inset-bottom))] lg:pb-0"
              : "min-w-0 flex-1"
          }
        >
          {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
          <Outlet />
        </main>
        <SiteFooter mobileNavVisible={mobileNavVisible} />
        {signedIn && (
          <>
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetContent
                side="left"
                className="h-dvh max-h-dvh w-[260px] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-0"
                onOpenAutoFocus={(e) => e.preventDefault()}
              >
                <div className="px-3 pb-4 pt-14">
                  <DashboardSidebar onNavigate={() => setMenuOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
            {mobileNavVisible && (
              <MobileBottomNav onMore={() => setMenuOpen(true)} moreOpen={menuOpen} />
            )}
          </>
        )}
        <Toaster richColors position="top-right" closeButton />
      </div>
    </QueryClientProvider>
  );
}
