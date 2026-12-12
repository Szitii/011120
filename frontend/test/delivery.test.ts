import assert from "node:assert/strict";
import test from "node:test";
import { delivery, type Payload } from "../src/chat/delivery.ts";

test("所有投递在等待网络前出现，迟到回包不能替换下一次投递", () => {
  const payloads: Payload[] = [
    { kind: "message", text: "文字", previews: [] },
    { kind: "message", text: "", previews: ["local"] },
    { kind: "voice", durationMs: 1300 }, { kind: "favorite" },
  ];
  for (const payload of payloads) {
    const sending = delivery({ phase: "idle" }, { phase: "sending", key: "new", payload });
    assert.equal(sending.phase, "sending");
    assert.equal(delivery(sending, { phase: "failed", key: "old" }), sending);
    const sent = delivery(sending, { phase: "sent", key: "new" });
    assert.equal(sent.phase, "sent");
    assert.equal(delivery(sent, { phase: "failed", key: "new" }), sent);
  }
});
