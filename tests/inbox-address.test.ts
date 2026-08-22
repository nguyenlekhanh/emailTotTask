import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  LOCAL_PART_LENGTH,
  ensureInboxAddress,
  formatInboxAddress,
  generateLocalPart,
} from "@/lib/inbox-address";

const BASE = "http://localhost:3000";

async function createTestUser(email: string) {
  // The Better Auth User model has no id default (the library supplies ids),
  // so direct Prisma creates must provide one.
  return prisma.user.create({
    data: { id: randomUUID(), name: "Inbox Test", email },
  });
}

describe("generateLocalPart", () => {
  it("produces valid, unpredictable local parts", () => {
    const localPart = generateLocalPart();

    expect(localPart).toMatch(/^[a-z2-7]{20}$/);
    expect(localPart.length).toBe(LOCAL_PART_LENGTH);
    expect(generateLocalPart()).not.toBe(localPart);
  });
});

describe("ensureInboxAddress", () => {
  it("creates exactly one active address per user and is idempotent", async () => {
    const user = await createTestUser(`inbox-idem-${Date.now()}@example.com`);

    const first = await ensureInboxAddress(user.id);
    const second = await ensureInboxAddress(user.id);

    expect(second.id).toBe(first.id);
    expect(first.isActive).toBe(true);
    // Test environment uses the documented development default domain.
    expect(first.domain).toBe("in.localhost");
    expect(formatInboxAddress(first.localPart, first.domain)).toBe(
      `${first.localPart}@${first.domain}`,
    );

    const activeCount = await prisma.inboxAddress.count({
      where: { userId: user.id, isActive: true },
    });
    expect(activeCount).toBe(1);
  });

  it("gives different users different addresses", async () => {
    const a = await createTestUser(`inbox-uniq-a-${Date.now()}@example.com`);
    const b = await createTestUser(`inbox-uniq-b-${Date.now()}@example.com`);

    const addressA = await ensureInboxAddress(a.id);
    const addressB = await ensureInboxAddress(b.id);

    expect(addressA.localPart).not.toBe(addressB.localPart);
  });

  it("retries on local-part collisions, using the database constraint as authority", async () => {
    // Occupy "takenpart" first.
    const blocker = await createTestUser(
      `inbox-block-${Date.now()}@example.com`,
    );
    await prisma.inboxAddress.create({
      data: {
        userId: blocker.id,
        localPart: "takenpart",
        domain: "in.localhost",
      },
    });

    const user = await createTestUser(`inbox-retry-${Date.now()}@example.com`);
    const attempts = ["takenpart", "takenpart", "settledpart"];
    let index = 0;

    const address = await ensureInboxAddress(user.id, () => attempts[index++]!);

    expect(address.localPart).toBe("settledpart");
    expect(index).toBe(3);
  });

  it("enforces address uniqueness at the database level", async () => {
    const a = await createTestUser(`inbox-db-a-${Date.now()}@example.com`);
    const b = await createTestUser(`inbox-db-b-${Date.now()}@example.com`);

    await prisma.inboxAddress.create({
      data: { userId: a.id, localPart: "duppart", domain: "in.localhost" },
    });

    await expect(
      prisma.inboxAddress.create({
        data: { userId: b.id, localPart: "duppart", domain: "in.localhost" },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("creates an inbox address automatically on sign-up (auth database hook)", async () => {
    const email = `hook-${Date.now()}@example.com`;

    const response = await auth.handler(
      new Request(`${BASE}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { origin: BASE, "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "correct-horse-battery",
          name: "Hooked",
        }),
      }),
    );
    expect(response.status).toBe(200);

    const user = await prisma.user.findUnique({ where: { email } });
    const address = await prisma.inboxAddress.findFirst({
      where: { userId: user!.id },
    });

    expect(address).not.toBeNull();
    expect(address?.localPart).toMatch(/^[a-z2-7]{20}$/);
  });
});
