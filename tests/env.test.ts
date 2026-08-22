import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEV_DATABASE_URL, parseEnv } from "@/lib/env";

describe("parseEnv", () => {
  it("applies safe defaults for an empty environment", () => {
    const env = parseEnv({});

    expect(env.NODE_ENV).toBe("development");
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.DATABASE_URL).toBe(DEV_DATABASE_URL);
    expect(env.INBOUND_EMAIL_DOMAIN).toBe("in.localhost");
    expect(env.OPENAI_BASE_URL).toBe("https://api.openai.com/v1");
    expect(env.OPENAI_MODEL).toBe("gpt-4o-mini");
    expect(env.AUTH_SECRET).toBeTruthy();
    expect(env.AUTH_SECRET?.length).toBeGreaterThanOrEqual(32);
  });

  it("accepts a fully valid environment", () => {
    const env = parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://app.mailtask.ai",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/mailtask",
      AUTH_SECRET: "a".repeat(32),
      INBOUND_EMAIL_DOMAIN: "in.example.com",
      INBOUND_EMAIL_WEBHOOK_SECRET: "b".repeat(32),
      OPENAI_API_KEY: "sk-test",
    });

    expect(env.NODE_ENV).toBe("production");
    expect(env.APP_URL).toBe("https://app.mailtask.ai");
    expect(env.DATABASE_URL).toBe(
      "postgresql://user:pass@localhost:5432/mailtask",
    );
  });

  it("keeps later-phase variables optional", () => {
    const env = parseEnv({ NODE_ENV: "development" });

    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.STRIPE_SECRET_KEY).toBeUndefined();
    expect(env.CRON_SECRET).toBeUndefined();
  });

  it("rejects an invalid NODE_ENV", () => {
    expect(() => parseEnv({ NODE_ENV: "staging" })).toThrow(z.ZodError);
  });

  it("rejects an invalid APP_URL", () => {
    expect(() => parseEnv({ APP_URL: "not-a-url" })).toThrow(z.ZodError);
  });

  it("rejects an empty DATABASE_URL", () => {
    expect(() => parseEnv({ DATABASE_URL: "" })).toThrow(z.ZodError);
  });

  it("rejects an AUTH_SECRET shorter than 32 characters", () => {
    expect(() => parseEnv({ AUTH_SECRET: "too-short" })).toThrow(z.ZodError);
  });

  describe("production configuration enforcement", () => {
    it("rejects production boot with the development defaults", () => {
      expect(() => parseEnv({ NODE_ENV: "production" })).toThrow(z.ZodError);
    });

    it("rejects production boot with the development SQLite database", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          AUTH_SECRET: "a".repeat(32),
          DATABASE_URL: DEV_DATABASE_URL,
        }),
      ).toThrow(z.ZodError);
    });

    it("rejects production boot with the development AUTH_SECRET", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          AUTH_SECRET: "development-only-auth-secret-do-not-use-in-production",
          DATABASE_URL: "postgresql://user:pass@db:5432/mailtask",
        }),
      ).toThrow(z.ZodError);
    });

    it("rejects production boot with the development inbound email domain", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          AUTH_SECRET: "a".repeat(32),
          DATABASE_URL: "postgresql://user:pass@db:5432/mailtask",
          INBOUND_EMAIL_WEBHOOK_SECRET: "b".repeat(32),
        }),
      ).toThrow(/INBOUND_EMAIL_DOMAIN/);
    });

    it("rejects production boot without the inbound webhook secret", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          AUTH_SECRET: "a".repeat(32),
          DATABASE_URL: "postgresql://user:pass@db:5432/mailtask",
          INBOUND_EMAIL_DOMAIN: "in.example.com",
        }),
      ).toThrow(/INBOUND_EMAIL_WEBHOOK_SECRET/);
    });

    it("rejects production boot without the AI API key", () => {
      expect(() =>
        parseEnv({
          NODE_ENV: "production",
          AUTH_SECRET: "a".repeat(32),
          DATABASE_URL: "postgresql://user:pass@db:5432/mailtask",
          INBOUND_EMAIL_DOMAIN: "in.example.com",
          INBOUND_EMAIL_WEBHOOK_SECRET: "b".repeat(32),
        }),
      ).toThrow(/OPENAI_API_KEY/);
    });

    it("accepts production boot with real configuration", () => {
      const env = parseEnv({
        NODE_ENV: "production",
        APP_URL: "https://app.mailtask.ai",
        DATABASE_URL: "postgresql://user:pass@db:5432/mailtask",
        AUTH_SECRET: "a".repeat(32),
        INBOUND_EMAIL_DOMAIN: "in.example.com",
        INBOUND_EMAIL_WEBHOOK_SECRET: "b".repeat(32),
        OPENAI_API_KEY: "sk-test",
      });

      expect(env.NODE_ENV).toBe("production");
      expect(env.INBOUND_EMAIL_DOMAIN).toBe("in.example.com");
    });

    it("allows development defaults during a production build (NEXT_PHASE)", () => {
      process.env.NEXT_PHASE = "phase-production-build";
      try {
        const env = parseEnv({ NODE_ENV: "production" });
        expect(env.DATABASE_URL).toBe(DEV_DATABASE_URL);
      } finally {
        delete process.env.NEXT_PHASE;
      }
    });
  });
});
