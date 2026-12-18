import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSlotSkinManifest, type PrivateRoomLayoutSave } from "../src/home/roomManifest.ts";
import {
  assertNoNumericRuntimeAssetLeak,
  collectUnreferencedDigests,
  recoverPrivateRoomLayout,
  resolveSlotAsset,
  restoreSingleSlot,
  type LocalAssetFileRecord,
} from "../src/home/roomAssetResolver.ts";

const WIN_SHA = "1111111111111111111111111111111111111111111111111111111111111111";
const RUG_SHA = "2222222222222222222222222222222222222222222222222222222222222222";

const windowSkin = validateSlotSkinManifest({
  schemaVersion: 1,
  workId: "rain-window",
  revision: 1,
  kind: "slotSkin",
  template: "pixel.window.v1",
  requires: ["room.fixed.v1"],
  target: "slot_window",
  files: [{
    role: "main",
    fileId: "win-1",
    mime: "image/png",
    width: 440,
    height: 274,
    bytes: 4096,
    sha256: WIN_SHA,
  }],
  permissions: [],
});

const rugSkin = validateSlotSkinManifest({
  schemaVersion: 1,
  workId: "check-rug",
  revision: 2,
  kind: "slotSkin",
  template: "pixel.rug.v1",
  requires: ["room.fixed.v1"],
  target: "slot_rug",
  files: [{
    role: "main",
    fileId: "rug-2",
    mime: "image/png",
    width: 460,
    height: 346,
    bytes: 8192,
    sha256: RUG_SHA,
  }],
  permissions: [],
});

const validFiles = new Map<string, LocalAssetFileRecord>([
  [WIN_SHA, { uri: "file:///sandbox/assets/win-sha.png", bytes: 4096, sha256: WIN_SHA }],
  [RUG_SHA, { uri: "file:///sandbox/assets/rug-sha.png", bytes: 8192, sha256: RUG_SHA }],
]);

test("T2/T3 正常本地文件解析区分内置与本地文件，单件还原不影响其他槽位", () => {
  const active: PrivateRoomLayoutSave = {
    saveVersion: 1,
    layoutId: "layout-1",
    layoutRevision: 3,
    roomTemplateId: "pixel.fixed.v1",
    slots: {
      slot_window: { workId: "rain-window", revision: 1 },
      slot_rug: { workId: "check-rug", revision: 2 },
    },
  };
  assertNoNumericRuntimeAssetLeak(active);

  const recovered = recoverPrivateRoomLayout(active, undefined, {
    manifests: [windowSkin, rugSkin],
    localFiles: validFiles,
  });
  assert.equal(recovered.source, "active");
  assert.equal(recovered.resolved.slot_window.kind, "localFile");
  assert.equal(recovered.resolved.slot_rug.kind, "localFile");

  const restoredWin = restoreSingleSlot(active, "slot_window");
  assert.equal(restoredWin.layoutRevision, 4);
  assert.equal(restoredWin.slots.slot_window, undefined);
  assert.deepEqual(restoredWin.slots.slot_rug, { workId: "check-rug", revision: 2 });
});

test("T2/T3 损坏摘要、路径越界、安全撤回时回退上一代或内置默认并保留修复目标", () => {
  const active: PrivateRoomLayoutSave = {
    saveVersion: 1,
    layoutId: "layout-1",
    layoutRevision: 4,
    roomTemplateId: "pixel.fixed.v1",
    slots: {
      slot_window: { workId: "rain-window", revision: 1 },
    },
  };
  const previous: PrivateRoomLayoutSave = {
    saveVersion: 1,
    layoutId: "layout-1",
    layoutRevision: 3,
    roomTemplateId: "pixel.fixed.v1",
    slots: {
      slot_rug: { workId: "check-rug", revision: 2 },
    },
  };

  // Corrupted file / traversal URI
  const badFiles = new Map<string, LocalAssetFileRecord>([
    [WIN_SHA, { uri: "file:///sandbox/../evil.png", bytes: 4096, sha256: WIN_SHA }],
    [RUG_SHA, { uri: "file:///sandbox/assets/rug-sha.png", bytes: 8192, sha256: RUG_SHA }],
  ]);
  const fallbackPrev = recoverPrivateRoomLayout(active, previous, {
    manifests: [windowSkin, rugSkin],
    localFiles: badFiles,
  });
  assert.equal(fallbackPrev.source, "previous");
  assert.equal(fallbackPrev.issues[0]?.code, "DIGEST_MISMATCH");
  assert.deepEqual(fallbackPrev.recoveryTarget, active);
  assert.equal(fallbackPrev.resolved.slot_rug.kind, "localFile");

  // Revoked work must immediately fall back to built-in default
  const revokedRes = resolveSlotAsset("slot_window", { workId: "rain-window", revision: 1 }, {
    manifests: [windowSkin],
    localFiles: validFiles,
    revoked: [{ workId: "rain-window", revision: 1 }],
  });
  assert.equal(revokedRes.asset.kind, "builtin");
  assert.equal(revokedRes.issue?.code, "REVOKED");
});

test("T2/T3 引用检查保护活动、上一代和其他小家正在使用的缓存文件不被清理", () => {
  const layoutA: PrivateRoomLayoutSave = {
    saveVersion: 1,
    layoutId: "a",
    layoutRevision: 1,
    roomTemplateId: "pixel.fixed.v1",
    slots: { slot_window: { workId: "rain-window", revision: 1 } },
  };
  const layoutB: PrivateRoomLayoutSave = {
    saveVersion: 1,
    layoutId: "b",
    layoutRevision: 1,
    roomTemplateId: "pixel.fixed.v1",
    slots: { slot_rug: { workId: "check-rug", revision: 2 } },
  };
  const orphanSha = "3333333333333333333333333333333333333333333333333333333333333333";
  const removable = collectUnreferencedDigests(
    [layoutA, layoutB],
    [windowSkin, rugSkin],
    [WIN_SHA, RUG_SHA, orphanSha],
  );
  assert.deepEqual(removable, [orphanSha]);
});
