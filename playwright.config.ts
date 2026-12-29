import { defineConfig } from "@playwright/test";

const isCI = Boolean(process.env.CI);
const port = 3100;

// Runs against the production build, so run `npm run build` first.
export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: isCI,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    // Local runs use the Edge that ships with Windows, so no browser download is needed.
    channel: isCI ? undefined : "msedge",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { viewport: { width: 360, height: 740 } } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `npm run start -- --port ${port}`,
    url: `http://localhost:${port}`,
    // The local test database, which must be running.
    env: { SUPABASE_URL: "http://127.0.0.1:54321" },
    reuseExistingServer: false,
  },
});
