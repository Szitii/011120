/**
 * Looks for keys and passwords in what is about to be public: every file of the repository and, with
 * BASE set, every line the commits since BASE added (a key taken out again by a later commit is still
 * in the history for everybody to read). Knows the shapes of the keys this project uses. It says where
 * something is, never what.
 *     node scripts/ci/secret-scan.mjs        BASE=origin/main node scripts/ci/secret-scan.mjs
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const SHAPES = [
  ["Supabase 的密钥", /\bsb_secret_[\w-]{20,}/g],
  ["数据库连接串里的密码", /\bpostgres(?:ql)?:\/\/[^\s:@/'"`<]+:(?![<$%{])[^\s@'"`<]{6,}@(?!localhost|127\.0\.0\.1|\[::1\]|%2F|[$<{])[\w.-]+\.(?:com|co|net|io|dev|cn|app)\b/g],
  ["模型厂商的 Key", /\bsk-[\w-]{28,}/g],
  ["GitHub 令牌", /\b(?:gh[opsur]_[A-Za-z0-9]{30,}|github_pat_\w{30,})/g],
  ["Fly 令牌", /\b(?:FlyV1 [\w+/=,-]{20,}|fm[12][a-z]?_[\w+/=-]{20,}|fo1_[\w-]{20,})/g],
  ["Tailscale 钥匙", /\btskey-[a-z]+-\w{6,}-\w{10,}/g],
  ["AWS / S3 的钥匙", /\bAKIA[0-9A-Z]{16}\b/g],
  ["Google 的 Key", /\bAIza[\w-]{35}\b/g],
  ["家机的 Agent Key", /\bcak_[\w-]{43}\b/g],
  ["手机推送令牌", /\bExpo(?:nent)?PushToken\[[\w-]{20,}\]/g],
  ["私钥", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\\nr\s]+[\w+/=]{40,}/g],
  // A signed-in person's token, or the old service_role key. The old anon key is public: the app carries it.
  ["登录令牌", /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  // These look like nothing in particular, so they are known by the name in front of them.
  ["存储、连接或 App 签名的钥匙", /(?:SECRET_ACCESS_KEY|CONNECTION_SECRET_KEY|(?:keystore|key)Password)["']?\s*[=:]\s*["']?[\w+/=-]{20,}/g],
  // All there is in ~/.011120-backup-key. A checksum in a text has something next to it.
  ["备份的钥匙", /^[0-9a-f]{64}$/gm],
];
/** Made up, by the look of it: it says so, is whole words, runs along the alphabet or the digits, or uses few characters. A real key is random. */
const RUNS = "abcdefghijklmnopqrstuvwxyz 01234567890123456789";
const madeUp = found => {
  const value = found.toLowerCase().replace(/^.*(?:\/\/|sk-|_)/, "");
  return /example|sample|synthetic|test|fake|dummy|placeholder|\.\.\./.test(found.toLowerCase()) || new Set(value).size < 10
    || /^sk(?:-(?:[a-z]+|\d+))+$/.test(found)
    || Array.from({ length: Math.max(0, value.length - 5) }, (_, i) => value.slice(i, i + 6)).some(piece => RUNS.includes(piece));
};
const isPublicKey = found => {
  try { return JSON.parse(Buffer.from(found.split(".")[1], "base64url").toString("utf8")).role === "anon"; } catch { return false; }
};
const secretsIn = text => SHAPES.flatMap(([what, shape]) => [...text.matchAll(shape)]
  .filter(([found]) => !madeUp(found) && !(what === "登录令牌" && isPublicKey(found))).map(match => ({ what, line: text.slice(0, match.index).split("\n").length })));

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
const hits = [];
for (const file of git("ls-files", "-z").split("\0").filter(Boolean)) {
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
  const bytes = readFileSync(file);
  if (bytes.subarray(0, 8000).includes(0)) continue; // a picture, a font
  for (const { what, line } of secretsIn(bytes.toString("utf8"))) hits.push(`${file}:${line} ${what}`);
}
if (process.env.BASE) {
  let commit = "", file = "";
  const added = new Map();
  for (const line of git("log", "--no-merges", "--no-color", "--unified=0", "--format=commit %h", "-p", `${process.env.BASE}..HEAD`).split("\n")) {
    if (line.startsWith("commit ")) commit = line.slice(7);
    else if (line.startsWith("+++ ")) file = line.slice(6);
    else if (line.startsWith("+")) { const at = `${commit} ${file}`; added.set(at, `${added.get(at) ?? ""}${line.slice(1)}\n`); }
  }
  for (const [at, text] of added) for (const { what } of secretsIn(text)) hits.push(`提交 ${at} ${what}`);
}
if (hits.length > 0) {
  console.error(`像是密钥的东西（内容不显示）：\n${[...new Set(hits)].map(hit => `  ${hit}`).join("\n")}`);
  console.error("推上来的那一刻就当它已经泄露：先到发它的地方作废、换一把，再从代码里拿掉。确实是编的，就写得一眼看得出来（带 example 或 test）。");
  process.exit(1);
}
console.log("没有找到像密钥的东西。");
