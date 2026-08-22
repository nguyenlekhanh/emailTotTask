import { describe, expect, it } from "vitest";
import {
  deriveNameFromEmail,
  loginSchema,
  normalizeEmail,
  registerSchema,
} from "@/lib/validation/auth";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com");
  });

  it("is idempotent", () => {
    expect(normalizeEmail(normalizeEmail(" MiXeD@Case.IO "))).toBe(
      "mixed@case.io",
    );
  });
});

describe("deriveNameFromEmail", () => {
  it("derives a readable name from the local part", () => {
    expect(deriveNameFromEmail("jane.doe@example.com")).toBe("Jane doe");
    expect(deriveNameFromEmail("john_smith@example.com")).toBe("John smith");
  });

  it("falls back for degenerate local parts", () => {
    expect(deriveNameFromEmail("---@example.com")).toBe("User");
  });
});

describe("registerSchema", () => {
  it("accepts a valid registration", () => {
    const result = registerSchema.safeParse({
      email: "user@example.com",
      password: "correct-horse-battery",
      confirmPassword: "correct-horse-battery",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid email", () => {
    const result = registerSchema.safeParse({
      email: "not-an-email",
      password: "correct-horse-battery",
      confirmPassword: "correct-horse-battery",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("valid email");
  });

  it("rejects a password shorter than 8 characters", () => {
    const result = registerSchema.safeParse({
      email: "user@example.com",
      password: "short",
      confirmPassword: "short",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("at least 8");
  });

  it("rejects a password longer than 128 characters", () => {
    const result = registerSchema.safeParse({
      email: "user@example.com",
      password: "x".repeat(129),
      confirmPassword: "x".repeat(129),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing confirmation password", () => {
    const result = registerSchema.safeParse({
      email: "user@example.com",
      password: "correct-horse-battery",
      confirmPassword: "",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a password confirmation mismatch on the confirmPassword field", () => {
    const result = registerSchema.safeParse({
      email: "user@example.com",
      password: "correct-horse-battery",
      confirmPassword: "different-horse-battery",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Passwords do not match.");
    expect(result.error?.issues[0]?.path).toContain("confirmPassword");
  });
});

describe("loginSchema", () => {
  it("accepts valid credentials", () => {
    const result = loginSchema.safeParse({
      email: "user@example.com",
      password: "whatever",
    });
    expect(result.success).toBe(true);
  });

  it("requires an email", () => {
    const result = loginSchema.safeParse({ email: "", password: "x" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Email is required.");
  });

  it("requires a password", () => {
    const result = loginSchema.safeParse({
      email: "user@example.com",
      password: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Password is required.");
  });
});
