import { defineConfig, devices } from "@playwright/test";
import { E2E_DATABASE_URL, E2E_IMAGE_DIR, E2E_RESOURCE_DIR, assertThrowawayDatabase } from "./tests/test-database";

const PORT = 3100;
export const BASE_URL = `http://localhost:${PORT}`;
const database = assertThrowawayDatabase(E2E_DATABASE_URL);

/**
 * End-to-end tests: a dev server on port 3100 against the local `app_e2e` database, with fake AI.
 * Needs `npm run db:local`. Run with `npm run test:e2e`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    locale: "tr-TR",
    trace: "retain-on-failure",
    permissions: ["microphone"],
    launchOptions: {
      // Fake microphone (a test tone) without a permission prompt; no sound from the speakers.
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio"],
    },
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, dependencies: ["setup"] },
  ],
  webServer: {
    command: `npx next dev --port ${PORT}`,
    url: `${BASE_URL}/giris`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "ignore",
    stderr: "pipe",
    // Process variables win over .env.local, so the real keys and database there are never used.
    env: {
      DATABASE_URL: database,
      DATABASE_URL_UNPOOLED: database,
      BETTER_AUTH_URL: BASE_URL,
      BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
      ROBOT_AI_MOCK: "1",
      // Local file storage in a temporary folder, never .data/student-images.
      IMAGE_STORAGE: "local",
      IMAGE_STORAGE_DIR: E2E_IMAGE_DIR,
      RESOURCE_STORAGE: "local",
      RESOURCE_STORAGE_DIR: E2E_RESOURCE_DIR,
      ANTHROPIC_API_KEY: "e2e-placeholder-not-a-key",
      OPENAI_API_KEY: "e2e-placeholder-not-a-key",
      RESEND_API_KEY: "",
      APP_NAME: "Sınıf Platformu (E2E)",
    },
  },
});
