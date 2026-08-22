import { z } from "zod";

/**
 * Development-only defaults. `superRefine` below rejects them when
 * NODE_ENV=production so production boots require real configuration.
 */
export const DEV_DATABASE_URL = "file:./dev.db"; // resolves to prisma/dev.db
export const DEV_INBOUND_EMAIL_DOMAIN = "in.localhost";
const DEV_AUTH_SECRET = "development-only-auth-secret-do-not-use-in-production";

/**
 * Application environment schema.
 *
 * NODE_ENV, APP_URL, DATABASE_URL, and AUTH_SECRET have safe defaults so the
 * app runs locally with zero configuration (SQLite). Variables required by
 * later phases are declared as optional and made required as those phases
 * land.
 */
const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    APP_URL: z.url().default("http://localhost:3000"),

    // Database (Phase 2: SQLite for dev/test; PostgreSQL in production)
    DATABASE_URL: z.string().min(1).default(DEV_DATABASE_URL),

    // Authentication (Phase 2)
    AUTH_SECRET: z.string().min(32).default(DEV_AUTH_SECRET),

    // AI task extraction (Phase 6) — key optional in dev (extraction
    // self-reports unconfigured); required in production.
    OPENAI_API_KEY: z.string().min(1).optional(),
    OPENAI_BASE_URL: z.url().default("https://api.openai.com/v1"),
    OPENAI_MODEL: z.string().min(1).default("gpt-4o-mini"),

    // Inbound email webhook (Phase 4)
    INBOUND_EMAIL_WEBHOOK_SECRET: z.string().min(32).optional(),

    // Inbound email domain (Phase 3: builds the user-facing inbox address)
    INBOUND_EMAIL_DOMAIN: z.string().min(1).default(DEV_INBOUND_EMAIL_DOMAIN),

    // Notifications (Phase 9)
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(1).optional(),
    CRON_SECRET: z.string().min(16).optional(),

    // Billing (Phase 11)
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    // `next build` imports server modules with NODE_ENV=production merely to
    // collect page data. Real configuration is only required when the server
    // actually boots (`next start`), not at build time.
    if (env.NODE_ENV !== "production") return;
    if (process.env.NEXT_PHASE === "phase-production-build") return;

    if (env.DATABASE_URL === DEV_DATABASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message:
          "DATABASE_URL must be set to a PostgreSQL connection string in production.",
      });
    }
    if (env.AUTH_SECRET === DEV_AUTH_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_SECRET"],
        message: "AUTH_SECRET must be set to a unique secret in production.",
      });
    }
    if (env.INBOUND_EMAIL_DOMAIN === DEV_INBOUND_EMAIL_DOMAIN) {
      ctx.addIssue({
        code: "custom",
        path: ["INBOUND_EMAIL_DOMAIN"],
        message:
          "INBOUND_EMAIL_DOMAIN must be set to the real inbound domain in production.",
      });
    }
    if (!env.INBOUND_EMAIL_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["INBOUND_EMAIL_WEBHOOK_SECRET"],
        message:
          "INBOUND_EMAIL_WEBHOOK_SECRET must be set (32+ chars) in production — the inbound webhook rejects all traffic without it.",
      });
    }
    if (!env.OPENAI_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENAI_API_KEY"],
        message:
          "OPENAI_API_KEY must be set in production — AI task extraction is a core feature.",
      });
    }
  });

export type Env = z.output<typeof envSchema>;

/** Validate an arbitrary environment object. Exposed for tests. */
export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): Env {
  return envSchema.parse(source);
}

let cachedEnv: Env | undefined;

/** Parse and cache the process environment. Throws a ZodError on invalid config. */
export function getEnv(): Env {
  cachedEnv ??= parseEnv();
  return cachedEnv;
}
