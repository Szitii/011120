import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ChatClaim } from "../src/chat/port.ts";
import { agentMessages } from "../src/chat/prompt.ts";
import { readCompletion } from "../src/connections/completion.ts";

const connectors = fileURLToPath(new URL("../../connectors/", import.meta.url));

it("the local connector carries the platform's safety rules as they are", async () => {
  // (Plain JavaScript without types: imported by a path tsc does not follow.)
  const { copies, target } = await import(join(connectors, "copy-platform.mjs")) as { copies: () => Map<string, string>; target: string };
  const wanted = copies();
  assert.ok(wanted.has("chat/safety.mjs"));
  const files = readdirSync(target, { recursive: true, encoding: "utf8" }).filter(name => statSync(join(target, name)).isFile()).map(name => name.replaceAll("\\", "/"));
  assert.deepEqual(files.sort(), [...wanted.keys()].sort(), "run: node connectors/copy-platform.mjs");
  for (const [name, text] of wanted) assert.ok(readFileSync(join(target, name), "utf8") === text, `${name} is not the same as its original. Run: node connectors/copy-platform.mjs`);
});

it("the local connector needs nothing outside its folder", () => {
  const folder = join(connectors, "openclaw");
  const { files, dependencies } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { files: string[]; dependencies?: object };
  assert.equal(dependencies, undefined);
  for (const name of ["connect.mjs", "isolation.mjs"]) {
    const local = [...readFileSync(join(folder, name), "utf8").matchAll(/\bfrom "([^"]+)"/g)].map(found => found[1]!).filter(from => !from.startsWith("node:"));
    for (const from of local) {
      assert.match(from, /^\.\/(?!.*\.\.)/, `${name} imports ${from}`);
      assert.ok(existsSync(join(folder, from)) && files.includes(from.slice(2).split("/")[0]!), `${from} is packed`);
    }
  }
});

it("the example of an own HTTPS service is asked and read the way a connected Companion is", async () => {
  const { service } = await import(join(connectors, "https-example/server.mjs")) as { service: (token: string) => Server };
  const server = service("example-token-0123456789");
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const at = "2026-12-20T08:00:00Z", said = { action: null, mentions: [], voice: false, sentAt: at };
    const turn = { chatId: "c", replyId: "r", claimId: "l", replyTo: "OWNER", optional: false, direct: true, timeZone: "Asia/Shanghai", members: [],
      companion: { companionId: "a", displayName: "小满", identity: {}, settings: { groupActivity: "NORMAL", voice: null } },
      history: [{ ...said, companionId: null, body: "早" }, { ...said, companionId: "a", body: "早呀" }, { ...said, companionId: null, body: "还记得我吗" }] } as unknown as ChatClaim;
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/completions`, { method: "POST",
      headers: { authorization: "Bearer example-token-0123456789", "content-type": "application/json" }, body: JSON.stringify({ messages: agentMessages(turn), max_tokens: 2000, stream: false }) });
    assert.equal(response.status, 200);
    const result = readCompletion(await response.json());
    assert.deepEqual([result.text, result.refused, result.cutOff], ["收到：还记得我吗", false, false]);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
