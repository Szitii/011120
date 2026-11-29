/**
 * The product version: the one number in the root package.json, shown by /healthz, GET /v0/features
 * and the admin console. It goes up by one batch (0.x.0) or one fix (0.x.y) before each deploy;
 * the deploy script tags the commit `v<version>` and refuses to reuse a tag for another commit.
 */
import { readFileSync } from "node:fs";

export const VERSION: string = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * The oldest App version the server still serves well (env MIN_APP_VERSION, like "0.3.0"); unset: none.
 * Only told to the App (GET /v0/features), which may ask an older App to update. Nothing is refused.
 */
export function minAppVersion(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const value = env.MIN_APP_VERSION?.trim();
  return value !== undefined && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value) ? value : undefined;
}
