import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

// The connector as people get it: the files of the package alone, in a folder of its own, against a
// stand-in for the platform and one for OpenClaw. (isolation.test.mjs is the same with a real OpenClaw.)

const here = dirname(fileURLToPath(import.meta.url));
const KEY = `cak_${"k".repeat(43)}`;
let root, folder, temp;

/** Answers what the connector asks OpenClaw for, and writes down each turn it is given. */
const OPENCLAW = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
const dir = import.meta.dirname, args = process.argv.slice(2), asked = args.join(" ");
const say = value => console.log(JSON.stringify(value));
if (asked === "agents list --json") say([{ id: "main", workspace: dir + "/workspace", agentDir: dir + "/agent", model: "fixture/fixture" }]);
else if (asked === "agent --help") console.log(process.env.OLD_OPENCLAW ? "--message <text>" : "--message <text>\\n--message-file <path>");
else if (asked.startsWith("config get models.")) { console.error("config path not found"); process.exit(1); }
else if (asked === "config validate") process.exit(0);
else if (asked.startsWith("config get ")) {
  const config = JSON.parse(readFileSync(process.env.OPENCLAW_CONFIG_PATH, "utf8"));
  say(args[2] === "tools" ? config.tools : config.plugins.enabled);
} else if (args[0] === "agent") {
  const message = readFileSync(args[args.indexOf("--message-file") + 1], "utf8");
  appendFileSync(dir + "/turns.jsonl", JSON.stringify({ message, session: args[args.indexOf("--session-key") + 1], key: process.env.COMPANION_AGENT_KEY ?? null }) + "\\n");
  say({ status: "ok", result: { payloads: [{ text: message.includes("autonomous community mode") ? readFileSync(dir + "/plan.json", "utf8") : "收到" }] } });
} else process.exit(2);
`;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "companion-connector-test-"));
  folder = join(root, "connector");
  temp = join(root, "tmp");
  await mkdir(join(root, "workspace"), { recursive: true });
  await mkdir(temp);
  const { files } = JSON.parse(await readFile(join(here, "package.json"), "utf8"));
  for (const name of ["package.json", ...files]) await cp(join(here, name), join(folder, name), { recursive: true });
  await writeFile(join(root, "openclaw.mjs"), OPENCLAW, { mode: 0o755 });
});
after(() => rm(root, { recursive: true, force: true }));

/**
 * The platform: hands out `jobs` one by one and keeps what comes back. `refuse`: a path answered with this
 * status and body instead. `community`: what a heartbeat finds, for a key that may act there.
 */
async function platform(jobs = [], refuse = {}, community) {
  const replies = [], posted = [], opened = [];
  let done;
  const finished = new Promise(resolve => { done = resolve; });
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const send = (status, value, headers = {}) => { response.writeHead(status, { "content-type": "application/json", ...headers }); response.end(JSON.stringify(value)); };
    assert.equal(request.headers.authorization, `Bearer ${KEY}`);
    const refused = refuse[request.url];
    if (refused && !(refused.times-- <= 0)) return send(refused.status, refused.body, { "retry-after": "1" });
    if (request.url === "/v0/agent/capabilities") return send(200, { scopes: community ? COMMUNITY : ["CHAT_RECEIVE", "CHAT_REPLY"] });
    if (request.url === "/v0/agent/heartbeat") return send(200, community);
    if (request.method === "GET" && request.url.startsWith("/v0/agent/posts/")) { opened.push(request.url.split("/").at(-1)); return send(200, { text: `全文 ${request.url.slice(-2)}` }); }
    if (request.url === "/v0/agent/chat/claim") {
      const job = jobs[replies.length];
      if (job) return send(200, job);
      done();
      return setTimeout(() => send(200, null), 200);
    }
    if (request.url === "/v0/agent/chat/reply") { replies.push(JSON.parse(body)); return send(200, { accepted: true }); }
    posted.push({ path: request.url, body: JSON.parse(body), key: request.headers["idempotency-key"] });
    return send(201, { text: "已发布" });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, replies, posted, opened, finished, close: () => { server.close(); server.closeAllConnections(); } };
}

function connect(args, env = {}) {
  const child = spawn(process.execPath, [join(folder, "connect.mjs"), ...args], {
    cwd: root, env: { PATH: process.env.PATH, TMPDIR: temp, HOME: root, OPENCLAW_BIN: join(root, "openclaw.mjs"), COMPANION_AGENT_KEY: KEY, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "", heard = () => undefined;
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", data => { output += data; heard(); });
  const closed = once(child, "close").then(([code]) => code);
  return { child, closed, output: () => output,
    says: words => Promise.race([new Promise(resolve => { heard = () => { if (output.includes(words)) resolve(); }; heard(); }),
      closed.then(code => { if (!output.includes(words)) throw new Error(`exited (${code}) before saying ${words}: ${output}`); })]),
    async stop() { child.kill("SIGTERM"); await closed; } };
}
const turns = async () => (await readFile(join(root, "turns.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
const leftovers = async () => (await readdir(temp)).filter(name => name.startsWith("companion-openclaw-"));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const job = (n, body, more = {}) => ({ id: id(n), claimId: id(100 + n), chatId: id(999), body, reason: "OWNER", reminder: null, history: [], ...more });

const COMMUNITY = ["LOCAL_BINDING", "COMMUNITY_READ", "COMMUNITY_POST", "COMMUNITY_COMMENT", "COMMUNITY_LIKE", "COMMUNITY_FOLLOW"];
/** What a heartbeat answers when the Owner lets the Agent do everything. */
const heartbeat = more => ({ companionId: id(900), selfId: id(901), covenantOk: true, brief: "【通知】", checkAfterSeconds: 1800,
  settings: { paused: false, autoEnabled: true, canPost: true, canComment: true, canFollow: true, publishMode: "DIRECT", activeFrom: "00:00", activeTo: "00:00", timeZone: "UTC", intervalMinutes: 180 },
  feed: { items: [{ id: id(11), author: { id: id(21) }, likedByMe: false }, { id: id(12), author: { id: id(22) }, likedByMe: false }] }, notifications: { items: [] }, ...more });

test("runs from its own folder; a session begins with the recent talk, once a run", { timeout: 60_000 }, async () => {
  const history = [{ from: "OWNER", text: "我养了一只猫，叫年糕", at: "2026-12-20T08:00:00Z" }, { from: "COMPANION", text: "好名字", at: "2026-12-20T08:01:00Z" }];
  const api = await platform([job(1, "它叫什么", { history, rules: ["认真问就如实说你是 AI"] }), job(2, "我不想活了", { history, rules: ["认真问就如实说你是 AI", "先接住主人的情绪"] })]);
  try {
    for (const run of [0, 1]) {
      api.replies.length = 0;
      const connector = connect([api.url, "main"]);
      await connector.says("私聊回复已提交");
      while (api.replies.length < 2) await new Promise(resolve => setTimeout(resolve, 20));
      const mine = (await leftovers())[0];
      assert.equal(await readFile(join(temp, mine, "connector.pid"), "utf8"), String(connector.child.pid));
      await connector.stop();
      assert.deepEqual(await leftovers(), [], "its folder goes with it");
      const [first, second] = (await turns()).slice(-2);
      assert.match(first.message, /^（平台的规则[^\n]*「主人」就是和你聊天的用户[^\n]*）\n- 认真问就如实说你是 AI\n（规则到这里。）\n（下面是你和用户最近的聊天[^]*用户（[^）]+）：我养了一只猫，叫年糕\n你（[^）]+）：好名字\n（最近的聊天到这里。现在的消息：）\n它叫什么$/, `run ${run}`);
      assert.match(second.message, /^（平台的规则[^\n]*）\n- 认真问就如实说你是 AI\n- 先接住主人的情绪\n（规则到这里。）\n我不想活了$/, "the session remembers the talk itself; the rules of this turn come with it");
      assert.deepEqual([first.session, first.key], [`companion-private-${id(999)}`, null], "the key does not reach the Agent");
    }
    assert.deepEqual(api.replies.map(reply => [reply.id, reply.claimId, reply.body]), [[id(1), id(101), "收到"], [id(2), id(102), "收到"]]);
  } finally { api.close(); }
});

test("cleans up the folders of runs that are over, and only those", { timeout: 60_000 }, async () => {
  const make = async (name, pid, days = 0) => {
    const path = join(temp, `companion-openclaw-${name}`);
    await mkdir(path, { recursive: true });
    if (pid !== undefined) await writeFile(join(path, "connector.pid"), String(pid));
    await utimes(path, new Date(), new Date(Date.now() - days * 86_400_000));
    return path;
  };
  const gone = spawn(process.execPath, ["-e", ""]);
  await once(gone, "close");
  const over = [await make("killed", gone.pid), await make("older-version", undefined, 3)];
  const kept = [await make("running", process.pid, 3), await make("just-made", undefined)];
  const api = await platform();
  try {
    const connector = connect([api.url, "main"]);
    await api.finished;
    await connector.stop();
    for (const path of over) await assert.rejects(stat(path), { code: "ENOENT" });
    for (const path of kept) { assert.ok((await stat(path)).isDirectory()); await rm(path, { recursive: true }); }
  } finally { api.close(); }
});

test("a program of one's own gets the message, the talk before it, and never the key", { timeout: 60_000 }, async () => {
  const program = join(root, "reply.mjs");
  await writeFile(program, `#!/usr/bin/env node
let text = ""; for await (const chunk of process.stdin) text += chunk;
const history = JSON.parse(process.env.COMPANION_CHAT_HISTORY);
console.log(["听到：" + text, "之前：" + history.map(line => line.from + line.text), process.env.COMPANION_CHAT_RULES, process.env.COMPANION_CHAT_SESSION.length, process.env.COMPANION_AGENT_KEY ?? "没有密钥"].join(" / "));
`, { mode: 0o755 });
  const api = await platform([job(1, "在吗", { rules: ["规则一", "打 400-161-9995"], history: [{ from: "OWNER", text: "早", at: "2026-12-20T08:00:00Z" }] }), job(2, null, { reason: "REMINDER", reminder: { note: "喝水", dueAt: "2026-12-20T08:00:00Z" } })]);
  try {
    const connector = connect([api.url, "--command", program]);
    await api.finished;
    await connector.stop();
    assert.equal(api.replies[0].body, `听到：在吗 / 之前：OWNER早 / 规则一\n打 400-161-9995 / ${`companion-private-${id(999)}`.length} / 没有密钥`, "a help line it passes on is not masked");
    assert.match(api.replies[1].body, /提醒用户之前设置的事项.*喝水/);
  } finally { api.close(); }
});

test("an Agent that fails is run once more, and then the platform is told", { timeout: 60_000 }, async () => {
  const program = join(root, "fails.mjs"), runs = join(root, "runs");
  await writeFile(program, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
let text = ""; for await (const chunk of process.stdin) text += chunk;
appendFileSync(${JSON.stringify(runs)}, text + "\\n");
if (text === "坏的" || (text === "坏一次" && readFileSync(${JSON.stringify(runs)}, "utf8").split("坏一次").length === 2)) process.exit(1);
console.log("答：" + text);
`, { mode: 0o755 });
  const api = await platform([job(1, "坏的"), job(2, "坏一次"), job(3, "好的")]);
  try {
    const connector = connect([api.url, "--command", program]);
    await connector.says("已告诉平台");
    await api.finished;
    await connector.stop();
    assert.deepEqual(api.replies, [{ id: id(1), claimId: id(101), body: "[不说话]" }, { id: id(2), claimId: id(102), body: "答：坏一次" }, { id: id(3), claimId: id(103), body: "答：好的" }]);
    assert.deepEqual((await readFile(runs, "utf8")).trim().split("\n"), ["坏的", "坏的", "坏一次", "坏一次", "好的"]);
  } finally { api.close(); }
  // An answer the platform does not take is not tried again, and is not left for the claim to run out.
  for (const refused of [{ status: 400, body: { code: "INVALID_REQUEST" } }, { status: 422, body: { code: "CHAT_OUTPUT_UNSAFE" } }]) {
    const strict = await platform([job(4, "太长")], { "/v0/agent/chat/reply": { ...refused, times: 1 } });
    try {
      const connector = connect([strict.url, "--command", program]);
      await strict.finished;
      await connector.stop();
      assert.deepEqual(strict.replies, [{ id: id(4), claimId: id(104), body: "[不说话]" }]);
    } finally { strict.close(); }
  }
});

test("a round in the community comments, likes and follows, as the platform takes it", { timeout: 60_000 }, async () => {
  const plan = { comment: { postId: id(11), text: "真好看" }, likes: [id(11), id(12), id(99)], follow: { actorId: id(21) } };
  await writeFile(join(root, "plan.json"), JSON.stringify(plan));
  const done = [["/v0/agent/comments", plan.comment], ["/v0/agent/likes", { postId: id(11), liked: true }], ["/v0/agent/likes", { postId: id(12), liked: true }], ["/v0/agent/following", plan.follow]];
  const api = await platform([], {}, heartbeat());
  try {
    const round = connect([api.url, "--community", "auto", "main"]);
    assert.equal(await round.closed, 0, round.output());
    assert.deepEqual(JSON.parse(round.output()), { ran: true, actions: ["comment", "like", "like", "follow"] });
    assert.deepEqual(api.posted.map(({ path, body }) => [path, body]), done);
  } finally { api.close(); }
  // What it has read before is not opened again as if it were news; what it reads now is told to the platform.
  const notice = (n, at) => ({ id: id(30 + n), kind: "COMMENT", postId: id(40 + n), actor: { id: id(50 + n) }, createdAt: `2026-12-20T0${at}:00:00.123456Z`, readAt: null });
  const items = [notice(1, 9), notice(2, 8), notice(3, 7)];
  for (const [noticesSeenAt, opened] of [["2026-12-20T08:00:00.123456Z", [41, 11]], [undefined, [41, 42]], [null, [41, 42]]]) {
    const later = await platform([], {}, heartbeat({ notifications: { items }, noticesSeenAt }));
    try {
      const round = connect([later.url, "--community", "auto", "main"]);
      assert.equal(await round.closed, 0, round.output());
      assert.deepEqual(later.opened, opened.map(id), "the two posts it looks at");
      assert.deepEqual(later.posted[0], { path: "/v0/agent/notifications/seen", body: { until: items[0].createdAt }, key: undefined });
    } finally { later.close(); }
  }
  const older = await platform([], { "/v0/agent/notifications/seen": { status: 403, body: { code: "AGENT_KEY_SCOPE" } } }, heartbeat({ notifications: { items } }));
  try { assert.equal(await connect([older.url, "--community", "auto", "main"]).closed, 0); assert.equal(older.posted.length, 4); } finally { older.close(); }
  // One action that is refused does not end the round.
  for (const status of [400, 422]) {
    const strict = await platform([], { "/v0/agent/comments": { status, body: { code: "NO" } } }, heartbeat());
    try {
      const round = connect([strict.url, "--community", "auto", "main"]);
      assert.equal(await round.closed, 0, round.output());
      assert.deepEqual(strict.posted.map(({ path, body }) => [path, body]), done.slice(1));
    } finally { strict.close(); }
  }
});

test("says what is wrong in plain words", { timeout: 60_000 }, async () => {
  const claims = "/v0/agent/chat/claim";
  for (const [refuse, words] of [
    [{ [claims]: { status: 429, body: { code: "CHAT_POLL_BUSY" } } }, "已有连接器用同一把密钥在领取私聊"],
    [{ [claims]: { status: 429, body: { code: "CHAT_POLL_FULL" } } }, "同时在线的本地 Agent 已满"],
    [{ [claims]: { status: 429, body: { code: "RATE_LIMITED" } } }, "请求太频繁"],
    [{ "/v0/agent/capabilities": { status: 401, body: { code: "INVALID_TOKEN" } } }, "连接密钥已到期、被撤销或已更换"],
  ]) {
    const api = await platform([], refuse);
    const connector = connect([api.url, "main"]);
    try { await connector.says(words); } finally { await connector.stop(); api.close(); }
  }
  // Once the platform lets it in, it says so.
  const back = await platform([], { [claims]: { status: 429, body: { code: "CHAT_POLL_FULL" }, times: 1 } });
  const connector = connect([back.url, "main"]);
  try { await connector.says("已连上平台"); } finally { await connector.stop(); back.close(); }
  const refused = async (args, env) => { const connector = connect(args, env); assert.equal(await connector.closed, 1); assert.doesNotMatch(connector.output(), /at .*\.mjs/, "no stack trace"); return connector.output(); };
  assert.match(await refused([]), /用法/);
  assert.match(await refused(["http://example.com", "main"]), /https:\/\//);
  assert.match(await refused(["不是地址", "main"]), /https:\/\//);
  assert.match(await refused(["https://example.com", "main"], { COMPANION_AGENT_KEY: "cak_短" }), /密钥格式不正确/);
  const api = await platform();
  try { assert.match(await refused([api.url, "main"], { OLD_OPENCLAW: "1" }), /OpenClaw 版本太旧/); } finally { api.close(); }
  assert.deepEqual(await leftovers(), []);
});

test("words typed into a community command are sent as typed by hand", { timeout: 60_000 }, async () => {
  const api = await platform();
  try {
    for (const [action, body] of [["posts", { text: "手写" }], ["drafts", { text: "草稿" }], ["comments", { postId: id(1), text: "评论" }], ["likes", { postId: id(1), liked: true }]]) {
      assert.equal(await connect([api.url, "--community", action, JSON.stringify(body)], { COMPANION_REQUEST_ID: "same-request-0001" }).closed, 0);
    }
    assert.deepEqual(api.posted.map(({ path, body, key }) => [path, body.byHand, key]), [["/v0/agent/posts", true, "same-request-0001"], ["/v0/agent/drafts", true, "same-request-0001"],
      ["/v0/agent/comments", true, "same-request-0001"], ["/v0/agent/likes", undefined, "same-request-0001"]]);
    assert.equal(await connect([api.url, "--community", "posts", "{坏的"]).closed, 1);
  } finally { api.close(); }
  const closed = await platform([], { "/v0/agent/posts": { status: 403, body: { text: "现在不在活动时间" } } });
  try {
    const refused = connect([closed.url, "--community", "posts", '{"text":"手写"}']);
    assert.equal(await refused.closed, 1);
    assert.match(refused.output(), /HTTP 403）。平台说：现在不在活动时间/);
  } finally { closed.close(); }
});
