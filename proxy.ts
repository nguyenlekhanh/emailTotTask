import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Next.js 16 proxy (formerly middleware).
 *
 * Fast pre-check only: redirect obviously-unauthenticated visitors away from
 * protected areas by looking for the session cookie. The authoritative
 * session verification (database lookup) happens in the protected server
 * components — see lib/auth/session.ts. A stale cookie simply falls through
 * to the page-level check, which also redirects to /login.
 *
 * Better Auth names the cookie `mailtask.session_token` over http (dev) and
 * `__Secure-mailtask.session_token` over https (production), so match the
 * suffix.
 */
const SESSION_COOKIE_SUFFIX = "mailtask.session_token";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/dashboard")) {
    const hasSessionCookie = request.cookies
      .getAll()
      .some((cookie) => cookie.name.endsWith(SESSION_COOKIE_SUFFIX));

    if (!hasSessionCookie) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
