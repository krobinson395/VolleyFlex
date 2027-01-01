import { defineConfig } from "@playwright/test";
import {
  accountsSettings,
  accountsSite,
  pickupSettings,
  pickupSite,
} from "./tests/e2e/sites";

const isCI = Boolean(process.env.CI);

const start = (site: string, env: Record<string, string>) => ({
  command: `npm run start -- --port ${new URL(site).port}`,
  url: site,
  env,
  reuseExistingServer: false,
});

// Runs against the production build, so run `npm run build` first.
export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: isCI,
  // More take as long on a computer with 14 cores, because each test then gets slower.
  workers: isCI ? undefined : 6,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: pickupSite,
    // Local runs use the Edge that ships with Windows, so no browser download is needed.
    channel: isCI ? undefined : "msedge",
    // Nothing but this computer can be reached, so that signing in stops before Google.
    launchOptions: {
      args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"],
    },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { viewport: { width: 360, height: 740 } } },
    // Only the pages that could look wrong when they are wide. The rest is the same at every size.
    { name: "desktop", grep: /@wide/, use: { viewport: { width: 1280, height: 800 } } },
  ],
  // Both use the local test database, which must be running.
  webServer: [start(pickupSite, pickupSettings), start(accountsSite, accountsSettings)],
});
