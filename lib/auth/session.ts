import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";

/**
 * Returns the current session (with user) or null, derived exclusively from
 * the verified session cookie — never from client-supplied data.
 *
 * `cache()` deduplicates the underlying DB lookup across layouts/pages that
 * call this during a single request.
 */
export const getCurrentSession = cache(async () => {
  return auth.api.getSession({ headers: await headers() });
});

/**
 * Session lookup for API route handlers, read straight from the Request
 * (cookies included). Same verification path as getCurrentSession, but
 * testable without Next's request context.
 */
export async function getSessionFromRequest(request: Request) {
  return auth.api.getSession({ headers: request.headers });
}
