import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoomAppearanceStorage } from "../src/home/roomAppearanceStorage.ts";
import { plazaAppearanceDraft, previewRoomArtwork, writesRoomArtwork } from "../src/home/roomAppearanceDraft.ts";
import { ORIGINAL_DECOR, SIMPLE_DECOR } from "../src/home/roomLayout.ts";

test("a failed appearance commit keeps the legacy layout and both installed slots intact", async () => {
  const saved = new Map([
    ["home:a:room:layout", "layout before"],
    ["home:a:room:local-art", "original artwork record"],
    ["home:b:room:layout", "other home layout"],
  ]);
  let fail = true;
  let commits = 0;
  const storage = createRoomAppearanceStorage({
    async getItem(key) { return saved.get(key) ?? null; },
    async setItem(key, value) {
      commits++;
      if (fail) throw new Error("storage unavailable");
      saved.set(key, value);
    },
  });

  const prefix = "home:a:room";
  await assert.rejects(storage.save(prefix, { layout: "next layout", artwork: "two restored slots" }));
  assert.deepEqual(await storage.read(prefix), { layout: "layout before", artwork: "original artwork record" });
  fail = false;
  await storage.save(prefix, { layout: "next layout", artwork: "two restored slots" });
  assert.equal(commits, 2);
  assert.deepEqual(await storage.read(prefix), { layout: "next layout", artwork: "two restored slots" });
  assert.deepEqual(await storage.read("home:b:room"), { layout: "other home layout", artwork: null });
  assert.equal(saved.get(prefix + ":layout"), "layout before");
});

test("overlapping layout and artwork saves preserve both fields within the same home", async () => {
  const saved = new Map<string, string>();
  const storage = createRoomAppearanceStorage({
    async getItem(key) { return saved.get(key) ?? null; },
    async setItem(key, value) { saved.set(key, value); },
  });
  await Promise.all([storage.save("home:room", { artwork: "installed" }), storage.save("home:room", { layout: "new layout" })]);
  assert.deepEqual(await storage.read("home:room"), { layout: "new layout", artwork: "installed" });
});

test("wide and single-slot presets preserve unselected art and can restore either default", () => {
  const base = { slot_window: "custom window", slot_rug: "custom rug" };
  const mask = { window: true, rug: true, wallArt: true };
  const restoreWindow = plazaAppearanceDraft({ slotWindow: null }, mask, ORIGINAL_DECOR);
  assert.deepEqual(restoreWindow.artwork, { slot_window: null });
  assert.deepEqual(previewRoomArtwork(base, restoreWindow.artwork), { slot_rug: "custom rug" });
  const restoreRug = plazaAppearanceDraft({ slotRug: null }, mask, SIMPLE_DECOR);
  assert.equal(restoreRug.decor.rug, true);
  assert.deepEqual(previewRoomArtwork(base, restoreRug.artwork), { slot_window: "custom window" });
  const restoreBoth = plazaAppearanceDraft({ slotWindow: null, slotRug: null }, mask, ORIGINAL_DECOR);
  assert.deepEqual(previewRoomArtwork(base, restoreBoth.artwork), {});
  const onlyWindow = plazaAppearanceDraft({ slotWindow: 1, slotRug: 2 }, { ...mask, rug: false }, SIMPLE_DECOR);
  assert.deepEqual(onlyWindow, { decor: SIMPLE_DECOR, artwork: { slot_window: 1 } });
  assert.deepEqual(previewRoomArtwork(base, onlyWindow.artwork), { slot_window: 1, slot_rug: "custom rug" });
});

test("going back to the built-in window and rug writes a picture only where another one is installed", () => {
  const builtIn = { slot_window: null, slot_rug: null };
  assert.equal(writesRoomArtwork(builtIn, undefined), false);
  assert.equal(writesRoomArtwork(builtIn, {}), false);
  assert.equal(writesRoomArtwork({ slot_window: undefined }, { slot_window: "roomskin-a-b.png" }), false);
  assert.equal(writesRoomArtwork(builtIn, { slot_rug: "roomskin-a-b.png" }), true);
  assert.equal(writesRoomArtwork({ slot_window: 7 }, {}), true);
  // Nobody can say what an unreadable record holds.
  assert.equal(writesRoomArtwork(builtIn, {}, true), true);
  assert.equal(writesRoomArtwork({}, {}, true), false);
});

test("the work library round-trips saved official IDs and isolates owner keys", async () => {
  const { plazaWorkLibraryKey, readPlazaWorkLibrary, togglePlazaWork } = await import("../src/community/plazaWorkLibrary.ts");
  assert.notEqual(plazaWorkLibraryKey("user:home"), plazaWorkLibraryKey("user%3Ahome"));
  const empty = readPlazaWorkLibrary(null);
  const saved = togglePlazaWork(empty, "official-moon");
  assert.deepEqual([...empty], []);
  const restored = readPlazaWorkLibrary(JSON.stringify([...saved]));
  assert.ok(restored.has("official-moon"));
  assert.equal(togglePlazaWork(restored, "official-moon").size, 0);
  assert.throws(() => readPlazaWorkLibrary('["../external"]'));
});
