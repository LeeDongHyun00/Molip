import { defineConfig } from "@playwright/test";

import {
  PUBLISHABLE_KEY,
  SUPABASE_URL,
  TIME_ZONE,
} from "./tests/e2e/support/backend.mjs";

// The preview server runs with --strictPort, so two suites on one machine (for
// example in separate worktrees) collide unless one picks another port.
const PORT = Number(process.env.BROWSER_TEST_PORT || 4319);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("BROWSER_TEST_PORT must be a TCP port number.");
}
const BASE_URL = `http://127.0.0.1:${PORT}`;
// Kept apart from dist/ so a browser run never replaces a deployable build.
const BUILD_DIRECTORY = "dist-browser-tests";
// For machines that bring their own Chromium instead of `playwright install`.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.mjs",
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  timeout: 30_000,
  use: {
    baseURL: BASE_URL,
    locale: "ko-KR",
    timezoneId: TIME_ZONE,
    screenshot: "only-on-failure",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "phone",
      use: {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  // The production bundle is built against a host that cannot resolve, and
  // these variables win over any local .env file, so the tests cannot talk to
  // a real project even on a developer machine.
  webServer: {
    command: [
      `vite build --outDir ${BUILD_DIRECTORY}`,
      `vite preview --outDir ${BUILD_DIRECTORY} --host 127.0.0.1 --port ${PORT} --strictPort`,
    ].join(" && "),
    url: BASE_URL,
    env: {
      VITE_SUPABASE_URL: SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      VITE_GOOGLE_CLIENT_ID: "",
      VITE_SENTRY_DSN: "",
      VITE_ERROR_REPORT_URL: "",
    },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
