import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      // Isolated SQLite database for the test run (see tests/global-setup.ts).
      DATABASE_URL: "file:./test.db",
    },
    globalSetup: ["tests/global-setup.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
