"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { decideRoute } from "@/lib/auth/route-gate";

/**
 * Client-side gate for expired sessions and offline launches from the
 * service-worker cache (middleware does not re-run for those navigations).
 */
export function AuthRedirect() {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    // usePathname from next-intl is locale-stripped; prefer the real
    // browser path so decideRoute sees /{locale}/….
    const fullPath =
      typeof window !== "undefined"
        ? window.location.pathname
        : pathname;

    const decision = decideRoute({
      pathname: fullPath,
      user: user
        ? { email: user.email, is_anonymous: user.is_anonymous }
        : null,
    });

    if (decision.action === "redirectToLogin") {
      const next = decision.next;
      router.replace(next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login");
      return;
    }

    if (decision.action === "redirectHome") {
      router.replace("/");
    }
  }, [loading, user, pathname, router]);

  return null;
}
