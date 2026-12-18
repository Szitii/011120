import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyPresetToSelection,
  BUILTIN_PRESET_MANIFEST,
  BUILTIN_RUG_MANIFEST,
  BUILTIN_WINDOW_MANIFEST,
  combineSlotSkinsToPreset,
  diffRoomSlots,
  MAX_SLOT_SKIN_BYTES,
  RoomManifestError,
  validateRoomPresetManifest,
  validateSlotSkinManifest,
  type SlotSkinManifest,
} from "../src/home/roomManifest.ts";

const VALID_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function makeWindowSkin(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    workId: "rain-window",
    revision: 1,
    kind: "slotSkin",
    template: "pixel.window.v1",
    requires: ["room.fixed.v1"],
    target: "slot_window",
    files: [{
      role: "main",
      fileId: "img-window-001",
      mime: "image/png",
      width: 440,
      height: 274,
      bytes: 82420,
      sha256: VALID_SHA,
    }],
    permissions: [],
    ...overrides,
  };
}

function makeRugSkin(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    workId: "check-rug",
    revision: 2,
    kind: "slotSkin",
    template: "pixel.rug.v1",
    requires: ["room.fixed.v1"],
    target: "slot_rug",
    files: [{
      role: "main",
      fileId: "img-rug-002",
      mime: "image/png",
      width: 460,
      height: 346,
      bytes: 51200,
      sha256: VALID_SHA,
    }],
    permissions: [],
    ...overrides,
  };
}

test("T1 合法窗与地毯可组合，差异计算只修改目标槽位并保留未选中槽位", () => {
  const windowSkin = validateSlotSkinManifest(makeWindowSkin());
  const rugSkin = validateSlotSkinManifest(makeRugSkin());
  const preset = combineSlotSkinsToPreset("rainy-night", 1, [windowSkin, rugSkin]);

  assert.equal(preset.items.length, 2);
  assert.deepEqual(BUILTIN_PRESET_MANIFEST.items, [
    { target: "slot_window", workId: BUILTIN_WINDOW_MANIFEST.workId, revision: 1 },
    { target: "slot_rug", workId: BUILTIN_RUG_MANIFEST.workId, revision: 1 },
  ]);

  const windowOnlyPreset = validateRoomPresetManifest({
    schemaVersion: 1,
    workId: "rain-only",
    revision: 1,
    kind: "preset",
    requires: ["room.fixed.v1"],
    items: [{ target: "slot_window", workId: "rain-window", revision: 1 }],
    permissions: [],
  }, [windowSkin]);

  const initial = {
    slot_window: { workId: "builtin-window", revision: 1 },
    slot_rug: { workId: "plain-rug", revision: 1 },
  };
  const updated = applyPresetToSelection(initial, windowOnlyPreset);
  assert.deepEqual(updated.slot_rug, initial.slot_rug);
  assert.deepEqual(diffRoomSlots(initial, updated), [
    {
      slot: "slot_window",
      kind: "replaced",
      before: { workId: "builtin-window", revision: 1 },
      after: { workId: "rain-window", revision: 1 },
    },
    {
      slot: "slot_rug",
      kind: "unchanged",
      before: { workId: "plain-rug", revision: 1 },
      after: { workId: "plain-rug", revision: 1 },
    },
  ]);
});

test("T1 错尺寸、错槽位、缺版本、重复目标与权限越界均拒绝", () => {
  // Wrong dimensions
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({
      files: [{
        role: "main",
        fileId: "bad-size",
        mime: "image/png",
        width: 441,
        height: 274,
        bytes: 1024,
        sha256: VALID_SHA,
      }],
    })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INVALID_ASSET",
  );

  // Wrong slot target for template
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({ target: "slot_rug" })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INVALID_ASSET",
  );

  // Missing / unsupported version or non-positive revision
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({ schemaVersion: 2 })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INCOMPATIBLE",
  );
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({ revision: 0 })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INVALID_ASSET",
  );

  // Oversize asset & bad digest
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({
      files: [{
        role: "main",
        fileId: "too-big",
        mime: "image/png",
        width: 440,
        height: 274,
        bytes: MAX_SLOT_SKIN_BYTES + 1,
        sha256: VALID_SHA,
      }],
    })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INVALID_ASSET",
  );
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({
      files: [{
        role: "main",
        fileId: "bad-sha",
        mime: "image/png",
        width: 440,
        height: 274,
        bytes: 1024,
        sha256: "not-hex",
      }],
    })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "DIGEST_MISMATCH",
  );

  // Permission escalation
  assert.throws(
    () => validateSlotSkinManifest(makeWindowSkin({ permissions: ["chat.read"] })),
    (err: unknown) => err instanceof RoomManifestError && err.code === "LICENSE_DENIED",
  );

  // Duplicate target in preset
  const w1 = validateSlotSkinManifest(makeWindowSkin());
  const w2 = validateSlotSkinManifest(makeWindowSkin({ workId: "other-window" }));
  assert.throws(
    () => combineSlotSkinsToPreset("dup-windows", 1, [w1, w2] as SlotSkinManifest[]),
    (err: unknown) => err instanceof RoomManifestError && err.code === "INVALID_ASSET",
  );

  // Missing dependency in preset
  assert.throws(
    () => validateRoomPresetManifest({
      schemaVersion: 1,
      workId: "missing-dep",
      revision: 1,
      kind: "preset",
      requires: ["room.fixed.v1"],
      items: [{ target: "slot_window", workId: "rain-window", revision: 99 }],
      permissions: [],
    }, [w1]),
    (err: unknown) => err instanceof RoomManifestError && err.code === "DEPENDENCY_MISSING",
  );
});
