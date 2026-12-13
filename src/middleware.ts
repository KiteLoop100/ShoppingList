import { type NextRequest, NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import createIntlMiddleware from "next-intl/middleware";
import { routing } from "./lib/i18n/routing";
import { decideRoute, sanitizeNextPath } from "./lib/auth/route-gate";

const intlMiddleware = createIntlMiddleware(routing);

function copyCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie.name, cookie.value);
  }
  return to;
}

export async function middleware(request: NextRequest) {
  const intlResponse = intlMiddleware(request);
  const response = intlResponse ?? NextResponse.next();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  const decision = decideRoute({
    pathname: request.nextUrl.pathname,
    user: user
      ? { email: user.email, is_anonymous: user.is_anonymous }
      : null,
    authError: error
      ? { name: error.name, status: error.status, message: error.message }
      : null,
  });

  if (decision.action === "allow") return response;

  if (decision.action === "redirectHome") {
    const home = request.nextUrl.clone();
    const locale = request.nextUrl.pathname.split("/")[1] || routing.defaultLocale;
    home.pathname = `/${locale}`;
    home.search = "";
    return copyCookies(response, NextResponse.redirect(home));
  }

  const login = request.nextUrl.clone();
  const locale = request.nextUrl.pathname.split("/")[1] || routing.defaultLocale;
  login.pathname = `/${locale}/login`;
  const next = sanitizeNextPath(decision.next);
  if (next !== "/") {
    login.searchParams.set("next", next);
  } else {
    login.search = "";
  }
  return copyCookies(response, NextResponse.redirect(login));
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
