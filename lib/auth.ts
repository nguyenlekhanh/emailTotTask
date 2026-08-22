import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";

const env = getEnv();

/**
 * Better Auth instance. All authentication flows (sign-up, sign-in, sign-out,
 * session verification) go through this server-side API, exposed as HTTP
 * endpoints under /api/auth/* (see app/api/auth/[...all]/route.ts).
 *
 * - Passwords are hashed with scrypt (Better Auth default, Node crypto) and
 *   stored only in the `Account.password` column — never in the User table,
 *   never in responses.
 * - Sessions are opaque random tokens stored server-side (Session table) and
 *   delivered as an httpOnly cookie prefixed `mailtask.`.
 * - CSRF: Better Auth verifies the Origin header against trusted origins
 *   (localhost in dev, APP_URL) for every state-changing request.
 */
export const auth = betterAuth({
  secret: env.AUTH_SECRET,
  trustedOrigins: [env.APP_URL],
  database: prismaAdapter(prisma, {
    provider: "sqlite", // switches to "postgresql" in Phase 3
  }),
  advanced: {
    cookiePrefix: "mailtask",
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
});

export type Session = typeof auth.$Infer.Session;
export type AuthUser = (typeof auth.$Infer.Session)["user"];
