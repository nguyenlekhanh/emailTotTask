import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { ensureInboxAddress } from "@/lib/inbox-address";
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
 * - Every new user gets an inbox address via a post-sign-up database hook.
 */
export const auth = betterAuth({
  secret: env.AUTH_SECRET,
  trustedOrigins: [env.APP_URL],
  database: prismaAdapter(prisma, {
    provider: "sqlite", // switches to "postgresql" with the Phase 3+ deploy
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
  databaseHooks: {
    user: {
      create: {
        // Give every new user an inbox address immediately. Failures are
        // logged (no sensitive content) and never break sign-up; the
        // dashboard lazily re-ensures the address on first visit.
        after: async (user) => {
          try {
            await ensureInboxAddress(user.id);
          } catch (error) {
            console.error("[auth] inbox address creation failed", {
              userId: user.id,
              message: error instanceof Error ? error.message : "unknown",
            });
          }
        },
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
export type AuthUser = (typeof auth.$Infer.Session)["user"];
