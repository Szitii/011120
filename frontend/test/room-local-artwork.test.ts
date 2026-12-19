import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkRoomLocalPng, parseLocalArtworkIndex, parseRoomArtworkRecord, RoomLocalPngError, unusedRoomArtworkFiles } from "../src/home/roomLocalArtwork.ts";
import { MAX_SLOT_SKIN_BYTES } from "../src/home/roomManifest.ts";

const image = (slot: "window" | "rug") =>
  readFileSync(new URL(`../assets/room_v2/slot_${slot}.png`, import.meta.url));

test("room artwork accepts each packaged PNG only for its own template", () => {
  checkRoomLocalPng("slot_window", image("window"));
  checkRoomLocalPng("slot_rug", image("rug"));
  assert.throws(() => checkRoomLocalPng("slot_window", image("rug")), /440 × 274/);
  assert.throws(() => checkRoomLocalPng("slot_rug", image("window")), /460 × 346/);
});

test("room artwork rejects non-PNG, invalid size, non-alpha, incomplete and animated input", () => {
  const window = image("window");
  const rgb = Buffer.from(window);
  rgb[25] = 2;
  const animationChunk = Buffer.alloc(12);
  animationChunk.write("acTL", 4);
  const animated = Buffer.concat([window.subarray(0, 33), animationChunk, window.subarray(33)]);
  assert.throws(() => checkRoomLocalPng("slot_window", Buffer.alloc(48)), RoomLocalPngError);
  assert.throws(() => checkRoomLocalPng("slot_window", Buffer.alloc(MAX_SLOT_SKIN_BYTES + 1)), /2 MiB/);
  assert.throws(() => checkRoomLocalPng("slot_window", rgb), /RGBA/);
  assert.throws(() => checkRoomLocalPng("slot_window", window.subarray(0, -1)), /不完整/);
  assert.throws(() => checkRoomLocalPng("slot_window", animated), /静态 PNG/);
});

test("room artwork index only restores versioned private filenames for supported slots", () => {
  const encode = (slots: Record<string, unknown>, v = 1) => JSON.stringify({ v, slots });
  const filename = "roomskin-abc-123.png";
  assert.deepEqual(parseLocalArtworkIndex(null), {});
  assert.deepEqual(parseLocalArtworkIndex(encode({ slot_window: filename, extra: filename })), { slot_window: filename });
  for (const unsafe of ["../other.png", "file:///tmp/out.png", "https://example.com/a.png", "roomskin-abc-123.jpg"]) {
    assert.throws(() => parseLocalArtworkIndex(encode({ slot_window: unsafe })), /记录无效/);
  }
  assert.throws(() => parseLocalArtworkIndex(encode({ slot_rug: filename }, 2)), /版本不兼容/);
});

test("old trial records remain drafts and installed files survive draft changes", () => {
  const installed = "roomskin-abc-123.png";
  const draft = "roomskin-def-456.png";
  const original = parseRoomArtworkRecord(JSON.stringify({ v: 1, slots: { slot_window: installed } }));
  assert.deepEqual(original.installed, {});
  const applied = { ...original, installed: { slot_window: installed } };
  const draftChanged = { ...applied, slots: { slot_window: draft } };
  assert.deepEqual(unusedRoomArtworkFiles(applied, draftChanged), []);
  const restored = { ...draftChanged, installed: {} };
  assert.deepEqual(unusedRoomArtworkFiles(draftChanged, restored), [installed]);
  assert.throws(() => parseRoomArtworkRecord(JSON.stringify({ v: 1, slots: {}, installed: {
    slot_window: "../outside.png",
  } })), /记录无效/);
});

test("official samples pass the same PNG validator as user imports", () => {
  for (const [slot, name] of [["slot_window", "moon-window"], ["slot_window", "morning-window"],
    ["slot_rug", "woven-rug"]] as const) {
    checkRoomLocalPng(slot, readFileSync(new URL(`../assets/room_samples/${name}.png`, import.meta.url)));
  }
});
