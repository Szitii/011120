import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const web = "http://localhost:8081";
const previewApi = "http://127.0.0.1:8789";
const api = process.env.LOCAL_AGENT_E2E_API ?? "http://127.0.0.1:8790";
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/);
const owner = "companion-social-stage1-owner";
const health = await fetch(api + "/healthz").then(response => response.json());
assert.equal(health.mode, "stage1-mobile-dev");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const fixture = await mkdtemp(join(tmpdir(), "local-agent-onboarding-"));
const adapter = join(fixture, "agent-reply");
await writeFile(adapter, "#!/bin/sh\ntest -n \"$COMPANION_CHAT_SESSION\" && test -z \"$COMPANION_AGENT_KEY\" || exit 1\nprintf '自建回复：'\ncat\n", { mode: 0o700 });

async function clean(path) {
  const response = await fetch(api + path, { method: "DELETE", headers: {
    Authorization: `Bearer ${owner}`, "Idempotency-Key": randomUUID(),
  } });
  assert.ok(response.ok, `Could not clean test resource (${response.status})`);
}

async function ownerRequest(path, body) {
  const response = await fetch(api + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${owner}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.ok(response.ok, `Local chat request failed (${response.status})`);
  return response.json();
}

function user(page) {
  return {
    button: name => page.getByRole("button", { name, exact: true }),
    text: name => page.getByText(name, { exact: true }),
    tab: name => page.getByRole("tab", { name, exact: true }),
  };
}

try {
  const context = await browser.newContext({ viewport: { width: 420, height: 850 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  await page.route(`${previewApi}/**`, route => route.continue({ url: route.request().url().replace(previewApi, api) }));
  const ui = user(page);
  await page.goto(web);
  await ui.tab("我的").click();
  await ui.button("添加家机").click();
  for (const entry of ["挑一个模板", "导入人设与记忆", "从零创建", "连接已有 Agent"]) await ui.text(entry).waitFor();
  const creationRequests = [];
  page.on("request", request => {
    if (request.url().includes("/v0/companion-imports") && request.method() === "POST") creationRequests.push(request);
  });
  await ui.text("连接已有 Agent").click();
  const roster = await ownerRequest("/v0/companions");
  await page.getByRole("button").filter({ has: ui.text(roster.items[0].displayName) }).filter({ has: ui.text("已有身份") }).click();
  const createBinding = ui.button("生成连接密钥").or(ui.button("重新绑定"));
  await createBinding.waitFor();
  assert.equal(creationRequests.length, 0);
  let binding;
  let connector;
  try {
    async function create(button) {
      const [response] = await Promise.all([
        page.waitForResponse(result => result.request().method() === "POST" && result.url().endsWith("/agent-keys")),
        ui.button(button).click(),
      ]);
      assert.equal(response.status(), 201);
      const key = await response.json();
      assert.deepEqual(key.scopes, ["LOCAL_BINDING"]);
      return key;
    }
    binding = await create(await ui.button("生成连接密钥").isVisible() ? "生成连接密钥" : "重新绑定");
    await ui.button("复制连接密钥").click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), binding.token);
    await ui.button("复制连接指令").click();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /connect\.mjs.* main$/);
    await ui.button("其他自建 Agent").click();
    await ui.button("复制连接指令").click();
    const command = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(command, /--command \.\/agent-reply$/);
    assert.ok(!command.includes(binding.token));
    await ui.button("关闭密钥").click();
    for (const name of ["收取新私聊", "回复私聊", "浏览社区及通知"]) {
      const control = page.getByRole("switch", { name });
      assert.equal(await control.isChecked(), false);
      const [updated] = await Promise.all([
        page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(binding.id)),
        control.click(),
      ]);
      assert.equal(updated.status(), 200);
      assert.equal((await updated.json()).id, binding.id);
    }
    connector = spawn(process.execPath, ["connectors/openclaw/connect.mjs", api, "--command", adapter], {
      env: { ...process.env, COMPANION_AGENT_KEY: binding.token }, stdio: "ignore",
    });
    await ui.text("连接成功 · 本地 Agent 在线").waitFor();
    await ui.button("完成接入").waitFor();
    const chat = await ownerRequest("/v0/chats", { companionIds: [binding.companionId] });
    const body = `本地回声 ${randomUUID().slice(0, 8)}`;
    await ownerRequest(`/v0/chats/${chat.id}/messages`, { body });
    let received = false;
    for (let count = 0; count < 65 && !received; count++) {
      const timeline = await ownerRequest(`/v0/chats/${chat.id}`);
      received = timeline.items.some(item => item.body === `自建回复：${body}`);
      if (!received) await delay(400);
    }
    assert.ok(received, "自建 Agent 的回复没有出现在原私聊");
    const oldBinding = binding;
    await ui.button("重新生成密钥").click();
    const [rotation] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(oldBinding.id)),
      ui.button("确认重新生成").click(),
    ]);
    assert.equal(rotation.status(), 201);
    binding = await rotation.json();
    assert.notEqual(binding.id, oldBinding.id);
    const capabilities = token => fetch(api + "/v0/agent/capabilities", { headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await capabilities(oldBinding.token)).status, 401);
    assert.deepEqual(new Set((await (await capabilities(binding.token)).json()).scopes),
      new Set(["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY", "COMMUNITY_READ"]));
    await ui.button("复制连接密钥").click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), binding.token);
    await ui.button("断开连接").click();
    await ui.button("确认断开").click();
    const firstKey = binding.id;
    binding = await create("重新绑定");
    assert.notEqual(binding.id, firstKey);
    assert.equal(creationRequests.length, 0);
    console.log("已有身份、复制密钥及指令、自建连接器上线和原私聊回复、重新生成保留授权、旧密钥失效、断开与重新绑定：通过");
  } finally {
    connector?.kill();
    if (binding) await clean(`/v0/companions/${binding.companionId}/agent-keys/${binding.id}`);
    await context.close();
  }

  const fresh = await browser.newPage({ viewport: { width: 420, height: 850 } });
  const freshUi = user(fresh);
  await fresh.route(`${previewApi}/**`, route => route.continue({ url: route.request().url().replace(previewApi, api) }));
  await fresh.goto(web);
  await freshUi.tab("我的").click();
  await freshUi.button("添加家机").click();
  await freshUi.text("连接已有 Agent").click();
  const initial = (await ownerRequest("/v0/companions")).items.length;
  const name = `本地验收 ${randomUUID().slice(0, 8)}`;
  await fresh.getByRole("textbox", { name: "平台显示名称" }).fill(name);
  const [importRequest, approved] = await Promise.all([
    fresh.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/companion-imports")),
    fresh.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/approve")),
    freshUi.button("创建身份并继续").click(),
  ]);
  assert.deepEqual(importRequest.postDataJSON(), { name });
  assert.ok(approved.ok());
  const identity = await approved.json();
  const keys = `/v0/companions/${identity.companionId}/agent-keys`;
  let localConnector;
  let model;
  try {
    const created = (await ownerRequest("/v0/companions")).items;
    assert.equal(created.length, initial + 1);
    assert.equal(created.find(item => item.companionId === identity.companionId).displayName, name);
    await freshUi.button("生成连接密钥").waitFor();
    for (const label of ["收取新私聊", "回复私聊"]) await fresh.getByRole("switch", { name: label }).click();
    const [issued] = await Promise.all([
      fresh.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(keys)),
      freshUi.button("生成连接密钥").click(),
    ]);
    const binding = await issued.json();
    assert.equal(issued.status(), 201);
    await fresh.reload();
    await freshUi.tab("我的").click();
    await freshUi.button("添加家机").click();
    await freshUi.text("连接已有 Agent").click();
    await freshUi.button("刷新连接状态").click();
    await freshUi.text("已刷新连接状态。").waitFor();
    assert.equal(await freshUi.button("完成接入").count(), 0);
    assert.equal((await ownerRequest("/v0/companions")).items.length, initial + 1);

    const replyText = "已从独立家机回复";
    let args = [api, "--command", adapter];
    let env = process.env;
    if (process.env.TEST_OPENCLAW) {
      const workspace = join(fixture, "workspace");
      const config = join(fixture, "openclaw.json");
      await mkdir(workspace);
      const calls = [];
      model = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        calls.push(JSON.parse(Buffer.concat(chunks).toString()));
        response.writeHead(200, { "Content-Type": "text/event-stream" });
        for (const delta of [{ role: "assistant", content: replyText }, {}]) {
          response.write(`data: ${JSON.stringify({ id: "e2e", object: "chat.completion.chunk", created: 0,
            model: "fixture", choices: [{ index: 0, delta, finish_reason: delta.content ? null : "stop" }] })}\n\n`);
        }
        response.end("data: [DONE]\n\n");
      });
      model.calls = calls;
      await new Promise(resolve => model.listen(0, "127.0.0.1", resolve));
      await writeFile(config, JSON.stringify({
        agents: { defaults: { workspace, model: "fixture/fixture" }, list: [{ id: "main", tools: { allow: ["exec"] } }] },
        models: { providers: { fixture: { baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "e2e-only-key",
          api: "openai-completions", models: [{ id: "fixture", name: "Fixture" }] } } },
      }), { mode: 0o600 });
      args = [api, "main"];
      env = { PATH: process.env.PATH, HOME: fixture, OPENCLAW_HOME: fixture, OPENCLAW_STATE_DIR: fixture,
        OPENCLAW_CONFIG_PATH: config, OPENCLAW_BIN: process.env.TEST_OPENCLAW };
    }
    localConnector = spawn(process.execPath, ["connectors/openclaw/connect.mjs", ...args], {
      env: { ...env, COMPANION_AGENT_KEY: binding.token }, stdio: "ignore",
    });
    await freshUi.text("连接成功 · 本地 Agent 在线").waitFor({ timeout: 60_000 });
    const listedBinding = (await ownerRequest(keys)).items.find(item => item.id === binding.id);
    assert.ok(listedBinding.lastChatReadyAt, "Claim updated the persisted readiness timestamp");
    await freshUi.button("完成接入").click();
    await freshUi.button(`打开 ${name} 的主页`).waitFor();
    await freshUi.button("开始聊天").click();
    const message = "验证首次私聊收发";
    await fresh.getByPlaceholder("发消息…").fill(message);
    await freshUi.button("发送消息").click();
    await freshUi.text(model ? replyText : `自建回复：${message}`).waitFor({ timeout: 80_000 });
    if (model) assert.deepEqual(model.calls.at(-1).tools ?? [], []);
    const final = (await ownerRequest("/v0/companions")).items;
    assert.equal(final.length, initial + 1);
    assert.equal(final.find(item => item.companionId === identity.companionId).displayName, name);
    console.log(`真实数据库创建、重新加载恢复、自动在线、完成进入小家及首条私聊（${model ? "OpenClaw" : "自建连接器"}）：通过`);
  } finally {
    if (localConnector?.exitCode === null) {
      const closed = once(localConnector, "close");
      localConnector.kill();
      await closed;
    }
    model?.close();
    await clean(`/v0/companions/${identity.companionId}`);
  }
} finally {
  await browser.close();
  await rm(fixture, { recursive: true, force: true });
}
