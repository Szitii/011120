import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiProblemError } from "../src/api/errors.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { avatarCrop, avatarObjectPath, MAX_AVATAR_BYTES, writeAvatar } from "../src/components/avatar-upload.ts";

const oldFile = "00000000-0000-4000-8000-000000000001.png";
const newFile = "00000000-0000-4000-8000-000000000002.jpg";
const oldAvatar = `upload:${oldFile}`;
const newAvatar = `upload:${newFile}`;
const selection = { file: newFile, bytes: new ArrayBuffer(16) };
const bucket = "/storage/v1/object/media/avatar/";
const privateBucket = "/storage/v1/object/authenticated/media/avatar/";

function adapter(bearerToken: string) {
  return new RealApiAdapter({
    baseUrl: "https://api.test", supabaseUrl: "https://storage.test", publishableKey: "fixture", bearerToken,
  });
}

test("validates avatar references and calculates a centered square crop", () => {
  assert.deepEqual(avatarCrop(1601, 800), { originX: 400, originY: 0, width: 800, height: 800 });
  assert.deepEqual(avatarCrop(800, 1600), { originX: 0, originY: 400, width: 800, height: 800 });
  assert.deepEqual(avatarCrop(512, 512), { originX: 0, originY: 0, width: 512, height: 512 });
  assert.equal(avatarObjectPath(newAvatar), `avatar/${newFile}`);
  for (const input of [null, "preset:pixel_long_hair", "upload:../foo.jpg", "upload:a.svg", "https://storage.test/avatar.png"]) {
    assert.equal(avatarObjectPath(input), undefined);
  }
});

for (const companionId of [null, "companion-id"]) {
  test(`uploads, binds, replaces and clears the ${companionId ? "Companion" : "Owner"} avatar`, async t => {
    const api = adapter("session-a");
    const bindingPath = companionId ? `/v0/companions/${companionId}/avatar` : "/v0/owner/avatar";
    const calls: string[] = [];
    let avatar: string | null = oldAvatar;
    t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const headers = new Headers(init.headers);
      assert.equal(headers.get("Authorization"), "Bearer session-a");
      calls.push(`${init.method} ${url.pathname}`);
      if (url.pathname === bindingPath) {
        avatar = JSON.parse(String(init.body)).avatar;
        return Response.json({ avatar });
      }
      assert.equal(headers.get("apikey"), "fixture");
      if (init.method === "POST") {
        assert.equal(headers.get("Content-Type"), "image/jpeg");
        assert.equal(init.body, selection.bytes);
      } else {
        assert.notEqual(`upload:${url.pathname.split("/").at(-1)}`, avatar);
      }
      return new Response(null, { status: 200 });
    });

    const storage = { uploadPostMedia: api.community.uploadPostMedia!, deletePostMedia: api.community.deletePostMedia! };
    const bind = async (value: string | null) => {
      assert.deepEqual(await api.chat.saveAvatar!(companionId, value), { avatar: value });
    };
    assert.equal(await writeAvatar({ previous: oldAvatar, bind, storage }, selection), true);
    assert.equal(avatar, newAvatar);
    assert.equal(await writeAvatar({ previous: newAvatar, bind, storage }, null), true);
    assert.equal(avatar, null);
    assert.deepEqual(calls, [
      `POST ${bucket}${newFile}`, `PUT ${bindingPath}`, `DELETE ${bucket}${oldFile}`,
      `PUT ${bindingPath}`, `DELETE ${bucket}${newFile}`,
    ]);
  });
}

test("does not bind failed uploads and a retry can preserve or replace the current avatar", async () => {
  const calls: string[] = [];
  let failUpload = true;
  let failBind = true;
  const options = {
    previous: oldAvatar,
    storage: {
      async uploadPostMedia(path: string) {
        calls.push(`upload ${path}`);
        if (failUpload) throw new Error("upload offline");
      },
      async deletePostMedia(path: string) { calls.push(`delete ${path}`); },
    },
    async bind(next: string | null) {
      calls.push(`bind ${next}`);
      if (failBind) throw new Error("bind offline");
    },
  };
  await assert.rejects(writeAvatar(options, { ...selection, bytes: new ArrayBuffer(MAX_AVATAR_BYTES + 1) }), /Invalid/);
  assert.deepEqual(calls, []);
  await assert.rejects(writeAvatar(options, selection), /upload offline/);
  assert.deepEqual(calls, [`upload avatar/${newFile}`]);
  failUpload = false;
  await assert.rejects(writeAvatar(options, selection), /bind offline/);
  assert.deepEqual(calls.slice(1), [`upload avatar/${newFile}`, `bind ${newAvatar}`, `delete avatar/${newFile}`]);
  failBind = false;
  assert.equal(await writeAvatar(options, selection), true);
  assert.deepEqual(calls.slice(4), [`upload avatar/${newFile}`, `bind ${newAvatar}`, `delete avatar/${oldFile}`]);
});

test("reports cleanup failure after a confirmed default avatar without undoing binding", async () => {
  let bound: string | null = oldAvatar;
  const cleaned = await writeAvatar({
    previous: oldAvatar,
    async bind(avatar) { bound = avatar; },
    storage: {
      async uploadPostMedia() { assert.fail("restoring the default requires no upload"); },
      async deletePostMedia() { throw new Error("offline"); },
    },
  }, null);
  assert.equal(bound, null);
  assert.equal(cleaned, false);
});

test("requires a fresh authenticated read for each account and never retries with public access", async t => {
  const requests: string[] = [];
  const path = `avatar/${newFile}`;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const url = new URL(input);
    assert.equal(url.pathname, `${privateBucket}${newFile}`);
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.equal(headers.get("apikey"), "fixture");
    const token = headers.get("Authorization") ?? "";
    requests.push(token);
    return token === "Bearer session-a"
      ? new Response(new Uint8Array([12]), { headers: { "content-type": "image/jpeg" } })
      : Response.json({ error: "not found" }, { status: 404 });
  });

  assert.equal((await adapter("session-a").community.readAvatar!(path, new AbortController().signal)).size, 1);
  await assert.rejects(adapter("session-b").community.readAvatar!(path, new AbortController().signal),
    (error: unknown) => error instanceof ApiProblemError && error.status === 404);
  await assert.rejects(adapter("session-a").community.readAvatar!("avatar/../bad.jpg", new AbortController().signal), /Invalid/);
  assert.deepEqual(requests, ["Bearer session-a", "Bearer session-b"]);
});

test("discards an authorized response that arrives after the viewer has switched", async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async () => {
    controller.abort();
    return new Response(new Uint8Array([12]), { headers: { "content-type": "image/jpeg" } });
  });
  await assert.rejects(adapter("session-a").community.readAvatar!(`avatar/${newFile}`, controller.signal), /cancelled/);
});
