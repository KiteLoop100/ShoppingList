"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useRouter, Link } from "@/lib/i18n/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { sanitizeNextPath } from "@/lib/auth/route-gate";

export default function LoginPage() {
  const t = useTranslations("auth");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signIn, loading: authLoading, user } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const result = await signIn(email, password);
    setSubmitting(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    const next = sanitizeNextPath(searchParams.get("next"));
    router.push(next);
  };

  if (authLoading) {
    return (
      <main className="flex min-h-screen flex-col bg-aldi-bg px-4">
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-aldi-muted-light border-t-aldi-blue" />
        </div>
      </main>
    );
  }

  if (user) {
    return null;
  }

  return (
    <main className="flex min-h-screen flex-col bg-aldi-bg px-4">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center pb-8 pt-4">
        <div className="mb-10 text-center">
          <div className="mb-3 text-4xl">🛒</div>
          <h1 className="text-xl font-bold text-aldi-blue">{t("appTitle")}</h1>
          <p className="mt-3 text-sm text-aldi-muted">{t("inviteOnlyHint")}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("email")}
              required
              autoComplete="email"
              className="min-h-touch w-full rounded-xl border-2 border-aldi-muted-light bg-white px-4 py-3 text-[15px] text-aldi-text placeholder:text-aldi-muted focus:border-aldi-blue focus:outline-none"
            />
          </div>
          <div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("password")}
              required
              minLength={6}
              autoComplete="current-password"
              className="min-h-touch w-full rounded-xl border-2 border-aldi-muted-light bg-white px-4 py-3 text-[15px] text-aldi-text placeholder:text-aldi-muted focus:border-aldi-blue focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-aldi-error">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-touch w-full rounded-xl bg-aldi-blue px-4 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-aldi-blue/90 disabled:opacity-60"
          >
            {submitting ? "…" : t("signIn")}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-aldi-muted">
          {t.rich("privacyNotice", {
            privacyLink: (chunks) => (
              <Link
                href="/privacy"
                className="text-aldi-blue underline underline-offset-2 hover:text-aldi-blue/80"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    </main>
  );
}
