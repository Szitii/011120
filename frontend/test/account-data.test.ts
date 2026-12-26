import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { holdsMedia, isDraftPicture, isPrivateCacheEntry, keysToErase, leavesOwned, mediaPathsOf } from "../src/auth/account-data.ts";
import { offlineKey } from "../src/chat/offline.ts";
import { outboxStorageKey } from "../src/chat/outboxPersistence.ts";
import { favoriteEmojiStorageKey } from "../src/chat/favorite-emoji-index.ts";
import { homeStorageKey } from "../src/home/keys.ts";
import { reminderSettingsKey } from "../src/push/reminder-plan.ts";

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const phone = ["companion:appearance:v1", "companion:appearance-dynamic:v1", "companion:text-size:v1", "companion:notification-preferences:v1",
  "companion:push-unbind-compensation:v1", "companion:usage-stretch:v1", "companion-auth-project", "someone-elses-key"];
const passing = (id: string) => [outboxStorageKey(id), `companion:outbox:v2:${id}:chat:c:k`, offlineKey(id, "chat"), offlineKey(id, "dm"),
  `companion:read-receipts:v1:${id}`, `companion:post-draft:v1:${id}:OWNER:${id}`, `companion:post-drafts:v2:${id}:OWNER:${id}`,
  `companion:local-agent-draft:v1:${id}`, `companion:import-review:v1:${id}:new`, `companion:recent-topics:v1:${id}`,
  `community:recent-search:v1:${id}`, `chat:recent-emoji:v1:${id}`, `companion:account-owner:v1:auth-${id}`, `companion:last-identity:v1:auth-${id}`, `companion:something-new:v1:${id}`];
const album = (id: string) => homeStorageKey({ ownerId: id, companionId: "c" }, "album:index");
const onlyHere = (id: string) => [album(id), homeStorageKey({ ownerId: id, companionId: "c" }, "room:appearance"), favoriteEmojiStorageKey(id),
  `companion:chat-theme:v2:${JSON.stringify([id, "chat"])}`, `companion:chat-prefs:v1:${id}`, `home:library:v1:${id}`, reminderSettingsKey(id),
  `companion:notification-preferences:v1:${id}`];
const deleted = (id: string) => [`chat:deleted:v1:${id}`, `dm:deleted:v1:${id}`];
const everything = [...phone, ...[A, B].flatMap(id => [...passing(id), ...onlyHere(id), ...deleted(id)])];

test("signing out removes what can be read of any account, and keeps what exists only here and the phone's own settings", () => {
  assert.deepEqual(new Set(keysToErase(everything, "keep", A)), new Set([...passing(A), ...passing(B)]));
  assert.deepEqual(new Set(keysToErase(everything, "keep")), new Set([...passing(A), ...passing(B)]));
});

test("choosing to delete it all adds this account's album, stickers and looks, and nobody else's", () => {
  assert.deepEqual(new Set(keysToErase(everything, "erase", A)), new Set([...passing(A), ...passing(B), ...onlyHere(A)]));
  assert.deepEqual(new Set(keysToErase(everything, "closed", A)),
    new Set([...passing(A), ...passing(B), ...onlyHere(A), ...deleted(A)]));
  // Without knowing whose they are, nothing that exists only here is touched.
  assert.deepEqual(new Set(keysToErase(everything, "closed")), new Set([...passing(A), ...passing(B)]));
});

test("without knowing whose it is, closing an account only counts as incomplete when something of somebody is still there", () => {
  const left = (keys: string[]) => keys.filter(key => !keysToErase(keys, "closed").includes(key));
  // Someone who never got past the papers: the phone's settings, the outbox of nobody, the answer to the papers.
  assert.equal(leavesOwned(left([...phone, "companion:legal-answer:v1:auth-a", ...passing(A)]), "closed"), false);
  for (const key of [...onlyHere(A), ...deleted(A)]) assert.equal(leavesOwned(left([...phone, key]), "closed"), true, key);
});

test("what was agreed to stays when signing out, so nobody is asked twice, and goes with the account", () => {
  const answer = "companion:legal-answer:v1:auth-a";
  assert.deepEqual([keysToErase([answer], "keep", A), keysToErase([answer], "erase", A), keysToErase([answer], "closed", A)], [[], [], [answer]]);
});

test("the pictures behind an album or a sticker list are found, a damaged list gives none", () => {
  const id = "12345678-1234-4234-8234-123456789abc";
  const items = [{ kind: "local_photo", localPath: "album-1.jpg" }, { kind: "chat_quote" }, null];
  assert.deepEqual(mediaPathsOf(album(A), JSON.stringify({ schemaVersion: 1, items })), ["album-1.jpg"]);
  assert.deepEqual(mediaPathsOf(favoriteEmojiStorageKey(A), JSON.stringify({ schemaVersion: 1, items: [{ id, ext: "png" }] })),
    [`chat-favorite-emoji-${id}.png`]);
  for (const key of [album(A), favoriteEmojiStorageKey(A)]) for (const raw of [null, "{", "[]"]) assert.deepEqual(mediaPathsOf(key, raw), []);
  assert.deepEqual(everything.filter(holdsMedia).sort(), [A, B].flatMap(owner => [album(owner), favoriteEmojiStorageKey(owner)]).sort());
});

test("unsent post pictures and private cache files are recognised, the album and the app's own assets are not", () => {
  assert.equal(isDraftPicture("post-community-abc.jpg"), true);
  assert.equal(isDraftPicture("album-abc.jpg"), false);
  for (const name of ["account-export-1", "photo-1.jpg", "chat-favorite-1.png", "community-1.jpg", "ImagePicker", "cw-album-share-v1", "recording-1.m4a"]) {
    assert.equal(isPrivateCacheEntry(name), true, name);
  }
  for (const name of ["ExponentAsset-1.png", "cw-preset-avatars-v1", "com.hackemist.SDImageCache"]) assert.equal(isPrivateCacheEntry(name), false, name);
});

test("every storage key the app writes starts with a prefix signing out knows", () => {
  const files = (directory: URL): URL[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(new URL(entry.name + "/", directory)) : /\.tsx?$/.test(entry.name) ? [new URL(entry.name, directory)] : []);
  const sources = [...files(new URL("../src/", import.meta.url)), new URL("../App.tsx", import.meta.url)];
  const keys = sources.flatMap(file => [...readFileSync(file, "utf8").matchAll(/["`]([a-z][a-z-]*:[a-z:-]*v\d)\b/g)].map(match => match[1]));
  assert.ok(keys.length > 20);
  for (const key of keys) assert.match(key, /^(?:companion|cw|chat|dm|community|home):/);
});
