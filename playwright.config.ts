import { defineConfig } from "@playwright/test";

const uiDataRoot = `/tmp/scout-playwright-${process.pid}`;

export default defineConfig({
  testDir: "tests/ui",
  fullyParallel: false,
  use: {
    baseURL: "http://127.0.0.1:4173",
    channel: "chrome",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run dev -- --port 4173 --data-root ${uiDataRoot} --assistant-fixture`,
    url: "http://127.0.0.1:4173/health",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
