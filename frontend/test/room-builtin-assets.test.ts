import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUILTIN_RUG_MANIFEST, BUILTIN_WINDOW_MANIFEST, validateSlotSkinManifest } from "../src/home/roomManifest.ts";

test("内置素材清单与实际打包 PNG 的尺寸、体积和摘要一致", () => {
  for (const manifest of [BUILTIN_WINDOW_MANIFEST, BUILTIN_RUG_MANIFEST]) {
    const bytes = readFileSync(new URL(`../assets/room_v2/${manifest.target}.png`, import.meta.url));
    const [file] = manifest.files;
    assert.equal(bytes.readUInt32BE(16), file.width);
    assert.equal(bytes.readUInt32BE(20), file.height);
    assert.equal(bytes.length, file.bytes);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256);
  }
});

test("素材清单拒绝模板白名单外的名称与不精确的版本编号", () => {
  assert.throws(() => validateSlotSkinManifest({ ...BUILTIN_WINDOW_MANIFEST, template: "toString" }));
  assert.throws(() => validateSlotSkinManifest({ ...BUILTIN_WINDOW_MANIFEST, revision: Number.MAX_SAFE_INTEGER + 1 }));
});
