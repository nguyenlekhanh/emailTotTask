import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  it("returns 200 with status ok when the database is reachable", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");

    const body = (await response.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.environment).toBe("test");
    expect(typeof body.timestamp).toBe("string");
    expect(body.checks).toEqual({
      server: "ok",
      database: "ok",
    });
  });
});
