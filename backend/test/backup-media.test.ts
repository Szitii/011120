import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, it } from "node:test";
import { main, mediaAccess, signed, type Access } from "../scripts/backup-media.ts";

const KEY = "k".repeat(64);
const file = (n: number, folder = "chat", kind = "jpg") => `${folder}/00000000-0000-4000-8000-${String(n).padStart(12, "0")}.${kind}`;

/** A Storage that keeps files in memory, answers a page of two at a time, and believes only a right signature. */
const files = new Map<string, Buffer>(), types = new Map<string, string>(), asked: string[] = [];
let answer: ((name: string) => number | "short" | undefined) = () => undefined;
let access: Access;
const server = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const url = new URL(request.url!, `http://${request.headers.host}`), body = Buffer.concat(chunks);
  const name = decodeURIComponent(url.pathname).replace("/storage/v1/s3/media", "").replace(/^\//, "");
  const time = String(request.headers["x-amz-date"]), at = new Date(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
  const type = request.method === "PUT" ? { "content-type": request.headers["content-type"]! } : {};
  if (signed(access, request.method!, url, type, body.length === 0 ? "" : body, at).authorization !== request.headers.authorization) return void response.writeHead(403).end();
  asked.push(`${request.method} ${name || "list"}`);
  const special = answer(name);
  if (typeof special === "number") return void response.writeHead(special).end();
  if (request.method === "PUT") {
    files.set(name, body); types.set(name, request.headers["content-type"]!);
    return void response.end();
  }
  if (name !== "") {
    const bytes = files.get(name);
    return void (bytes === undefined ? response.writeHead(404).end() : response.end(special === "short" ? bytes.subarray(1) : bytes));
  }
  const names = [...files.keys()].sort(), from = Number(url.searchParams.get("continuation-token") ?? 0);
  response.end(`<?xml version="1.0"?><ListBucketResult xmlns="x">${names.slice(from, from + 2).map(key =>
    `<Contents><Key>${key.replaceAll("&", "&amp;")}</Key><Size>${files.get(key)!.length}</Size></Contents>`).join("")}<IsTruncated>${from + 2 < names.length}</IsTruncated>${
    from + 2 < names.length ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ""}</ListBucketResult>`);
});

let home = "", store = "";
const run = async (...args: string[]) => {
  const lines: string[] = [];
  return { code: await main(args, { HOME: home }, line => lines.push(line)), said: lines.join("\n") };
};
const inStore = async () => (await readdir(store, { recursive: true })).filter(name => name.endsWith(".enc") || name.endsWith(".part")).sort();
const keyFile = (port: number) => `ENDPOINT=http://127.0.0.1:${port}/storage/v1/s3/\nREGION=ap-northeast-1\nACCESS_KEY_ID=test-id\nSECRET_ACCESS_KEY=test-secret\n`;

before(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  access = mediaAccess(keyFile((server.address() as AddressInfo).port));
  home = await mkdtemp(path.join(tmpdir(), "media-backup-"));
  store = path.join(home, "store");
  await writeFile(path.join(home, ".011120-backup-key"), `${KEY}\n`, { mode: 0o600 });
  await writeFile(path.join(home, ".011120-media-key"), keyFile((server.address() as AddressInfo).port), { mode: 0o600 });
});
after(async () => {
  server.close();
  await rm(home, { recursive: true, force: true });
});

it("signs as S3 documents it (the two examples of the AWS manual)", () => {
  const example: Access = { endpoint: "", region: "us-east-1", id: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" }, at = new Date("2013-05-24T00:00:00Z");
  assert.match(signed(example, "GET", new URL("https://examplebucket.s3.amazonaws.com/test.txt"), { range: "bytes=0-9" }, "", at).authorization!,
    /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  assert.match(signed(example, "GET", new URL("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"), {}, "", at).authorization!,
    /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/);
});

it("copies every picture once, encrypted, goes on after a run that broke off, and puts them back", async () => {
  for (let n = 1; n <= 5; n += 1) files.set(file(n), Buffer.from(`picture ${n}`));
  files.set(file(6, "avatar", "png"), Buffer.from("a face"));
  answer = name => name === file(2) ? 500 : name === file(3) ? "short" : undefined;
  const broken = await run(store);
  assert.equal(broken.code, 1);
  assert.match(broken.said, /没有全部完成：存储里 6 张，新下载 4 张，2 张没下载成/); assert.match(broken.said, /存储回答 500/); assert.match(broken.said, /没有下载完整/);
  answer = () => undefined;
  asked.length = 0;
  const rest = await run(store);
  assert.deepEqual([rest.code, rest.said], [0, "图片备份完成：存储里 6 张，新下载 2 张。"]);
  assert.deepEqual(asked, ["GET list", "GET list", "GET list", `GET ${file(2)}`, `GET ${file(3)}`], "only what is missing");
  assert.deepEqual(await inStore(), [6, 1, 2, 3, 4, 5].map(n => `${n === 6 ? file(6, "avatar", "png") : file(n)}.enc`), "nothing half written");
  const kept = await readFile(path.join(store, `${file(1)}.enc`));
  assert.ok(!kept.includes("picture"));
  assert.deepEqual([(await stat(store)).mode & 0o777, (await stat(path.join(store, `${file(1)}.enc`))).mode & 0o777], [0o700, 0o600]);

  const folder = path.join(home, "out");
  assert.match((await run("--extract", store, folder)).said, /解出来 6 张/);
  assert.equal(await readFile(path.join(folder, file(4)), "utf8"), "picture 4");

  const before = new Map(files);
  files.clear(); files.set(file(1), before.get(file(1))!);
  assert.deepEqual([(await run("--put-back", store)).code, files.size, types.get(file(6, "avatar", "png"))], [0, 6, "image/png"]);
  assert.deepEqual(new Map([...files].sort()), new Map([...before].sort()));
  files.delete(file(5));
  answer = name => name === file(5) ? 404 : undefined;
  assert.deepEqual([(await run("--put-back", store)).code, (await run("--put-back", store)).said.includes("1 张没放成")], [1, true]);
  answer = () => undefined;

  // One file on this disk went bad: the others still come back.
  const damaged = path.join(store, `${file(5)}.enc`), whole = await readFile(damaged);
  await writeFile(damaged, Buffer.from(whole).fill(0, 20, 21));
  files.clear();
  const without = await run("--put-back", store);
  assert.deepEqual([without.code, files.size], [1, 5]); assert.match(without.said, /5\.jpg：解不开/);
  assert.match((await run("--extract", store, path.join(home, "out2"))).said, /解出来 5 张图片.*；1 张没解出来/);
  await writeFile(damaged, "");
  assert.match((await run("--put-back", store)).said, /5\.jpg：解不开/, "what a power cut leaves");
  await writeFile(damaged, whole);
  assert.match((await run("--put-back", store)).said, /^全部放回去了，这次放了 1 张/);
});

it("does not take a picture that is not back yet for a deleted one", async () => {
  const before = new Map(files), kept = await inStore();
  files.clear();
  answer = name => ["", file(1), file(2)].includes(name) ? undefined : 500;
  assert.equal((await run("--put-back", store)).code, 1);
  answer = () => undefined;
  assert.equal(files.size, 2);
  const daily = await run(store);
  assert.equal(daily.code, 1); assert.match(daily.said, /--put-back 没有做完.*什么都没有动/);
  assert.deepEqual(await inStore(), kept);
  assert.match((await run("--put-back", store)).said, /^全部放回去了，这次放了 4 张/);
  assert.deepEqual(new Map([...files].sort()), new Map([...before].sort()));
  assert.deepEqual(await run(store), { code: 0, said: "图片备份完成：存储里 6 张，新下载 0 张。" });
});

it("refuses a bucket that has none of the pictures here: a new project before its put-back", async () => {
  const before = new Map(files), kept = await inStore();
  files.clear(); files.set(file(8), Buffer.from("the first one of a new project"));
  const { code, said } = await run(store);
  assert.equal(code, 1); assert.match(said, /这里有 6 张图片，存储里一张都没有.*什么都没有动.*先运行 --put-back/);
  assert.deepEqual(await inStore(), kept);
  files.clear();
  for (const [name, bytes] of before) files.set(name, bytes);
});

it("stops when the key is not the one the pictures were sealed with, but not for one damaged file", async () => {
  const backup = path.join(home, ".011120-backup-key"), first = path.join(store, (await inStore())[0]!), whole = await readFile(first);
  await writeFile(first, Buffer.from(whole).fill(0, 20, 21));
  assert.equal((await run(store)).code, 0);
  await writeFile(first, whole);
  await writeFile(backup, `${"n".repeat(64)}\n`, { mode: 0o600 });
  asked.length = 0;
  for (const command of [[], ["--put-back"]]) {
    const { code, said } = await run(...command, store);
    assert.equal(code, 1); assert.match(said, /这把钥匙打不开 .* 里的图片，什么都没有动/);
  }
  assert.deepEqual(asked, []);
  // What the refusal and the manual say to do: another folder, everything again with the new key.
  assert.match((await run(path.join(home, "again"))).said, /^图片备份完成：存储里 6 张，新下载 6 张/);
  await writeFile(backup, `${KEY}\n`, { mode: 0o600 });
});

it("keeps a picture deleted from the bucket 30 days more", async () => {
  files.set(file(5), Buffer.from("picture 5"));
  files.delete(file(4));
  await mkdir(path.join(store, ".gone", "2020-01-01", "chat"), { recursive: true });
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10);
  await mkdir(path.join(store, ".gone", yesterday));
  const left = (name: string) => path.join(store, "chat", `${name}.enc.1.part`), old = new Date(Date.now() - 2 * 86_400_000);
  for (const name of ["killed", "going"]) await writeFile(left(name), "half");
  await utimes(left("killed"), old, old);
  assert.match((await run(store)).said, /1 张已经被删掉（这里再留 30 天）/);
  assert.deepEqual((await readdir(path.join(store, ".gone"))).sort(), [yesterday, today]);
  assert.deepEqual(await readdir(path.join(store, ".gone", today, "chat")), [`${path.basename(file(4))}.enc`]);
  assert.match((await run(store)).said, /^图片备份完成：存储里 5 张，新下载 0 张。$/);
  assert.deepEqual((await inStore()).filter(name => name.endsWith(".part")), ["chat/going.enc.1.part"], "what another run is writing is left alone");
  await rm(left("going"));
});

it("never turns a strange name into a path, and stops when something is off", async () => {
  files.set("../../outside.jpg", Buffer.from("x")); files.set("a&b.txt", Buffer.from("x"));
  const odd = await run(store);
  assert.equal(odd.code, 1); assert.match(odd.said, /2 个文件名不认识、没有备份/);
  await assert.rejects(stat(path.join(home, "outside.jpg.enc")));
  files.clear();
  const empty = await run(store);
  assert.equal(empty.code, 1); assert.match(empty.said, /多半是连错了项目，什么都没有动/);
  assert.equal((await inStore()).filter(name => !name.startsWith(".gone")).length, 5);

  const said = async (change: () => Promise<unknown>, undo: () => Promise<unknown>, ...args: string[]) => {
    await change();
    const { code, said } = await run(...args);
    await undo();
    assert.equal(code, 1);
    return said;
  };
  const media = path.join(home, ".011120-media-key"), backup = path.join(home, ".011120-backup-key"), good = await readFile(media, "utf8");
  const restoreMedia = () => writeFile(media, good, { mode: 0o600 }), restoreKey = () => writeFile(backup, `${KEY}\n`, { mode: 0o600 });
  assert.match(await said(() => writeFile(media, good.replace("test-secret", "other")), restoreMedia, store), /存储不认这把钥匙/);
  assert.match(await said(() => writeFile(media, good.replace("REGION", "RGION")), restoreMedia, store), /要有四行/);
  assert.match(await said(() => writeFile(media, good.replace("http://127.0.0.1", "http://example.com")), restoreMedia, store), /要有四行/, "never without TLS");
  assert.match(await said(() => writeFile(media, good.replace("/storage/v1", "/other/v1")), restoreMedia, store), /要有四行/);
  assert.match(await said(() => rm(media), restoreMedia, store), /没有 .*media-key/);
  assert.match(await said(() => chmod(media, 0o644), () => chmod(media, 0o600), store), /chmod 600/);
  assert.match(await said(() => writeFile(backup, "short\n"), restoreKey, store), /太短/);
  assert.match(await said(() => writeFile(backup, `${"z".repeat(64)}\n`), restoreKey, "--extract", store, path.join(home, "no")), /解不开/);
  answer = name => name === "" ? 404 : undefined;
  assert.match((await run(store)).said, /没有 media 这个桶/);
  answer = () => 503;
  assert.match((await run(store)).said, /图片备份出错：存储回答 503/);
  answer = () => undefined;
  assert.match((await run("--put-back", path.join(home, "mistyped"))).said, /没有备份的图片：目录写对了吗/);
  for (const args of [[], ["--nothing", store], ["--extract", store], ["--put-back"]]) assert.match((await run(...args)).said, /^用法/);
});

it("runs as a script", async () => {
  files.set(file(9), Buffer.from("nine"));
  const { code, out } = await new Promise<{ code: unknown; out: string }>(resolve => {
    execFile(process.execPath, ["--experimental-strip-types", "--no-warnings", "backend/scripts/backup-media.ts", path.join(home, "other")], { env: { HOME: home } },
      (error, stdout) => resolve({ code: error?.code ?? 0, out: stdout }));
  });
  assert.deepEqual([code, out], [0, "图片备份完成：存储里 1 张，新下载 1 张。\n"]);
});
