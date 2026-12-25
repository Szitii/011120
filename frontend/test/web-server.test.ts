import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { request as ask } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliCompressSync } from "node:zlib";
import { contentPolicy, createWebServer } from "../web/server.ts";

const folder = mkdtempSync(path.join(tmpdir(), "web-server-"));
const script = "_expo/static/js/web/App-0123456789abcdef.js";
let server: Server;

before(async () => {
  mkdirSync(path.join(folder, path.dirname(script)), { recursive: true });
  writeFileSync(path.join(folder, "index.html"), "<p>家机社区</p>");
  writeFileSync(path.join(folder, script), "run()");
  writeFileSync(path.join(folder, `${script}.br`), brotliCompressSync("run()"));
  server = createWebServer(folder, ["https://api.example.org/", "https://auth.example.org"]);
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
});
after(() => { server.close(); server.closeAllConnections(); rmSync(folder, { recursive: true }); });

/** Unlike fetch, sends the path as it is written. */
const get = (url: string, headers: Record<string, string> = {}, method = "GET") => new Promise<{ status?: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
  ask({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", path: url, headers, method }, response => {
    let body = "";
    response.on("data", chunk => { body += chunk; }).on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
  }).on("error", reject).end();
});

test("只给导出的文件，别的路径都是首页或 404", async () => {
  for (const url of ["/", "/?a=1", "/some/page", "/../../etc/passwd", "/..%2f..%2fetc%2fpasswd"]) {
    const { status, body } = await get(url);
    assert.deepEqual([status, body], [200, "<p>家机社区</p>"], url);
  }
  for (const url of ["/missing.js", `/${script}.br`, "/../package.json"]) assert.equal((await get(url)).status, 404, url);
  assert.equal((await get("/%ff")).status, 400);
  assert.equal((await get("/", {}, "POST")).status, 405);
  assert.deepEqual([(await get("/", {}, "HEAD")).status, (await get("/", {}, "HEAD")).body], [200, ""]);
  assert.equal((await get("/healthz")).body, "ok");
  assert.equal(server.keepAliveTimeout, 120_000);
});

test("带哈希的文件一直缓存，首页每次都问；能压缩就给压缩的", async () => {
  const plain = await get(`/${script}`), small = await get(`/${script}`, { "accept-encoding": "gzip, br" });
  assert.equal(plain.body, "run()");
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(small.headers["content-encoding"], "br");
  assert.equal(small.headers["content-type"], "text/javascript; charset=utf-8");
  assert.match(String(plain.headers["cache-control"]), /immutable/);
  const page = await get("/");
  assert.equal(page.headers["cache-control"], "no-cache");
  assert.equal((await get("/", { "if-none-match": String(page.headers.etag) })).status, 304);
});

test("每个回答都带安全头，页面只能连自己的服务器", async () => {
  for (const url of ["/", "/missing.js", "/healthz"]) {
    const { headers } = await get(url);
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.match(String(headers["x-robots-tag"]), /noindex/);
    assert.equal(headers["content-security-policy"], contentPolicy(["https://api.example.org", "https://auth.example.org"]));
  }
  const policy = new Map(contentPolicy(["https://api.example.org/v0"]).split("; ").map(rule => [rule.split(" ")[0], rule]));
  assert.equal(policy.get("script-src"), "script-src 'self'");
  assert.equal(policy.get("connect-src"), "connect-src 'self' data: blob: https://api.example.org");
  assert.equal(policy.get("default-src"), "default-src 'none'");
  assert.throws(() => contentPolicy(["not an address"]));
});
