import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    projects: [
      // Pure functions; no database, no network.
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"] } },
      // Route handlers and queries against the local test database (npm run db:local must be running).
      {
        extends: true,
        resolve: {
          alias: { "server-only": path.resolve(import.meta.dirname, "node_modules/server-only/empty.js") },
        },
        test: {
          name: "db",
          include: ["tests/db/**/*.test.ts"],
          globalSetup: ["tests/db/global-setup.ts"],
          setupFiles: ["tests/db/setup.ts"],
          fileParallelism: false,
        },
      },
    ],
  },
});
