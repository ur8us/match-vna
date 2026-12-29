import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.js",
  fullyParallel: true,
  workers: 3,
  retries: 0,
  timeout: 30000,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4180", screenshot: "only-on-failure" },
  webServer: {
    command: "npm start",
    url: "http://127.0.0.1:4180",
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
