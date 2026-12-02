import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

const alias = {
  "@": path.resolve(__dirname, "src"),
  "@content": path.resolve(__dirname, "content"),
  // `server-only` throws outside RSC; neutralise it in tests.
  "server-only": path.resolve(__dirname, "tests/support/empty.ts"),
};

export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit-frontend",
          environment: "jsdom",
          include: ["tests/unit/frontend/**/*.test.{ts,tsx}"],
          setupFiles: ["tests/support/setup-dom.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-backend",
          environment: "node",
          include: ["tests/unit/backend/**/*.test.ts"],
          env: { PGLITE_DIR: "memory://", AUTH_SECRET: "test-secret-test-secret-test-secret" },
          // Some backend unit tests (push.test.ts) build a fresh migrated PGlite per test; on a busy machine that can
          // exceed the 10 s default — same budget as the integration project.
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/api/**/*.test.ts"],
          env: { PGLITE_DIR: "memory://", AUTH_SECRET: "test-secret-test-secret-test-secret", CRON_SECRET: "test-cron" },
          testTimeout: 30000,
          hookTimeout: 30000,
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          name: "integration-ui",
          environment: "jsdom",
          include: ["tests/integration/ui/**/*.test.{ts,tsx}"],
          setupFiles: ["tests/support/setup-dom.ts"],
        },
      },
    ],
  },
});
