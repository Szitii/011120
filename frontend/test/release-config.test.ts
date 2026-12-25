import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

test("Expo release config rejects a development token and non-real builds", () => {
  const check = (nodeEnv: "development" | "production", mode: string, token?: string, easBuild = "false") => {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: nodeEnv, EXPO_PUBLIC_DATA_MODE: mode, EAS_BUILD: easBuild };
    delete env.EXPO_PUBLIC_OWNER_BEARER_TOKEN;
    if (token !== undefined) env.EXPO_PUBLIC_OWNER_BEARER_TOKEN = token;
    return spawnSync(process.execPath, ["--input-type=module", "-e",
      'import config from "./app.config.ts"; config({ config: {} });'], { env, encoding: "utf8" });
  };

  assert.match(check("production", "real", "release-test-token").stderr, /Remove EXPO_PUBLIC_OWNER_BEARER_TOKEN/);
  assert.match(check("development", "real", "release-test-token", "true").stderr, /Remove EXPO_PUBLIC_OWNER_BEARER_TOKEN/);
  assert.match(check("production", "mock").stderr, /require EXPO_PUBLIC_DATA_MODE=real/);
  assert.equal(check("production", "real").status, 0);
  assert.equal(check("development", "dev", "release-test-token").status, 0);
});

test("R5 native build preflight validates public endpoints and retains platform settings", () => {
  const check = (values: Record<string, string>) => spawnSync(process.execPath, ["--input-type=module", "-e", `
    import config from "./app.config.ts";
    const result = config({config:{android:{blockedPermissions:["keep"]},extra:{other:1}}});
    if (result.android.blockedPermissions[0] !== "keep" || result.extra.other !== 1 ||
        result.extra.eas.projectId !== process.env.EAS_PROJECT_ID ||
        result.ios.bundleIdentifier !== process.env.IOS_BUNDLE_IDENTIFIER) process.exit(2);
  `], { env: {
    NODE_ENV: "production", RELEASE_PREFLIGHT: "1", IOS_BUNDLE_IDENTIFIER: "org.example.test", ANDROID_PACKAGE: "org.example.test",
    EAS_PROJECT_ID: "12345678-1234-1234-1234-123456789abc",
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic", EXPO_PUBLIC_SUPABASE_URL: "https://auth.example.org",
    EXPO_PUBLIC_API_BASE_URL: "https://api.example.org", ...values,
  }, encoding: "utf8" });
  assert.equal(check({}).status, 0);
  for (const [key, value] of Object.entries({
    IOS_BUNDLE_IDENTIFIER: "", ANDROID_PACKAGE: "invalid", EAS_PROJECT_ID: "invalid",
    EXPO_PUBLIC_API_BASE_URL: "http://localhost", EXPO_PUBLIC_SUPABASE_URL: "https://example.org/?x=1",
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "", EXPO_PUBLIC_DATA_MODE: "mock",
  })) assert.match(check({ [key]: value }).stderr, new RegExp(key));
});

test("网页版构建只核对地址，不要求商店标识", () => {
  const check = (values: Record<string, string>) => spawnSync(process.execPath, ["--input-type=module", "-e",
    'import config from "./app.config.ts"; config({ config: {} });'], { env: {
    NODE_ENV: "production", WEB_RELEASE: "1", EXPO_PUBLIC_DATA_MODE: "real", EXPO_PUBLIC_API_BASE_URL: "https://api.example.org",
    EXPO_PUBLIC_SUPABASE_URL: "https://auth.example.org", EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic", ...values,
  }, encoding: "utf8" });
  assert.equal(check({}).status, 0);
  for (const [key, value] of Object.entries({ EXPO_PUBLIC_API_BASE_URL: "http://api.example.org", EXPO_PUBLIC_SUPABASE_URL: "",
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" })) assert.match(check({ [key]: value }).stderr, new RegExp(key));
});

test("网页版放到 iPhone 桌面时，建议的名字是写好的：%WEB_TITLE% 只有第一处会被换掉", () => {
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.equal(page.split("%WEB_TITLE%").length, 2);
  assert.match(page, /<title>%WEB_TITLE%<\/title>/);
  assert.match(page, /name="apple-mobile-web-app-title" content="家机社区"/);
});

test("安卓要了准时响铃的权限；另一种只给闹钟类 App 的不要", () => {
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.deepEqual(expo.android.permissions, ["android.permission.SCHEDULE_EXACT_ALARM"]);
});

test("版本号只写在 app.json，名字和权限说明不混用别的叫法", () => {
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.match(expo.version, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version, undefined);
  assert.equal(expo.name, "家机社区");
  assert.doesNotMatch(JSON.stringify(expo.plugins), /Companion World|\$\(PRODUCT_NAME\)/);
  for (const file of [expo.icon, expo.android.adaptiveIcon.foregroundImage, expo.android.adaptiveIcon.monochromeImage]) {
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
});
