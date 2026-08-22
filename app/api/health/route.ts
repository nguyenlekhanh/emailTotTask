import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const env = getEnv();

    let database: "ok" | "unreachable" = "ok";
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (error) {
      database = "unreachable";
      console.error("[health] database check failed:", {
        message: error instanceof Error ? error.message : "unknown error",
      });
    }

    const healthy = database === "ok";
    return Response.json(
      {
        status: healthy ? "ok" : "error",
        environment: env.NODE_ENV,
        version: process.env.npm_package_version ?? "0.1.0",
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        checks: {
          server: "ok",
          database,
        },
      },
      { status: healthy ? 200 : 503 },
    );
  } catch (error) {
    console.error("[health] environment validation failed:", {
      message: error instanceof Error ? error.message : "unknown error",
    });
    return Response.json(
      {
        status: "error",
        checks: {
          server: "ok",
          env: "invalid",
        },
      },
      { status: 503 },
    );
  }
}
