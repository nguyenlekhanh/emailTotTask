import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

/**
 * Vitest global setup: recreate the test database from the Prisma schema.
 * `file:./test.db` resolves to prisma/test.db (schema-relative), matching
 * the runtime resolution used by the generated Prisma client.
 */
export default function setup() {
  process.env.DATABASE_URL = "file:./test.db";

  const dbPath = path.resolve("prisma", "test.db");
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-journal`, { force: true });

  execSync("npx prisma db push --skip-generate", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: "file:./test.db" },
  });
}
