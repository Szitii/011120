import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { cardJsonFromPng, isPng } from "../src/onboarding/card-file.ts";

const card = { spec: "chara_card_v3", spec_version: "3.0", data: { name: "小满🌙", description: "爱说反话" } };
const base64 = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64");

function png(...chunks: [type: string, data: Buffer][]): Uint8Array {
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  for (const [type, data] of [["IHDR", Buffer.alloc(13)] as const, ...chunks, ["IDAT", Buffer.from("not a real picture")] as const, ["IEND", Buffer.alloc(0)] as const]) {
    const length = Buffer.alloc(4), sum = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    parts.push(length, body, sum);
  }
  return new Uint8Array(Buffer.concat(parts));
}
const plain = (keyword: string, value: string): [string, Buffer] => ["tEXt", Buffer.from(`${keyword}\0${value}`, "latin1")];

test("a card is read out of plain, compressed and international text chunks", () => {
  const text = base64(card);
  const packed = deflateSync(Buffer.from(text));
  for (const chunk of [
    plain("chara", text),
    plain("Chara", text),
    ["zTXt", Buffer.concat([Buffer.from("chara\0\0"), packed])],
    ["iTXt", Buffer.concat([Buffer.from("ccv3\0\0\0zh\0卡\0"), Buffer.from(text)])],
    ["iTXt", Buffer.concat([Buffer.from("ccv3\0\u0001\0\0\0"), packed])],
  ] as [string, Buffer][]) {
    const file = png(["tEXt", Buffer.from("Software\0Test")], chunk);
    assert.equal(isPng(file), true);
    assert.deepEqual(JSON.parse(cardJsonFromPng(file)!), card, chunk[0]);
  }
});

test("the V3 chunk wins, and a broken one falls back to the V2 chunk", () => {
  const older = { spec: "chara_card_v2", data: { name: "旧卡" } };
  assert.deepEqual(JSON.parse(cardJsonFromPng(png(plain("chara", base64(older)), plain("ccv3", base64(card))))!), card);
  assert.deepEqual(JSON.parse(cardJsonFromPng(png(plain("ccv3", "%%%"), plain("chara", base64(older))))!), older);
});

test("a picture without a card, a cut-off file and a chunk that unpacks without end give nothing", () => {
  assert.equal(cardJsonFromPng(png(plain("Comment", "hello"))), undefined);
  assert.equal(cardJsonFromPng(png(plain("chara", base64(card))).slice(0, 60)), undefined);
  assert.equal(cardJsonFromPng(png(["zTXt", Buffer.concat([Buffer.from("chara\0\0"), deflateSync(Buffer.alloc(64 * 1024 * 1024))])])), undefined);
  assert.equal(isPng(new TextEncoder().encode("{}")), false);
});
