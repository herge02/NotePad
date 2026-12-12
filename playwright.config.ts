import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3186";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  use: {
    baseURL,
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
    browserName: process.env.PW_BROWSER === "webkit" ? "webkit" : "chromium",
    channel: process.env.PW_CHANNEL || undefined,
  },
  webServer: {
    command: "node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3186",
    url: baseURL,
    reuseExistingServer: false,
  },
});
