import { defineConfig, devices } from "@playwright/test";

const useExternalServer = process.env.PLAYWRIGHT_EXTERNAL_SERVER === "1";
// Staging traces could hold a real session cookie, so staging records nothing.
const recordFailures = process.env.TABLESYNC_E2E_MODE !== "remote";
// Firefox and WebKit can lose a click when the page is still scrolling smoothly
// or an element is still sliding in: the mouse goes down on the control and comes
// up beside it. The app turns both off for people who ask for reduced motion.
// Chromium keeps full motion, and the motion tests choose their own setting.
const reducedMotion = { contextOptions: { reducedMotion: "reduce" as const } };
const baseURL = process.env.TABLESYNC_E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  workers: 1,
  use: {
    baseURL,
    trace: recordFailures ? "retain-on-failure" : "on-first-retry",
    screenshot: recordFailures ? "only-on-failure" : "off"
  },
  webServer: useExternalServer
    ? undefined
    : {
        command: "npx next dev --hostname localhost --port 3000",
        url: "http://localhost:3000",
        reuseExistingServer: true,
        gracefulShutdown: { signal: "SIGTERM", timeout: 1000 },
        timeout: 120_000
      },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] }
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"], ...reducedMotion }
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], ...reducedMotion }
    }
  ]
});
