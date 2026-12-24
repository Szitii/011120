/**
 * Known holes in what the app is built from: fails on high and critical ones, so that the smaller ones
 * (there are always some in a tree of this size) do not hide them. Run from the repository root:
 *     node scripts/ci/audit-app.mjs
 */
import { spawnSync } from "node:child_process";

/** Looked at and found not to reach the people who use the app. Why, and what would change that. */
const ACCEPTED = {};

const { stdout } = spawnSync("npm", ["audit", "--omit=dev", "--json", "--prefix", "frontend"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" });
let report;
try { report = JSON.parse(stdout); } catch { report = {}; }
if (report.vulnerabilities === undefined) {
  console.error(`npm audit 没有给出结果：${report.message ?? report.error?.summary ?? "没有回答"}`);
  process.exit(1);
}
const found = new Map();
for (const [name, { via }] of Object.entries(report.vulnerabilities)) {
  for (const hole of via) if (typeof hole === "object") found.set(hole.url.split("/").at(-1), { name, ...hole });
}
const serious = [...found].filter(([, hole]) => hole.severity === "high" || hole.severity === "critical");
const open = serious.filter(([id]) => !Object.hasOwn(ACCEPTED, id));
for (const [id, hole] of open) console.error(`✗ ${hole.severity} ${hole.name} ${hole.range}：${hole.title}（https://github.com/advisories/${id}）`);
for (const [id, why] of Object.entries(ACCEPTED)) {
  console.log(found.has(id) ? `已知、放行：${id} ${why}` : `${id} 已经不再出现：可以从 scripts/ci/audit-app.mjs 的放行名单里删掉。`);
}
console.log(`App 的依赖：${found.size} 个已知漏洞，其中高危以上 ${serious.length} 个，没有处理的 ${open.length} 个。`);
if (open.length > 0) {
  console.error("先在 frontend/ 里升级这个包（npm audit fix，或者改 package-lock.json 里这一个）；升不了又确实碰不到用户的，写明原因加进放行名单。");
  process.exit(1);
}
