import { createFileRoute, Link, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { zodValidator } from "@tanstack/zod-adapter";
import { toast } from "sonner";
import { useSession } from "@/hooks/use-session";
import { register, login, AuthError, emitAuthChange } from "@/lib/backend-auth";

const authSearch = z.object({
  mode: z.enum(["login", "signup"]).optional().default("login"),
  redirect: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  validateSearch: zodValidator(authSearch),
  head: () => ({
    meta: [
      { title: "Log In or Create Account — Auction Ledger" },
      { name: "description", content: "Log in or create a bidder account for Auction Ledger." },
      { name: "robots", content: "noindex" },
      { property: "og:url", content: "/auth" },
    ],
    links: [{ rel: "canonical", href: "/auth" }],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { mode, redirect } = useSearch({ from: "/auth" });
  const router = useRouter();
  const { user, loading } = useSession();
  const isSignup = mode === "signup";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);

  function continueOrDashboard() {
    if (redirect && redirect.startsWith("/") && !redirect.startsWith("//")) {
      window.location.assign(redirect);
    } else {
      router.navigate({ to: "/dashboard", replace: true });
    }
  }

  useEffect(() => {
    if (!loading && user) continueOrDashboard();
  }, [user, loading]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (isSignup) {
        const res = await register({ email, password, fullName: fullName || undefined });
        if (res.verificationToken) {
          // No email provider configured, so the token came back directly.
          router.navigate({ to: "/verify", search: { token: res.verificationToken, email } });
          return;
        }
        toast.success("Account created. Check your email to verify your address.");
        router.navigate({ to: "/verify", search: { email } });
        return;
      }
      await login({ email, password });
      emitAuthChange();
      toast.success("Welcome back.");
      continueOrDashboard();
    } catch (err) {
      const e = err instanceof AuthError ? err : err instanceof Error ? err : new Error(String(err));
      if (e instanceof AuthError && e.code === "ACCOUNT_LOCKED") {
        toast.error("Please verify your email before logging in.");
        router.navigate({ to: "/verify", search: { email } });
        return;
      }
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container-tight grid place-items-center py-8 sm:py-12 lg:py-16">
      <div className="w-full max-w-md rounded-xl border border-hairline bg-surface p-5 shadow-sm sm:p-6 lg:p-8">
        <h1 className="text-center font-display text-2xl font-600 text-navy">
          {isSignup ? "Create your bidder account" : "Log in to bid"}
        </h1>
        <p className="mt-1 text-center text-sm text-ink-muted">
          {isSignup
            ? "Register once to bid across all participating counties."
            : "Access your watchlist, bids, and account."}
        </p>

        <div className="mt-6 grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-surface-alt p-1">
          <button
            type="button"
            onClick={() => router.navigate({ to: "/auth", search: { mode: "login", redirect }, replace: true })}
            aria-pressed={!isSignup}
            className={`rounded-md px-4 py-2.5 text-sm font-600 transition-colors ${isSignup ? "text-ink-muted hover:text-navy" : "bg-navy text-primary-foreground shadow-sm"}`}
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => router.navigate({ to: "/auth", search: { mode: "signup", redirect }, replace: true })}
            aria-pressed={isSignup}
            className={`rounded-md px-4 py-2.5 text-sm font-600 transition-colors ${isSignup ? "bg-navy text-primary-foreground shadow-sm" : "text-ink-muted hover:text-navy"}`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          {isSignup && (
            <Field label="Full name">
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="input"
                autoComplete="name"
                placeholder="Jane Auctioneer"
              />
            </Field>
          )}
          <Field label="Email">
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input"
              autoComplete="email"
              placeholder="you@example.com"
            />
          </Field>
          <Field label="Password">
            <input
              required
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
              autoComplete={isSignup ? "new-password" : "current-password"}
            />
          </Field>
          <button
            type="submit"
            disabled={busy}
            className="mt-2 w-full rounded-md bg-navy px-4 py-2.5 text-sm font-600 text-primary-foreground hover:bg-navy-deep disabled:opacity-60"
          >
            {busy ? "Please wait..." : isSignup ? "Create account" : "Log in"}
          </button>
        </form>

        {!isSignup && (
          <p className="mt-3 text-center text-sm">
            <Link to="/reset" className="font-500 text-navy underline underline-offset-4">
              Forgot your password?
            </Link>
          </p>
        )}

        <p className="mt-4 text-center text-sm text-ink-muted">
          {isSignup ? "Already registered?" : "New here?"}{" "}
          <button
            type="button"
            onClick={() => router.navigate({ to: "/auth", search: { mode: isSignup ? "login" : "signup", redirect }, replace: true })}
            className="font-500 text-navy underline underline-offset-4"
          >
            {isSignup ? "Log in" : "Create an account"}
          </button>
        </p>
        <Link
          to="/"
          className="mt-6 block text-center text-xs text-ink-muted underline underline-offset-4"
        >
          ← Back to auctions
        </Link>
      </div>

      <style>{`
        .input {
          width: 100%;
          height: 40px;
          border-radius: 6px;
          border: 1px solid var(--hairline);
          background: var(--surface);
          padding: 0 12px;
          font-size: 14px;
          color: var(--ink);
        }
        .input:focus {
          outline: none;
          border-color: var(--navy);
          box-shadow: 0 0 0 3px oklch(0.22 0.08 262 / 0.15);
        }
      `}</style>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-500 uppercase tracking-wider text-ink-muted">{label}</span>
      {children}
    </label>
  );
}