import { describe, expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

/**
 * Integration tests for the authentication system. These drive the exact
 * HTTP handler mounted at /api/auth/* (Better Auth), against the isolated
 * test database prepared by tests/global-setup.ts.
 */

const BASE = "http://localhost:3000";
const PASSWORD = "correct-horse-battery";

type AuthUser = { id: string; email: string; [key: string]: unknown };
type AuthResponseBody = {
  token?: string;
  user?: AuthUser;
  code?: string;
  message?: string;
};

/** Fails the test loudly if a successful response is missing its user. */
function userOf(body: AuthResponseBody): AuthUser {
  if (!body.user) throw new Error("expected user in response body");
  return body.user;
}

function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: {
        origin: BASE,
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

function get(path: string, cookie?: string): Promise<Response> {
  return auth.handler(
    new Request(`${BASE}${path}`, {
      headers: cookie ? { cookie } : {},
    }),
  );
}

/** Extracts "name=value" pairs from Set-Cookie headers. */
function sessionCookie(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .find((pair) => pair.includes("session_token"))!;
}

async function registerUser(
  email: string,
  password: string = PASSWORD,
  name = "Test User",
): Promise<{ response: Response; cookie: string; body: AuthResponseBody }> {
  const response = await post("/api/auth/sign-up/email", {
    email,
    password,
    name,
  });
  return {
    response,
    cookie: sessionCookie(response),
    body: (await response.json()) as AuthResponseBody,
  };
}

async function loginUser(
  email: string,
  password: string = PASSWORD,
): Promise<{
  response: Response;
  cookie: string | undefined;
  body: AuthResponseBody;
}> {
  const response = await post("/api/auth/sign-in/email", { email, password });
  const cookie = response.ok ? sessionCookie(response) : undefined;
  return {
    response,
    cookie,
    body: (await response.json()) as AuthResponseBody,
  };
}

describe("registration", () => {
  it("registers a valid user, persists the account, and signs them in", async () => {
    const email = "alice@example.com";

    const { response, cookie, body } = await registerUser(email);

    expect(response.status).toBe(200);
    expect(userOf(body).id).toBeTruthy();
    expect(userOf(body).email).toBe(email);
    expect(userOf(body)).not.toHaveProperty("password");
    // auto sign-in: a session cookie is issued immediately
    expect(cookie).toContain("session_token=");

    const stored = await prisma.user.findUnique({ where: { email } });
    expect(stored).not.toBeNull();
    expect(stored?.name).toBe("Test User");
  });

  it("rejects an invalid email", async () => {
    const response = await post("/api/auth/sign-up/email", {
      email: "not-an-email",
      password: PASSWORD,
      name: "Invalid",
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it("rejects a password shorter than 8 characters", async () => {
    const response = await post("/api/auth/sign-up/email", {
      email: "bob@example.com",
      password: "short",
      name: "Short",
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it("rejects a duplicate email regardless of casing or padding", async () => {
    await registerUser("carol@example.com");

    const response = await post("/api/auth/sign-up/email", {
      email: "  CAROL@Example.COM ",
      password: PASSWORD,
      name: "Duplicate",
    });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);

    // No duplicate account was created for the same mailbox.
    const users = await prisma.user.findMany({
      where: { email: { contains: "carol" } },
    });
    expect(users.length).toBe(1);
  });
});

describe("password hashing", () => {
  it("stores only a scrypt hash, never the plaintext password", async () => {
    const { body } = await registerUser("dave@example.com");

    const account = await prisma.account.findFirst({
      where: { userId: userOf(body).id, providerId: "credential" },
    });

    expect(account?.password).toBeTruthy();
    expect(account?.password).not.toBe(PASSWORD);
    expect(account?.password).not.toContain(PASSWORD);
    // scrypt hashes are long encoded strings
    expect(account?.password?.length ?? 0).toBeGreaterThanOrEqual(40);

    const storedUser = await prisma.user.findUnique({
      where: { id: userOf(body).id },
    });
    expect(JSON.stringify(storedUser)).not.toContain(PASSWORD);
  });
});

describe("email normalization", () => {
  it("normalizes mixed-case registration so lowercase login works", async () => {
    await registerUser("Mixed.Case@Example.COM");

    const { response, body } = await loginUser("mixed.case@example.com");

    expect(response.status).toBe(200);
    expect(userOf(body).email).toBe("mixed.case@example.com");
  });
});

describe("login", () => {
  it("signs in with valid credentials and establishes a session", async () => {
    const { body: registered } = await registerUser("erin@example.com");

    const { response, cookie, body } = await loginUser("erin@example.com");

    expect(response.status).toBe(200);
    expect(userOf(body).id).toBe(userOf(registered).id);
    expect(cookie).toContain("session_token=");

    const sessionResponse = await get("/api/auth/get-session", cookie);
    const session = await sessionResponse.json();
    expect(session.user.id).toBe(userOf(registered).id);
    expect(session.session.userId).toBe(userOf(registered).id);
  });

  it("rejects a wrong password", async () => {
    await registerUser("frank@example.com");

    const { response, body } = await loginUser(
      "frank@example.com",
      "totally-wrong-pass",
    );

    expect(response.status).toBe(401);
    expect(body.code).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("gives an identical error for unknown emails and wrong passwords", async () => {
    await registerUser("grace@example.com");

    const unknown = await loginUser("nobody@example.com");
    const wrong = await loginUser("grace@example.com", "wrong-password");

    expect(unknown.response.status).toBe(401);
    expect(wrong.response.status).toBe(401);
    expect(unknown.body.code).toBe(wrong.body.code);
    expect(unknown.body.message).toBe(wrong.body.message);
    // The messages never reveal whether the account exists.
    expect(unknown.body.message).toBe("Invalid email or password");
  });
});

describe("sessions and route protection", () => {
  it("returns null without a session cookie", async () => {
    const response = await get("/api/auth/get-session");
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("returns null for a forged or tampered token", async () => {
    const { cookie } = await registerUser("heidi@example.com");
    const [name, value] = cookie.split("=");

    const forged = await get(
      "/api/auth/get-session",
      `${name}=forged-token-value`,
    );
    const tampered = await get("/api/auth/get-session", `${name}=x${value}`);

    expect(await forged.json()).toBeNull();
    expect(await tampered.json()).toBeNull();
  });

  it("resolves the identity from the verified cookie only", async () => {
    const { body: bodyA } = await registerUser("ivan@example.com");
    const { body: bodyB } = await registerUser("judy@example.com");
    const { cookie: cookieA } = await loginUser("ivan@example.com");
    const { cookie: cookieB } = await loginUser("judy@example.com");

    const sessionA = await (await get("/api/auth/get-session", cookieA)).json();
    const sessionB = await (await get("/api/auth/get-session", cookieB)).json();

    // Each cookie resolves to its own user; a client cannot use its own
    // session to impersonate another account.
    expect(sessionA.user.id).toBe(userOf(bodyA).id);
    expect(sessionA.user.id).not.toBe(userOf(bodyB).id);
    expect(sessionB.user.id).toBe(userOf(bodyB).id);
    expect(sessionA.user.email).toBe("ivan@example.com");
  });

  it("does not expose password hashes through responses or sessions", async () => {
    const { body, cookie } = await registerUser("mallory@example.com");

    const account = await prisma.account.findFirst({
      where: { userId: userOf(body).id, providerId: "credential" },
    });
    expect(account?.password).toBeTruthy();

    const login = await loginUser("mallory@example.com");
    const session = await (await get("/api/auth/get-session", cookie)).json();

    expect(JSON.stringify(body)).not.toContain(account?.password ?? "hash");
    expect(JSON.stringify(login.body)).not.toContain(
      account?.password ?? "hash",
    );
    expect(JSON.stringify(session)).not.toContain(account?.password ?? "hash");
    expect(session.user).not.toHaveProperty("password");
  });
});

describe("logout", () => {
  it("invalidates the session server-side", async () => {
    await registerUser("nia@example.com");
    const { cookie } = await loginUser("nia@example.com");

    const before = await (await get("/api/auth/get-session", cookie)).json();
    expect(before).not.toBeNull();

    const signOut = await post("/api/auth/sign-out", {}, cookie);
    expect(signOut.status).toBe(200);

    const after = await (await get("/api/auth/get-session", cookie)).json();
    expect(after).toBeNull();
  });
});
