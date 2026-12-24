import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOKEN = "example-token-0123456789";

/** The example as the README starts it, on any free port. */
async function start(env = {}) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("server.mjs", import.meta.url))], { env: { PATH: process.env.PATH, COMPANION_TOKEN: TOKEN, PORT: "0", ...env }, stdio: ["ignore", "pipe", "ignore"] });
  const [line] = await once(child.stdout.setEncoding("utf8"), "data");
  const url = /http:\S+/.exec(line)[0];
  return { url, stop: async () => { child.kill(); await once(child, "close"); },
    ask: (body, { path = "", method = "POST", token = TOKEN } = {}) => fetch(path === "" ? url : new URL(path, url), { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }) };
}
const hello = { messages: [{ role: "system", content: "平台的规则" }, { role: "user", content: "早" }, { role: "assistant", content: "早呀" }, { role: "user", content: "你好" }], max_tokens: 16, stream: false };

test("answers in the format the platform reads, and only with the token", async () => {
  const server = await start();
  try {
    const answer = await server.ask(hello);
    assert.equal(answer.status, 200);
    const { choices } = await answer.json();
    assert.deepEqual(choices, [{ index: 0, message: { role: "assistant", content: "收到：你好" }, finish_reason: "stop" }]);
    for (const [status, body, how] of [[401, hello, { token: "wrong" }], [401, hello, { token: "" }], [404, hello, { path: "/v1" }], [405, hello, { method: "GET" }], [400, "{", {}], [400, {}, {}], [400, { messages: [] }, {}],
      [400, { messages: [{ role: "user" }] }, {}], [413, JSON.stringify({ messages: "x".repeat(1_100_000) }), {}]]) {
      assert.equal((await server.ask(body, how)).status, status, JSON.stringify(how));
    }
  } finally { await server.stop(); }
});

test("asks the model with the companion's own character before the platform's rules", async () => {
  const asked = [];
  let answer = { choices: [{ message: { content: "早\n昨晚睡得好吗" } }] };
  const model = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    asked.push({ url: request.url, key: request.headers.authorization, body: JSON.parse(body) });
    response.end(JSON.stringify(answer));
  });
  await new Promise(resolve => model.listen(0, "127.0.0.1", resolve));
  const server = await start({ MODEL_URL: `http://127.0.0.1:${model.address().port}/v1/`, MODEL_NAME: "fixture", MODEL_KEY: "model-key" });
  try {
    assert.equal((await (await server.ask(hello)).json()).choices[0].message.content, "早\n昨晚睡得好吗");
    assert.deepEqual([asked[0].url, asked[0].key, asked[0].body.model], ["/v1/chat/completions", "Bearer model-key", "fixture"]);
    const [system, ...rest] = asked[0].body.messages;
    assert.match(system.content, /^你叫小满[\s\S]*平台的规则$/);
    assert.deepEqual(rest, hello.messages.slice(1));
    answer = { error: "busy" };
    assert.equal((await server.ask(hello)).status, 502, "no words from the model: the App says it cannot be reached");
  } finally { await server.stop(); model.close(); model.closeAllConnections(); }
});

test("does not start without a proper token", async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("server.mjs", import.meta.url))], { env: { PATH: process.env.PATH, COMPANION_TOKEN: "short" }, stdio: "ignore" });
  assert.deepEqual(await once(child, "close"), [1, null]);
});
