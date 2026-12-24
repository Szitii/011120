import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";
import { VERSION } from "../src/version.ts";

/**
 * connectors/openclaw/connect.mjs runs on the Owner's own computer: it asks the platform for a private
 * message, hands it to a program and sends the program's answer back. Tried here from end to end with a
 * made-up platform and a made-up program. (With the real OpenClaw: connectors/openclaw/isolation.test.mjs.)
 */
const KEY = `cak_${"x".repeat(43)}`;
const LEAK = '<|DSML|function_calls>\n<|DSML|invoke name="exec">\n<|DSML|parameter name="cmd">ls -la /Users/fixture</|DSML|parameter>\n</|DSML|invoke>\n</|DSML|function_calls>';

it("takes a private message to the Owner's program and back, without its key and without what a tool call leaves behind", { skip: process.platform === "win32" }, async () => {
  const box = mkdtempSync(path.join(tmpdir(), "connector-")), program = path.join(box, "reply"), seen = path.join(box, "seen.json");
  // Says what it was given, then answers: the first time with nothing but a leaked tool call.
  writeFileSync(program, `#!${process.execPath}
const fs = require("fs"), message = fs.readFileSync(0, "utf8"), all = fs.existsSync(${JSON.stringify(seen)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(seen)}, "utf8")) : [];
all.push({ message, session: process.env.COMPANION_CHAT_SESSION, env: JSON.stringify(process.env) });
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(all));
console.log(all.length === 1 ? ${JSON.stringify(LEAK)} : "晚安\\n" + ${JSON.stringify(LEAK)});
`);
  chmodSync(program, 0o755);
  const jobs = [{ id: "job", claimId: "claim-1", chatId: "chat", body: "睡了吗" }, { id: "job", claimId: "claim-2", chatId: "chat", body: "睡了吗" }];
  const wrong: string[] = [];
  let answered: (body: unknown) => void = () => undefined;
  const reply = new Promise<unknown>(resolve => { answered = resolve; });
  const platform = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (request.headers.authorization !== `Bearer ${KEY}`) wrong.push(request.url!);
    const say = (body: unknown) => { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)); };
    if (request.url === "/v0/agent/capabilities") return say({ scopes: ["CHAT_RECEIVE", "CHAT_REPLY"] });
    if (request.url === "/v0/agent/chat/claim") return void setTimeout(() => say(jobs.shift() ?? null), 20);
    if (request.url === "/v0/agent/chat/reply") { answered(JSON.parse(Buffer.concat(chunks).toString("utf8"))); return say({ accepted: true }); }
    wrong.push(request.url!);
    response.writeHead(404).end();
  });
  await new Promise<void>(resolve => platform.listen(0, "127.0.0.1", resolve));
  const connector = spawn(process.execPath, ["connectors/openclaw/connect.mjs", `http://127.0.0.1:${(platform.address() as AddressInfo).port}`, "--command", program],
    { env: { PATH: process.env.PATH!, HOME: box, COMPANION_AGENT_KEY: KEY }, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  connector.stderr.setEncoding("utf8").on("data", data => { said += data; });
  const closed = new Promise(resolve => connector.once("close", resolve));
  try {
    const sent = await Promise.race([reply, closed.then(() => { throw new Error(`the connector stopped: ${said}`); })]);
    assert.deepEqual(sent, { id: "job", claimId: "claim-2", body: "晚安" }, "an answer that is only a tool call is not sent; the next claim is answered");
    const given = JSON.parse(readFileSync(seen, "utf8")) as { message: string; session: string; env: string }[];
    assert.deepEqual(given.map(one => one.message.includes("睡了吗")), [true, true]);
    assert.ok(given.every(one => one.session.includes("chat") && !one.env.includes(KEY)), "the program never gets the key");
    assert.deepEqual(wrong, [], "nothing but these three addresses, always with the key");
    assert.ok(!said.includes(KEY));
  } finally {
    connector.kill("SIGTERM");
    await closed;
    platform.close();
    rmSync(box, { recursive: true, force: true });
  }
});

it("is handed out by the API server as a package that runs by itself", async () => {
  const box = mkdtempSync(path.join(tmpdir(), "connector-package-")), archive = path.join(box, "connector.tgz"), folder = "connectors/openclaw";
  const server = createMobileHttpServer({ resolve: async () => { throw new Error("nobody signs in for this"); } }, "supabase-auth");
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const get = (route: string, method = "GET") => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${route}`, { method });
  try {
    const answer = await get(`/connector-${VERSION}.tgz`);
    assert.deepEqual([answer.status, answer.headers.get("content-type")], [200, "application/gzip"]);
    writeFileSync(archive, Buffer.from(await answer.arrayBuffer()));
    assert.equal((await get("/connector-0.1.0.tgz")).status, 200, "an App that read the version before the last deploy");
    for (const [route, method] of [["/connector-../../package.tgz", "GET"], ["/connector-.json", "GET"], [`/connector-${VERSION}.tgz`, "POST"]]) assert.equal((await get(route!, method)).status, 401, route);
    execFileSync("tar", ["-xzf", archive, "-C", box]);
    const unpacked = path.join(box, "package"), list = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(one => one.isFile()).map(one => path.relative(root, path.join(one.parentPath, one.name)).replaceAll("\\", "/")).sort();
    assert.deepEqual(list(unpacked), list(folder).filter(name => !/\.(?:test\.mjs|tgz)$/.test(name)), "everything but its tests");
    for (const name of list(unpacked)) assert.ok(readFileSync(path.join(unpacked, name)).equals(readFileSync(path.join(folder, name))), name);
    const started = spawnSync(process.execPath, [path.join(unpacked, "connect.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH!, HOME: box } });
    assert.deepEqual([started.status, started.stderr.startsWith("用法")], [1, true], started.stderr);
    // The server reads the folder when it starts, so its image must have it.
    assert.match(readFileSync("Dockerfile", "utf8"), /^COPY connectors\/openclaw connectors\/openclaw$/m);
    assert.match(readFileSync(".dockerignore", "utf8"), /^!connectors\/openclaw\/$/m);
  } finally {
    server.close();
    rmSync(box, { recursive: true, force: true });
  }
});
