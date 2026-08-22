import { auth } from "@/lib/auth";

/**
 * Better Auth HTTP handler for all /api/auth/* endpoints
 * (sign-up/email, sign-in/email, sign-out, get-session, ...).
 * The handler receives the raw Request; Better Auth performs origin
 * verification (CSRF), validation, hashing, and cookie management.
 */
const handler = (request: Request) => auth.handler(request);

export { handler as GET, handler as POST };
