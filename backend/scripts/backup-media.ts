/**
 * Copies the pictures of the app (Supabase Storage, bucket `media`) to this computer, encrypted. The
 * database backup (backup.sh) only has their names. Manual: docs/manual/DEPLOY.md “图片的备份”.
 *
 *   node --experimental-strip-types backend/scripts/backup-media.ts <store>
 *   node --experimental-strip-types backend/scripts/backup-media.ts --extract <store> <folder>    decrypt all of it, to look at
 *   node --experimental-strip-types backend/scripts/backup-media.ts --put-back <store>            upload what the bucket does not have
 *
 *  * A picture never changes once it is uploaded, so what is in the store already is not fetched again:
 *    a run that broke off goes on where it stopped, and a daily run only costs the day's new pictures.
 *  * Every file is its own AES-256-GCM file (<name>.enc), with a key made from the backups' key
 *    (~/.011120-backup-key). Nothing is written to the disk in the clear.
 *  * A picture that is gone from the bucket (its owner deleted it) moves to .gone/<day> and is deleted
 *    30 days later, as the database backups are.
 *  * It copies nothing while a put-back is unfinished, or when the bucket has none of the pictures here (a
 *    new project before its put-back): a picture not yet back would look like one its owner deleted.
 *  * It signs in with the S3 access key in ~/.011120-media-key, which reaches Storage and nothing else.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Access { readonly endpoint: string; readonly region: string; readonly id: string; readonly secret: string }
export interface Options { readonly access: Access; readonly key: string; readonly store: string; readonly fetch?: typeof fetch; readonly now?: () => Date; readonly log?: (line: string) => void }

const BUCKET = "media";
const KEEP_DAYS = 30;
const AT_ONCE = 4;
const TRIES = 3;
/** What the bucket's upload rules allow; anything else must not become a path on this disk. */
const NAME = /^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/;
const TYPES: Readonly<Record<string, string>> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const IV = 12, TAG = 16;

/** Said to the person as it is, without a stack. */
class Refusal extends Error {}

// ---------- files ----------

const fileKey = (key: string) => Buffer.from(hkdfSync("sha256", key, "", "011120 media", 32));

/** iv, ciphertext, tag. The name is bound in, so one file cannot stand in for another. */
export function seal(key: string, name: string, bytes: Uint8Array): Buffer {
  const iv = randomBytes(IV), cipher = createCipheriv("aes-256-gcm", fileKey(key), iv).setAAD(Buffer.from(name));
  return Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}
export function open(key: string, name: string, sealed: Uint8Array): Buffer {
  try {
    const decipher = createDecipheriv("aes-256-gcm", fileKey(key), sealed.subarray(0, IV)).setAAD(Buffer.from(name)).setAuthTag(sealed.subarray(-TAG));
    return Buffer.concat([decipher.update(sealed.subarray(IV, -TAG)), decipher.final()]);
  } catch {
    throw new Error("解不开：钥匙不是当时的那一把，或者文件坏了");
  }
}

/** The names in the store (without .enc), not those in .gone. */
async function stored(store: string): Promise<string[]> {
  const files = await readdir(store, { recursive: true }).catch(() => [] as string[]);
  return files.map(file => file.split(path.sep).join("/")).filter(file => file.endsWith(".enc")).map(file => file.slice(0, -4)).filter(name => NAME.test(name)).sort();
}
const place = (store: string, name: string) => path.join(store, `${name}.enc`);
/** In the store from the first upload of a put-back until one leaves nothing out. */
const unfinished = (store: string) => path.join(store, ".put-back-unfinished");
/** Stops when the key opens none of a few files of the store. Not of one: that may be damaged. */
async function sameKey(key: string, store: string, names: readonly string[], advice: string): Promise<void> {
  if (names.length === 0) return;
  for (const name of names.slice(0, 5)) {
    try {
      open(key, name, await readFile(place(store, name)));
      return;
    } catch { /* the next one */ }
  }
  throw new Refusal(`现在这把钥匙打不开 ${store} 里的图片，什么都没有动。${advice}`);
}

// ---------- S3 ----------

const hex = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();
const encoded = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers of a request signed the way S3 wants it (AWS Signature Version 4); `headers` are signed with it. */
export function signed(access: Access, method: string, url: URL, headers: Readonly<Record<string, string>>, body: Uint8Array | "", now: Date): Record<string, string> {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = time.slice(0, 8), payload = hex(body);
  const all: Record<string, string> = { ...headers, host: url.host, "x-amz-content-sha256": payload, "x-amz-date": time };
  const names = Object.keys(all).sort(), list = names.join(";");
  const query = [...url.searchParams].map(([k, v]) => `${encoded(k)}=${encoded(v)}`).sort().join("&");
  const request = [method, url.pathname, query, ...names.map(name => `${name}:${all[name]!.trim()}`), "", list, payload].join("\n");
  const scope = `${day}/${access.region}/s3/aws4_request`;
  const key = ["s3", "aws4_request"].reduce<Buffer>((k, part) => hmac(k, part), hmac(hmac(`AWS4${access.secret}`, day), access.region));
  const signature = hmac(key, ["AWS4-HMAC-SHA256", time, scope, hex(request)].join("\n")).toString("hex");
  const { host: _host, ...sent } = all; // fetch writes the host itself
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${access.id}/${scope},SignedHeaders=${list},Signature=${signature}` };
}

async function request(options: Options, method: string, name: string, query: Readonly<Record<string, string>> = {}, body: Uint8Array | "" = "", type?: string): Promise<Response> {
  const { access, fetch: get = fetch, now = () => new Date() } = options;
  const url = new URL(`${access.endpoint}/${BUCKET}${name === "" ? "" : `/${name}`}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  for (let attempt = 1; ; attempt += 1) {
    let trouble: string;
    try {
      const answer = await get(url, { method, headers: signed(access, method, url, type === undefined ? {} : { "content-type": type }, body, now()),
        ...(body === "" ? {} : { body }), signal: AbortSignal.timeout(60_000) });
      if (answer.ok || answer.status === 404) return answer;
      if (answer.status === 401 || answer.status === 403) throw new Refusal("存储不认这把钥匙：看看 ~/.011120-media-key 里的四行对不对，这把钥匙还在不在。");
      trouble = `存储回答 ${answer.status}`;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      trouble = `连不上存储（${error instanceof Error ? error.message : "未知原因"}）`;
    }
    if (attempt === TRIES) throw new Error(trouble);
    await new Promise(resolve => setTimeout(resolve, attempt * 200));
  }
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]
  ?.replace(/&(lt|gt|quot|apos|amp);/g, (_, entity: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[entity]!);

/** Every file of the bucket and its size. */
async function listed(options: Options): Promise<Map<string, number>> {
  const files = new Map<string, number>();
  let next: string | undefined;
  do {
    const answer = await request(options, "GET", "", { "list-type": "2", "max-keys": "1000", ...(next === undefined ? {} : { "continuation-token": next }) });
    const xml = await answer.text();
    if (answer.status === 404 || !xml.includes("<ListBucketResult")) throw new Refusal(`存储里没有 ${BUCKET} 这个桶：ENDPOINT 是这个项目的吗？`);
    for (const [, entry] of xml.matchAll(/<Contents>([^]*?)<\/Contents>/g)) files.set(tag(entry!, "Key") ?? "", Number(tag(entry!, "Size")));
    next = tag(xml, "IsTruncated") === "true" ? tag(xml, "NextContinuationToken") : undefined;
  } while (next !== undefined);
  return files;
}

/** Does `work` for every name, a few at a time. A failure of one leaves the others; answers how many failed. */
async function each(names: readonly string[], log: (line: string) => void, work: (name: string) => Promise<void>): Promise<number> {
  let failed = 0;
  const waiting = [...names];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let name = waiting.shift(); name !== undefined; name = waiting.shift()) {
      try {
        await work(name);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        failed += 1;
        if (failed <= 5) log(`  ✗ ${name}：${(error as Error).message}`);
      }
    }
  }));
  return failed;
}

// ---------- what it does ----------

/** Fetches what the store does not have. True when everything in the bucket is in the store afterwards. */
export async function backUp(options: Options): Promise<boolean> {
  const { key, store, now = () => new Date(), log = console.log } = options;
  if (await stat(unfinished(store)).catch(() => undefined)) {
    throw new Refusal("上一次 --put-back 没有做完，现在备份会把还没放回去的图片当成用户删掉的，所以什么都没有动。先再运行 --put-back，直到它说全部放回去了；它说解不开的文件是坏的，救不回来，挪出这个目录再运行。");
  }
  const have = await stored(store);
  await sameKey(key, store, have, "换过钥匙：把这个目录改名挪开，再运行一次，会用新钥匙全部重新下载。没换过：把原来那把放回去。");
  const bucket = await listed(options);
  if (have.length > 0 && !have.some(name => bucket.has(name))) {
    throw new Refusal(`这里有 ${have.length} 张图片，存储里一张都没有。多半是连错了项目，什么都没有动。是恢复用的新项目：先运行 --put-back。确实全被用户删掉了：把这个目录改名挪开，再运行一次。`);
  }
  const odd = [...bucket.keys()].filter(name => !NAME.test(name));
  await mkdir(store, { recursive: true, mode: 0o700 });
  await chmod(store, 0o700);
  // What a run that was killed left half written. One of today may belong to a run that is still going.
  for (const part of (await readdir(store, { recursive: true })).filter(file => file.endsWith(".part"))) {
    const file = path.join(store, part), found = await stat(file).catch(() => undefined);
    if (found !== undefined && now().getTime() - found.mtimeMs > 86_400_000) await rm(file, { force: true });
  }
  const wanted: string[] = [];
  for (const [name, size] of bucket) {
    if (NAME.test(name) && (await stat(place(store, name)).catch(() => undefined))?.size !== size + IV + TAG) wanted.push(name);
  }
  let fetched = 0;
  const failed = await each(wanted, log, async name => {
    const answer = await request(options, "GET", name);
    if (answer.status === 404) return; // deleted since the list was made
    // A name of this run's own: a first run by hand may still be going when the daily one starts.
    const bytes = new Uint8Array(await answer.arrayBuffer()), file = place(store, name), part = `${file}.${process.pid}.part`;
    if (bytes.length !== bucket.get(name)) throw new Error("没有下载完整");
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(part, seal(key, name, bytes), { mode: 0o600 });
    await rename(part, file);
    fetched += 1;
  });
  const today = now().toISOString().slice(0, 10), gone = have.filter(name => !bucket.has(name));
  for (const name of gone) {
    const to = place(path.join(store, ".gone", today), name);
    await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await rename(place(store, name), to);
  }
  const last = new Date(now().getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  for (const day of await readdir(path.join(store, ".gone")).catch(() => [] as string[])) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < last) await rm(path.join(store, ".gone", day), { recursive: true });
  }
  log(`图片备份${failed + odd.length === 0 ? "完成" : "没有全部完成"}：存储里 ${bucket.size} 张，新下载 ${fetched} 张${gone.length === 0 ? "" : `，${gone.length} 张已经被删掉（这里再留 ${KEEP_DAYS} 天）`}${
    failed === 0 ? "" : `，${failed} 张没下载成，再运行一次会接着做`}${odd.length === 0 ? "" : `，${odd.length} 个文件名不认识、没有备份（比如 ${JSON.stringify(odd[0])}）`}。`);
  return failed + odd.length === 0;
}

/** Decrypts the whole store into a folder. True when every file opened: a damaged one does not keep the others back. */
export async function extract({ key, store, log = console.log }: Omit<Options, "access">, folder: string): Promise<boolean> {
  const names = await stored(store);
  const failed = await each(names, log, async name => {
    const bytes = open(key, name, await readFile(place(store, name))), file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, bytes, { mode: 0o600 });
  });
  log(`解出来 ${names.length - failed} 张图片，在 ${folder}${failed === 0 ? "" : `；${failed} 张没解出来`}。看完就删掉：这些是没加密的。`);
  return failed === 0;
}

/** Uploads what the bucket does not have: into a new project after a restore. True when nothing failed. */
export async function putBack(options: Options): Promise<boolean> {
  const { key, store, log = console.log } = options;
  const have = await stored(store);
  if (have.length === 0) throw new Refusal(`${store} 里没有备份的图片：目录写对了吗？`);
  await sameKey(key, store, have, "把备份这些图片时用的那把钥匙放回去再运行。");
  const bucket = await listed(options), wanted = have.filter(name => !bucket.has(name));
  if (wanted.length > 0) await writeFile(unfinished(store), "", { mode: 0o600 });
  const failed = await each(wanted, log, async name => {
    const answer = await request(options, "PUT", name, {}, open(key, name, await readFile(place(store, name))), TYPES[name.split(".").at(-1)!]!);
    if (!answer.ok) throw new Error(`存储回答 ${answer.status}`);
  });
  if (failed === 0) await rm(unfinished(store), { force: true });
  log(failed === 0 ? `全部放回去了，这次放了 ${wanted.length} 张。下一步：restore.sh --media-owners，写回每张图是谁传的。`
    : `放回去 ${wanted.length - failed} 张，${failed} 张没放成。再运行一次会接着做；说解不开的文件是坏的，救不回来，挪出 ${store} 再运行。`);
  return failed === 0;
}

// ---------- the two key files ----------

/** A file only its owner can read, or a refusal saying what it is for. */
async function secretFile(file: string, what: string): Promise<string> {
  const found = await stat(file).catch(() => { throw new Refusal(`没有 ${file}（${what}）。怎么建见 docs/manual/DEPLOY.md“图片的备份”。`); });
  if ((found.mode & 0o077) !== 0) throw new Refusal(`${file} 别人也能读：先运行 chmod 600 ${file}`);
  return await readFile(file, "utf8");
}

/** The four lines of ~/.011120-media-key. */
export function mediaAccess(text: string): Access {
  const value = (name: string) => new RegExp(`^\\s*${name}\\s*=\\s*(\\S+)\\s*$`, "m").exec(text)?.[1] ?? "";
  const access = { endpoint: value("ENDPOINT").replace(/\/$/, ""), region: value("REGION"), id: value("ACCESS_KEY_ID"), secret: value("SECRET_ACCESS_KEY") };
  if (!/^https:\/\/[a-z0-9.-]+\/storage\/v1\/s3$|^http:\/\/127\.0\.0\.1:\d+\/storage\/v1\/s3$/.test(access.endpoint) || !access.region || !access.id || !access.secret) {
    throw new Refusal("~/.011120-media-key 要有四行：ENDPOINT=https://<项目>.storage.supabase.co/storage/v1/s3、REGION=、ACCESS_KEY_ID=、SECRET_ACCESS_KEY=。");
  }
  return access;
}

export async function main(args: readonly string[], env: Readonly<Record<string, string | undefined>>, log: (line: string) => void = console.log): Promise<number> {
  try {
    const home = env.HOME ?? homedir(), command = args[0]?.startsWith("--") ? args[0] : "", [store, folder] = command === "" ? args : args.slice(1);
    if (store === undefined || !["", "--extract", "--put-back"].includes(command) || (command === "--extract") !== (folder !== undefined)) {
      throw new Refusal("用法：backup-media.ts <存放的目录> ｜ --extract <存放的目录> <解到哪里> ｜ --put-back <存放的目录>");
    }
    const key = (await secretFile(env.BACKUP_KEY_FILE || path.join(home, ".011120-backup-key"), "加密备份用的钥匙，setup-mac.sh 生成")).split("\n")[0]!.trim();
    if (key.length < 32) throw new Refusal("加密备份用的钥匙是空的，或者太短。");
    if (command === "--extract") {
      return await extract({ key, store, log }, folder!) ? 0 : 1;
    }
    const access = mediaAccess(await secretFile(env.MEDIA_KEY_FILE || path.join(home, ".011120-media-key"), "存储的钥匙"));
    return await (command === "--put-back" ? putBack : backUp)({ access, key, store, log }) ? 0 : 1;
  } catch (error) {
    log(error instanceof Refusal ? error.message : `图片备份出错：${error instanceof Error ? error.message : "未知原因"}`);
    return 1;
  }
}

// Compared without links: through one, a daily job would do nothing and say nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
