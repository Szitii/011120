import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import type { ImagePickerAsset } from "expo-image-picker";

// imagePrep.ts as on a phone: the native modules are played by a disk of names and sizes.
type Phone = { files: Map<string, number>; written: { format: string; compress: number }[]; size(format: string, compress: number): number };
const phone: Phone = { files: new Map(), written: [], size: () => 300_000 };
Object.assign(globalThis, { phone });
const modules: Record<string, string> = {
  "react-native": "export const Platform = { OS: 'ios' };",
  "expo-file-system": `const { files } = globalThis.phone;
    export class File { constructor(uri) { this.uri = uri; } get exists() { return files.has(this.uri); } get size() { return files.get(this.uri) ?? 0; } delete() { files.delete(this.uri); } }`,
  "expo-image-manipulator": `const phone = globalThis.phone;
    export const SaveFormat = { JPEG: "jpeg", PNG: "png", WEBP: "webp" };
    const image = { width: 1200, height: 900, release() {}, async saveAsync({ format, compress }) {
      const uri = "file:///written-" + phone.written.push({ format, compress }) + "." + format;
      phone.files.set(uri, phone.size(format, compress));
      return { uri, width: 1200, height: 900 };
    } };
    export const ImageManipulator = { manipulate: () => ({ resize() {}, release() {}, renderAsync: async () => image }) };`,
};
registerHooks({
  resolve: (name, context, next) => name in modules
    ? { url: `data:text/javascript,${encodeURIComponent(modules[name]!)}`, shortCircuit: true } : next(name, context),
});
const { preparePostImage } = await import("../src/community/imagePrep.ts");

const pick = (name: string, size: number, width = 1200) => {
  phone.files.set(`file:///${name}`, size);
  return { uri: `file:///${name}`, width, height: width * 0.75, mimeType: `image/${name.split(".")[1]!.replace("jpg", "jpeg")}` } as ImagePickerAsset;
};
beforeEach(() => { phone.files.clear(); phone.written.length = 0; phone.size = () => 300_000; });

test("选中的照片从不原样上传，小的也重新写一份", async () => {
  for (const [name, size, width] of [["small.jpg", 400_000, 1200], ["big.jpg", 3_000_000, 4032], ["small.png", 200_000, 800], ["small.webp", 90_000, 512]] as const) {
    const asset = pick(name, size, width);
    const image = await preparePostImage(asset);
    assert.match(image.previewUri, /^file:\/\/\/written-/, name);
    assert.equal(phone.files.get(asset.uri), size, `${name} itself is left alone`);
    image.revokePreview!();
    assert.equal(phone.files.has(image.previewUri), false);
  }
});

test("小的 PNG 和 WebP 保持原来的格式，透明的地方还是透明；写出来太大才换成 JPEG", async () => {
  const png = await preparePostImage(pick("sticker.png", 200_000, 800));
  assert.deepEqual([png.contentType, png.ext], ["image/png", "png"]);
  const webp = await preparePostImage(pick("sticker.webp", 90_000, 512));
  assert.deepEqual([webp.contentType, webp.ext], ["image/webp", "webp"]);

  phone.size = format => format === "png" ? 2_000_000 : 300_000;
  const photo = await preparePostImage(pick("photo.png", 900_000, 1600));
  assert.deepEqual([photo.contentType, photo.ext], ["image/jpeg", "jpg"]);
  assert.equal([...phone.files.keys()].filter(uri => uri.startsWith("file:///written") && uri.endsWith("png")).length, 1, "only the kept sticker");
});

test("怎么压都超过 1 MB 时说清楚，不留下临时文件", async () => {
  phone.size = () => 1_200_000;
  await assert.rejects(preparePostImage(pick("huge.jpg", 9_000_000, 4032)), /1 MB/);
  assert.deepEqual([...phone.files.keys()], ["file:///huge.jpg"]);
});
