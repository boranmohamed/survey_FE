import { defineConfig, devices } from "@playwright/test";

/**
 * E2E against the real surveyFE + Khawarizmi local_file backend.
 * Defaults assume FE :5001 and BE :8001 (see client/.env for planner URL).
 */
const FRONTEND_ORIGIN = process.env.E2E_FRONTEND_ORIGIN || "http://localhost:5001";
const BACKEND_ORIGIN = process.env.E2E_BACKEND_ORIGIN || "http://localhost:8001";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 1,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/artifacts/html-report" }]],
  use: {
    baseURL: FRONTEND_ORIGIN,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  metadata: {
    backendOrigin: BACKEND_ORIGIN,
    frontendOrigin: FRONTEND_ORIGIN,
    apiBase: `${BACKEND_ORIGIN}/api/upsert-survey`,
  },
});
