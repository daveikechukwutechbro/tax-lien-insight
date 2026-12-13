import { Link } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Gavel,
  Bookmark,
  Trophy,
  XCircle,
  CalendarClock,
  Receipt,
  CreditCard,
  Wallet,
  UserRound,
  Bell,
  Search,
  FileText,
  MessageSquare,
  LogOut,
  BadgeCheck,
  ChevronDown,
  Activity,
} from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout, emitAuthChange } from "@/lib/backend-auth";
import { profileQuery, unreadNotificationsQuery } from "@/lib/queries/dashboard";
import { useRouter } from "@tanstack/react-router";
import { ProfileMenu } from "@/components/site/profile-menu";

type Item = { to: string; label: string; icon: typeof LayoutDashboard; exact?: boolean };
const items: Item[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { to: "/dashboard/bids", label: "My Bids", icon: Gavel },
  { to: "/dashboard/watched", label: "Watched Properties", icon: Bookmark },
  { to: "/dashboard/won", label: "Won Properties", icon: Trophy },
  { to: "/dashboard/lost", label: "Lost Properties", icon: XCircle },
  { to: "/dashboard/scheduled", label: "Scheduled Auctions", icon: CalendarClock },
  { to: "/dashboard/history", label: "Purchase History", icon: Receipt },
  { to: "/dashboard/payments", label: "Payments & Invoices", icon: CreditCard },
  { to: "/dashboard/funds", label: "Account Funds", icon: Wallet },
  { to: "/dashboard/profile", label: "Profile Settings", icon: UserRound },
  { to: "/dashboard/verify", label: "Identity Verification", icon: BadgeCheck },
  { to: "/dashboard/notifications", label: "Notifications", icon: Bell },
  { to: "/dashboard/activity", label: "My Activity", icon: Activity },
  { to: "/dashboard/searches", label: "Saved Searches", icon: Search },
  { to: "/dashboard/documents", label: "Documents", icon: FileText },
  { to: "/dashboard/messages", label: "Messages", icon: MessageSquare },
];

export function DashboardSidebar({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { user } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: profile } = useQuery(profileQuery(user?.id));
  const { data: unread } = useQuery(unreadNotificationsQuery(user?.id));

  const displayName = profile?.full_name ?? user?.email?.split("@")[0] ?? "Bidder";
  const initials = displayName
    .split(" ")
    .map((p: string) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  async function signOut() {
    await qc.cancelQueries().catch(() => {});
    qc.clear();
    const pendingLogout = logout();
    if (router.state.location.pathname !== "/") {
      await router.navigate({ to: "/", replace: true });
    }
    emitAuthChange();
    await pendingLogout.catch(() => {});
    await router.invalidate().catch(() => {});
  }

  return (
    <aside className="w-full shrink-0 lg:w-[240px]">
      <ProfileMenu
        trigger={
          <div className="cursor-pointer rounded-xl border border-hairline bg-surface p-4">
            <div className="flex items-center gap-3">
              {profile?.avatar ? (
                <img src={profile.avatar} alt="" className="size-12 rounded-full object-cover" />
              ) : (
                <span className="grid size-12 place-items-center rounded-full bg-navy text-sm font-600 text-gold">
                  {initials}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-600 text-navy flex items-center gap-1">
                  {displayName}
                  <ChevronDown className="size-4 text-ink-muted" />
                </div>
                <div className="flex items-center gap-1 text-xs text-ink-muted">
                  Investor Member
                  {profile?.verified && (
                    <span className="ml-1 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-600 text-success">
                      Verified
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        }
      />

      <nav className="mt-3 rounded-xl border border-hairline bg-surface p-2 text-sm">
        {items.map(({ to, label, icon: Icon, exact }) => (
          <Link
            key={to}
            to={to}
            onClick={onNavigate}
            activeOptions={{ exact }}
            className="flex items-center gap-2.5 rounded-md px-3 py-2 text-ink transition-colors hover:bg-surface-alt"
            activeProps={{ className: "bg-navy/5 text-navy font-600 border-l-2 border-navy" }}
          >
            <Icon className="size-4" strokeWidth={1.75} /> {label}
            {to === "/dashboard/notifications" && typeof unread === "number" && unread > 0 && (
              <span className="ml-auto grid min-w-[18px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-700 leading-[18px] text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
        ))}
        <button
          onClick={signOut}
          className="mt-1 flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-ink hover:bg-surface-alt"
        >
          <LogOut className="size-4" /> Log Out
        </button>
      </nav>
    </aside>
  );
}
