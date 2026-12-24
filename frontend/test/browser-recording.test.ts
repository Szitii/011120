import { test } from "node:test";
import assert from "node:assert/strict";
import { browserRecording, readBrowserRecording } from "../src/chat/recording.ts";

test("浏览器录音只用服务器听得懂的格式，都不支持时只能打字", () => {
  assert.deepEqual(browserRecording(() => true), { mimeType: "audio/mp4;codecs=mp4a.40.2", mime: "audio/mp4" });
  assert.deepEqual(browserRecording(type => type === "audio/mp4"), { mimeType: "audio/mp4", mime: "audio/mp4" });
  assert.deepEqual(browserRecording(type => type.startsWith("audio/ogg")), { mimeType: "audio/ogg;codecs=opus", mime: "audio/ogg" });
  assert.equal(browserRecording(() => false), undefined);
  assert.equal(browserRecording(), undefined);
});

test("录音原样转成 base64，空的和超长的不发", async () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, at) => at % 256);
  const url = (body: Uint8Array) => URL.createObjectURL(new Blob([Uint8Array.from(body)]));
  assert.deepEqual(new Uint8Array(Buffer.from((await readBrowserRecording(url(bytes), 70_000))!, "base64")), bytes);
  assert.equal(await readBrowserRecording(url(bytes), 69_999), undefined);
  assert.equal(await readBrowserRecording(url(new Uint8Array()), 10), undefined);
});
