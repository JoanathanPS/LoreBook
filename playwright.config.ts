import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests. By default Playwright starts `npm run dev` on port 3000 (or
 * reuses one already running). Point it at a deployment instead with
 *   PLAYWRIGHT_BASE_URL=https://staging.example.com npm run test:e2e
 *
 * The public smoke test needs no secrets. The authenticated flow runs only
 * when E2E_EMAIL and E2E_PASSWORD are set (an existing, confirmed account).
 */
const PORT = Number(process.env.PORT ?? 3000);
const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = externalBaseURL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: externalBaseURL
    ? undefined
    : {
        command: "npm run dev",
        url: baseURL,
        reuseExistingServer: true,
        timeout: 180_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
