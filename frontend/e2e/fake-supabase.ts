import type { Page } from "@playwright/test";
import { SUPABASE } from "./addresses.ts";

export const ACCOUNT = { email: "someone@example.org", password: "correct horse" };
/** The dev API's own key (backend/src/dev/mobile-http-server.ts), handed out here as if Supabase had signed it. */
export const ACCESS_TOKEN = "companion-social-stage1-owner";

/** Signing in and stored pictures, as the app asks Supabase for them. */
export async function fakeSupabase(page: Page) {
  const pictures = new Map<string, { body: Buffer; contentType: string }>();
  const user = { id: "00000000-0000-0000-0000-0000000000a1", aud: "authenticated", email: ACCOUNT.email,
    app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" };
  await page.route(`${SUPABASE}/**`, async route => {
    const request = route.request(), url = new URL(request.url());
    const json = (status: number, body: unknown) => route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*" } });
    if (url.pathname === "/auth/v1/token") {
      const asked = request.postDataJSON() as { email?: string; password?: string };
      if (url.searchParams.get("grant_type") === "password" && (asked.email !== ACCOUNT.email || asked.password !== ACCOUNT.password)) {
        return json(400, { code: "invalid_credentials", message: "Invalid login credentials" });
      }
      return json(200, { access_token: ACCESS_TOKEN, refresh_token: "e2e", token_type: "bearer", expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600, user });
    }
    if (url.pathname === "/auth/v1/user" && request.method() === "PUT") return json(200, user);
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    const stored = /^\/storage\/v1\/object\/(?:authenticated\/)?media\/(.+)$/.exec(url.pathname)?.[1];
    if (stored && request.method() === "POST") {
      pictures.set(stored, { body: request.postDataBuffer() ?? Buffer.alloc(0), contentType: request.headers()["content-type"] ?? "" });
      return json(200, { Key: `media/${stored}` });
    }
    const picture = stored && request.method() === "GET" ? pictures.get(stored) : undefined;
    if (picture) return route.fulfill({ ...picture, headers: { "access-control-allow-origin": "*" } });
    return json(404, { code: "not_found", message: "Not found" });
  });
  return { pictures };
}
