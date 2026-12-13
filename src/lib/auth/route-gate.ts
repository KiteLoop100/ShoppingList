/**
 * Pure route-gate decisions for accounts-only access.
 * Used by middleware (server) and auth-redirect (client).
 */

export type RouteGateUser = {
  is_anonymous?: boolean;
  email?: string | null;
} | null;

export type RouteGateDecision =
  | { action: "allow" }
  | { action: "redirectToLogin"; next: string }
  | { action: "redirectHome" };

const PUBLIC_SUFFIXES = ["/login", "/privacy"] as const;

/** Max length of the `next` redirect target kept in the login URL. */
export const MAX_NEXT_LENGTH = 512;

/**
 * True when pathname is a public (unauthenticated) page for a locale prefix.
 * Matches `/{locale}/login` and `/{locale}/privacy` (optional trailing slash).
 */
export function isPublicPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return PUBLIC_SUFFIXES.some((suffix) => {
    const re = new RegExp(`^/[a-z]{2}${suffix}$`);
    return re.test(normalized);
  });
}

/**
 * Accept only same-origin relative paths. Reject protocol-relative `//…`
 * and anything that isn't a path starting with `/`.
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NEXT_LENGTH) return "/";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  return trimmed;
}

function isRegisteredUser(user: RouteGateUser): boolean {
  return Boolean(user && user.is_anonymous !== true && user.email);
}

/**
 * Decide whether the request may proceed, must go to login, or (logged-in
 * user on /login) should go home.
 *
 * Transient auth errors (retryable / 5xx) return `allow` so a Supabase outage
 * does not lock the owner out of cached pages; API guards still enforce auth.
 */
export function decideRoute(input: {
  pathname: string;
  user: RouteGateUser;
  authError?: { name?: string; status?: number; message?: string } | null;
}): RouteGateDecision {
  const { pathname, user, authError } = input;

  if (authError) {
    const retryable =
      authError.name === "AuthRetryableFetchError" ||
      (typeof authError.status === "number" && authError.status >= 500);
    if (retryable) return { action: "allow" };
  }

  const publicPath = isPublicPath(pathname);
  const registered = isRegisteredUser(user);

  if (registered) {
    if (publicPath && pathname.replace(/\/+$/, "").endsWith("/login")) {
      return { action: "redirectHome" };
    }
    return { action: "allow" };
  }

  if (publicPath) return { action: "allow" };

  return {
    action: "redirectToLogin",
    next: sanitizeNextPath(pathname),
  };
}
