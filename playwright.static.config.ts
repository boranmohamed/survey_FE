import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "static-deployment.spec.ts",
  workers: 1,
  timeout: 30_000,
  use: { ...devices["Desktop Chrome"], channel: "msedge", baseURL: "http://localhost:5175" },
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 5175 --strictPort",
    url: "http://localhost:5175/survey_builder/",
    reuseExistingServer: false,
  },
});
