import { defineConfig } from "@playwright/test";
import { API, SUPABASE, WEB } from "./e2e/addresses.ts";

/**
 * The interface, run in a real browser on the exported web version (npm run e2e, see README.md).
 * By default the API is played by e2e/fake-api.ts. With E2E_LIVE=1 the same journeys run against the
 * local dev API (npm run dev:mobile:api on port 19141), which must be up and freshly seeded.
 */
const live = process.env.E2E_LIVE === "1";
const mode = { EXPO_PUBLIC_DATA_MODE: "real", EXPO_PUBLIC_API_BASE_URL: API, EXPO_PUBLIC_SUPABASE_URL: SUPABASE, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "e2e" };

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // The live journeys share one account in one database.
  workers: live ? 1 : 3,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  metadata: { live },
  use: {
    baseURL: WEB,
    // The browser that is installed anyway, here and on GitHub's machines: nothing to download.
    channel: "chrome",
    // Sound runs on Chrome's own clock: with the speakers asleep (a Mac at night) or none at all, a recording stays empty.
    launchOptions: { args: ["--disable-audio-output"] },
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npx expo export --platform web --output-dir dist-e2e && node --experimental-strip-types web/server.ts dist-e2e",
    url: `${WEB}/healthz`,
    timeout: 180_000,
    // Not what the developer's own .env says.
    env: { ...mode, CI: "1", EXPO_NO_DOTENV: "1", EXPO_NO_TELEMETRY: "1", HOST: "127.0.0.1", PORT: new URL(WEB).port, WEB_CONNECT: `${API} ${SUPABASE}` },
  },
});
