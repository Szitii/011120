import assert from "node:assert/strict";
import { it } from "node:test";
import { Reviewer } from "../src/admin/reviewer.ts";
import { reviewerAccess } from "../src/storage/service-sign-in.ts";

const access = { url: "https://project.supabase.co", key: "sb_publishable_x", email: "review@example.test", password: "pw" };
const PATH = "00000000-0000-0000-0000-000000000091/00000000-0000-0000-0000-000000000092.webp";

function fake(answers: { signIn?: Response; picture?: () => Response } = {}) {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    if (url.includes("/auth/v1/token")) return answers.signIn?.clone() ?? Response.json({ access_token: "token-1", expires_in: 3600, user: { id: "uid-1" } });
    return answers.picture?.() ?? new Response(Buffer.from("img"), { headers: { "content-type": "image/webp" } });
  }) as typeof fetch;
  return { fetcher, asked };
}

it("signs in once as the reviewer and fetches an opened image with that sign-in", async () => {
  let now = 0;
  const { fetcher, asked } = fake();
  const reviewer = new Reviewer(access, fetcher, () => now);
  assert.equal(await reviewer.id(), "uid-1");
  const picture = await reviewer.picture(PATH);
  assert.deepEqual([picture.type, picture.bytes.toString()], ["image/webp", "img"]);
  assert.equal(asked.length, 2, "the session is kept");
  assert.equal(asked[0]!.url, "https://project.supabase.co/auth/v1/token?grant_type=password");
  assert.deepEqual(JSON.parse(String(asked[0]!.init!.body)), { email: "review@example.test", password: "pw" });
  assert.equal(asked[1]!.url, `https://project.supabase.co/storage/v1/object/authenticated/media/${PATH}`);
  assert.deepEqual(asked[1]!.init!.headers, { apikey: "sb_publishable_x", Authorization: "Bearer token-1" });
  now = 3_600_000;
  await reviewer.id();
  assert.equal(asked.length, 3, "signs in again a minute before the token runs out");
});

it("refuses what is not a post image, a failed sign-in, and an answer that is not a small image", async () => {
  await assert.rejects(new Reviewer(access, fake().fetcher).picture("avatar/x.jpg"), /not a post image/);
  await assert.rejects(new Reviewer(access, fake().fetcher).picture("chat/00000000-0000-0000-0000-000000000092.webp"), /not a post image/);
  assert.equal((await new Reviewer(access, fake().fetcher).picture("avatar/00000000-0000-0000-0000-000000000092.webp")).type, "image/webp");
  await assert.rejects(new Reviewer(access, fake({ signIn: new Response("no", { status: 400 }) }).fetcher).id(), /answered 400/);
  await assert.rejects(new Reviewer(access, fake({ signIn: Response.json({ access_token: "t" }) }).fetcher).id(), /no session/);
  await assert.rejects(new Reviewer(access, fake({ picture: () => new Response("x", { status: 403 }) }).fetcher).picture(PATH), /Storage answered 403/);
  await assert.rejects(new Reviewer(access, fake({ picture: () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }) }).fetcher).picture(PATH), /not an image/);
  await assert.rejects(new Reviewer(access, fake({ picture: () => new Response(Buffer.alloc(6 * 1024 * 1024 + 1), { headers: { "content-type": "image/png" } }) }).fetcher).picture(PATH), /too large/);
});

it("reads ADMIN_MEDIA_REVIEWER and says what is missing", () => {
  assert.deepEqual(reviewerAccess(JSON.stringify(access)), access);
  assert.throws(() => reviewerAccess(JSON.stringify({ ...access, password: "" })), /needs "password"/);
  assert.throws(() => reviewerAccess(JSON.stringify({ ...access, url: "http://project.supabase.co" })), /url must be https/);
});
