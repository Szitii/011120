import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeFavoriteEmoji, encodeFavoriteEmoji, favoriteEmojiFingerprint, favoriteEmojiPath, favoriteEmojiStorageKey,
  hasFavoriteFingerprint, moveFavoritesToFront, removeFavoriteEmojiFromIndex,
  upsertFavoriteEmoji, type FavoriteEmoji,
} from "../src/chat/favorite-emoji-index.ts";

const first: FavoriteEmoji = { id: "275d3670-5d08-4cc1-b703-70e7f410aa01", ext: "png", width: 96, height: 128 };
const second: FavoriteEmoji = { id: "275d3670-5d08-4cc1-b703-70e7f410aa02", ext: "jpg", width: 240, height: 160 };

test("favorite emoji supports a versioned per-account index and relative media filenames", () => {
  assert.notEqual(favoriteEmojiStorageKey("a/b"), favoriteEmojiStorageKey("a%2Fb"));
  assert.notEqual(favoriteEmojiStorageKey("a/b"), favoriteEmojiStorageKey("a"));
  assert.match(favoriteEmojiPath(first), /^chat-favorite-emoji-[0-9a-f-]+\.png$/);
  assert.deepEqual(decodeFavoriteEmoji(null), []);
  assert.deepEqual(decodeFavoriteEmoji(encodeFavoriteEmoji([first, second])), [first, second]);
});

test("a damaged or newer index cannot be treated as an empty collection", () => {
  assert.throws(() => decodeFavoriteEmoji("{"));
  assert.throws(() => decodeFavoriteEmoji(JSON.stringify({ schemaVersion: 2, items: [first] })));
});

test("index decoding excludes unsafe paths and duplicate IDs and drops invalid dimensions", () => {
  const raw = JSON.stringify({ schemaVersion: 1, items: [
    { ...first, id: "../outside", ext: "png" },
    { ...first, ext: "../outside" },
    first,
    { ...first, ext: "jpg" },
    { ...second, width: 1.5, height: -8, path: "file:///arbitrary" },
  ] });
  assert.deepEqual(decodeFavoriteEmoji(raw), [first, { ...second, width: undefined, height: undefined }]);
});

test("adding a favorite keeps newest order and deletion leaves the other entries and input intact", () => {
  const existing = Object.freeze([first, second]);
  const updated = { ...second, width: 400 };
  const next = upsertFavoriteEmoji(existing, updated);
  assert.deepEqual(next, [updated, first]);
  assert.deepEqual(removeFavoriteEmojiFromIndex(next, new Set([second.id])), [first]);
  assert.deepEqual(removeFavoriteEmojiFromIndex(next, new Set(["unknown"])), next);
  assert.deepEqual(existing, [first, second]);
});

test("content fingerprints ignore file metadata and distinguish equal-length byte changes", () => {
  const bytes = Uint8Array.of(0xff, 0xd8, 0x12, 0x34, 0xff, 0xd9);
  const fingerprint = favoriteEmojiFingerprint(bytes);
  assert.equal(favoriteEmojiFingerprint(bytes.slice()), fingerprint);
  assert.notEqual(favoriteEmojiFingerprint(Uint8Array.of(0xff, 0xd8, 0x12, 0x35, 0xff, 0xd9)), fingerprint);
  assert.notEqual(favoriteEmojiFingerprint(bytes.slice(0, -1)), fingerprint);
  assert.equal(hasFavoriteFingerprint([first, second], fingerprint), false);
  const indexed = decodeFavoriteEmoji(encodeFavoriteEmoji([{ ...first, fingerprint }, second]));
  assert.equal(hasFavoriteFingerprint(indexed, fingerprint), true);
  assert.deepEqual(decodeFavoriteEmoji(encodeFavoriteEmoji([{ ...first, fingerprint: "invalid" }])), [first]);
});

test("batch delete and move-to-front preserve relative order and ignore unknown IDs", () => {
  const third: FavoriteEmoji = { id: "275d3670-5d08-4cc1-b703-70e7f410aa03", ext: "webp" };
  const fourth: FavoriteEmoji = { id: "275d3670-5d08-4cc1-b703-70e7f410aa04", ext: "png" };
  const original = Object.freeze([first, second, third, fourth]);
  const selected = new Set([fourth.id, second.id, "unknown"]);
  assert.deepEqual(moveFavoritesToFront(original, selected), [second, fourth, first, third]);
  assert.deepEqual(removeFavoriteEmojiFromIndex(original, selected), [first, third]);
  assert.deepEqual(moveFavoritesToFront(original, new Set()), original);
  assert.deepEqual(removeFavoriteEmojiFromIndex(original, new Set(original.map(item => item.id))), []);
});
