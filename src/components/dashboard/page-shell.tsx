import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageIntro({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-600 text-navy sm:text-3xl lg:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-muted sm:text-[15px]">{subtitle}</p>}
      </div>
      {actions && <div className="max-w-full">{actions}</div>}
    </div>
  );
}

export function StatCard({
  icon,
  label,
  value,
  value2,
  sub,
  accent,
  to,
  params,
  search,
  cta,
  className,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  value2?: string;
  sub?: string;
  accent?: string;
  to?: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
  cta?: string;
  className?: string;
}) {
  const card = (
    <div
      className={cn(
        "flex min-h-[112px] flex-col justify-between rounded-xl border border-hairline bg-surface p-3 shadow-sm sm:min-h-[128px] sm:p-3.5",
        to && "transition-colors hover:border-navy/40 hover:bg-surface-alt/50",
        className,
      )}
    >
      <div className="flex items-center justify-between">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-navy/5 text-navy">
          {icon}
        </span>
        {to && cta && <ArrowRight className="size-4 shrink-0 text-ink-muted" />}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[10px] font-600 uppercase tracking-wider text-ink-muted">
          {label}
        </div>
        <div
          className={cn(
            "mt-1 truncate font-display text-2xl font-600 tabular-nums leading-none",
            accent ?? "text-navy",
          )}
        >
          {value}
        </div>
        {value2 && <div className="mt-1 truncate text-sm font-600 text-navy tabular-nums">{value2}</div>}
        {sub && <div className="mt-1.5 text-[11px] leading-tight text-ink-muted">{sub}</div>}
      </div>
    </div>
  );

  if (to) {
    return (
      <Link to={to as never} params={params as never} search={search as never} aria-label={cta ?? label} className="min-w-0">
        {card}
      </Link>
    );
  }
  return card;
}