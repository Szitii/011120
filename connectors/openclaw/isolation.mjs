import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function json(bin, args, options) {
  const { stdout } = await exec(bin, args, { timeout: 15_000, maxBuffer: 1_000_000, ...options });
  return JSON.parse(stdout);
}

async function copyContext(source, target, optional = false) {
  const file = await lstat(source).catch(error => {
    if (optional && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!file) return;
  if (!file.isFile() || file.size > 64_000) throw new Error("人格或记忆文件须为普通文本文件，且小于 64 KB。");
  await writeFile(target, await readFile(source, "utf8"), { mode: 0o600 });
}

// Import only the selected provider's credential rows. Never attach or copy the source session database.
async function importModelAuth(source, stateSource, modelDir, provider) {
  const stores = [
    [join(stateSource, "state", "openclaw.sqlite"), "auth_profile_stores"],
    [join(source, "openclaw-agent.sqlite"), "auth_profile_store"],
  ];
  const profiles = {};
  for (const [path, table] of stores) {
    if (!await lstat(path).catch(error => { if (error.code !== "ENOENT") throw error; })) continue;
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'").get(table)) continue;
      const row = db.prepare(`SELECT store_json FROM ${table} WHERE store_key = 'primary'`).get();
      if (!row) continue;
      for (const [id, entry] of Object.entries(JSON.parse(row.store_json).profiles ?? {})) {
        if (entry.provider === provider) profiles[id] = entry;
      }
    } finally {
      db.close();
    }
  }
  if (!Object.keys(profiles).length) return;
  const { DatabaseSync } = await import("node:sqlite");
  const target = join(modelDir, "openclaw-agent.sqlite");
  const db = new DatabaseSync(target);
  try {
    db.exec("CREATE TABLE auth_profile_store (store_key TEXT NOT NULL PRIMARY KEY, store_json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
    await chmod(target, 0o600);
    db.prepare("INSERT INTO auth_profile_store VALUES ('primary', ?, ?)").run(JSON.stringify({ version: 1, profiles }), Date.now());
  } finally {
    db.close();
  }
}

export async function isolateOpenClaw(bin, agent, sourceEnv, memory) {
  let agents;
  try {
    agents = await json(bin, ["agents", "list", "--json"], { env: sourceEnv });
  } catch {
    throw new Error("无法读取 OpenClaw 家机列表。请确认 OpenClaw 可用，并先运行 openclaw agents list。");
  }
  const selected = Array.isArray(agents) && agents.find(item => item.id === agent);
  if (!selected) throw new Error("找不到所选 OpenClaw Agent。请运行 openclaw agents list，替换连接指令末尾的 Agent ID。");
  if (!isAbsolute(selected.workspace ?? "") || !isAbsolute(selected.agentDir ?? "")
    || !/^[a-z0-9_-]+\/.+$/i.test(selected.model ?? "")) {
    throw new Error("无法确定所选 Agent 的工作区或模型。请先确认该 Agent 已配置明确的提供商和模型。");
  }
  const provider = selected.model.split("/")[0];
  let providerConfig;
  try {
    providerConfig = await json(bin, ["config", "get", `models.providers.${provider}`, "--json"], { env: sourceEnv });
  } catch (error) {
    if (!/config path not found|path not found|not found/i.test(error.stderr ?? "")) {
      throw new Error("无法读取所选模型配置。请先运行 openclaw config validate。");
    }
  }

  const root = await mkdtemp(join(tmpdir(), "companion-openclaw-"));
  const workspace = join(root, "workspace");
  const modelDir = join(root, "agents", "companion", "agent");
  const configPath = join(root, "openclaw.json");
  const dispose = () => rm(root, { recursive: true, force: true });
  try {
    await mkdir(workspace, { mode: 0o700 });
    await mkdir(modelDir, { recursive: true, mode: 0o700 });
    for (const name of ["SOUL.md", "IDENTITY.md"]) {
      await copyContext(join(selected.workspace, name), join(workspace, name), true);
    }
    if (memory) await copyContext(memory, join(workspace, "MEMORY.md"));

    const config = {
      agents: { defaults: { workspace, model: selected.model, skipBootstrap: true, memorySearch: { enabled: false } },
        list: [{ id: "companion", workspace, agentDir: modelDir, tools: { deny: ["*"] }, skills: [] }] },
      tools: { deny: ["*"], elevated: { enabled: false } },
      plugins: { enabled: false },
      hooks: { internal: { enabled: false } },
      commands: { text: false, native: false, nativeSkills: false },
      ...(providerConfig ? { models: { providers: { [provider]: providerConfig } } } : {}),
    };
    await writeFile(configPath, JSON.stringify(config), { mode: 0o600 });
    const stateSource = sourceEnv.OPENCLAW_STATE_DIR ?? join(sourceEnv.OPENCLAW_HOME ?? homedir(), ".openclaw");
    await importModelAuth(selected.agentDir, stateSource, modelDir, provider);
    const apiKey = providerConfig?.apiKey;
    const providerEnv = provider.toUpperCase().replace(/-/g, "_");
    const modelKeys = new Set([`${providerEnv}_API_KEY`, `${providerEnv}_TOKEN`, `${providerEnv}_API_TOKEN`]);
    if (apiKey?.source === "env" && /^[A-Z_][A-Z0-9_]*(?:KEY|TOKEN)$/.test(apiKey.id)
      && !/^(?:OPENCLAW|NODE|COMPANION|DYLD|LD)_/.test(apiKey.id)) modelKeys.add(apiKey.id);
    const modelEnv = Object.fromEntries(Object.entries(sourceEnv).filter(([key]) =>
      ["PATH", "TMPDIR", "LANG", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"].includes(key)
      || modelKeys.has(key)));
    const env = { ...modelEnv, HOME: root, USERPROFILE: root, OPENCLAW_HOME: root,
      OPENCLAW_STATE_DIR: root, OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_SKIP_CHANNELS: "1" };
    const run = { cwd: workspace, env };
    // Verify the effective runtime config rather than the source Agent's policies.
    await exec(bin, ["config", "validate"], { ...run, timeout: 15_000, maxBuffer: 64_000 });
    const [tools, plugins] = await Promise.all([
      json(bin, ["config", "get", "tools", "--json"], run),
      json(bin, ["config", "get", "plugins.enabled", "--json"], run),
    ]);
    if (!Array.isArray(tools?.deny) || !tools.deny.includes("*") || tools.elevated?.enabled !== false || plugins !== false) {
      throw new Error("无法确认隔离环境的工具限制。私聊尚未开始。");
    }
    return { ...run, dispose };
  } catch (error) {
    await dispose();
    if (error.message.startsWith("人格或记忆") || error.message.startsWith("无法确认")) throw error;
    throw new Error("无法建立 OpenClaw 私聊隔离环境。请检查本地 OpenClaw 版本、模型认证及选中的记忆文件；私聊尚未开始。");
  }
}
