/**
 * Runs once when the Next.js server boots (dev, `next start`, and serverless).
 * Fails fast: the process refuses to start when the environment is invalid
 * (e.g. production booted without a real DATABASE_URL/AUTH_SECRET).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { getEnv } = await import("@/lib/env");
  getEnv();
}
