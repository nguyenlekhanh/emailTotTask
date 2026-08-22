import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      // Isolated SQLite database for the test run (see tests/global-setup.ts).
      DATABASE_URL: "file:./test.db",
      // Shared secret for inbound webhook signature tests (min 32 chars).
      INBOUND_EMAIL_WEBHOOK_SECRET: "test-inbound-webhook-secret-32-chars!!",
      // Fake AI key so the extraction gate passes; all chat calls are mocked.
      OPENAI_API_KEY: "test-openai-key",
    },
    globalSetup: ["tests/global-setup.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
