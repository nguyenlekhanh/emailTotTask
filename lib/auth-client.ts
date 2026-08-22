import { createAuthClient } from "better-auth/react";

/**
 * Browser-side Better Auth client. Talks to /api/auth/* (same origin) using
 * fetch; session cookies are set by the server responses (httpOnly).
 */
export const authClient = createAuthClient();
