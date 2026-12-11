/**
 * 活人感测试: runs the fixed conversations in backend/eval/aliveness/cases.json against one catalog
 * model, through the same prompt the server writes (replyPrompt) and the same provider call, and
 * writes a Markdown report. Uses the real API key from the environment, so it COSTS MONEY (see
 * docs/manual/CHAT_MODELS.md, 活人感测试). Nothing is written to the database. Keys are never printed.
 *
 *   DEEPSEEK_API_KEY=... npm run eval:aliveness
 *   DEEPSEEK_API_KEY=... npm run eval:aliveness -- --model deepseek-v4-pro --runs 3 --judge deepseek-v4-pro
 *
 * Options: --model <id> (default: the catalog default), --runs <n> (default 2), --judge <id>,
 * --only <id,id>, --out <file.md>, --cases <file.json>, --texts <file.json> (家机说明 as reworded in
 * the console, {"CHAT_STYLE": "..."}; default: the built-in wording).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { bubblesOf, checkReply, claimOf, judgePrompt, loadCases, parseJudged, renderReport, type CaseResult, type Run } from "../eval/aliveness/aliveness.ts";
import { ChatCatalog, type CatalogModel } from "../src/chat/models.ts";
import { replyPrompt } from "../src/chat/prompt.ts";
import { usablePromptTexts } from "../src/chat/prompt-texts.ts";
import { createModelCaller } from "../src/chat/providers.ts";

/** The server's own limits for one reply (platform.ts REPLY_TOKENS). */
const REPLY_TOKENS = 2_000;
const JUDGE_TOKENS = 300;
const PARALLEL = 4;

const { values } = parseArgs({ options: {
  model: { type: "string" }, runs: { type: "string", default: "2" }, judge: { type: "string" }, only: { type: "string" },
  out: { type: "string" }, cases: { type: "string" }, texts: { type: "string" },
} });
const catalog = ChatCatalog.load();
const pick = (id: string | undefined, what: string): CatalogModel => {
  const model = id === undefined ? catalog.defaultModel() : catalog.models.find(m => m.id === id);
  if (!model) throw new Error(`${what}: ${id ?? "默认模型"} 不在清单里或没有可用的 Key。清单里有：${catalog.models.map(m => m.id).join(", ")}`);
  if (!catalog.usable(model)) throw new Error(`${what}: ${model.id} 在清单里关着，或者它的 Key（${catalog.provider(model).apiKeyEnv}）没有设置。`);
  return model;
};
const model = pick(values.model, "--model");
const judge = values.judge === undefined ? null : pick(values.judge, "--judge");
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error("--runs 要是 1 到 10 的整数");
const file = loadCases(values.cases);
const only = values.only?.split(",").map(id => id.trim()).filter(Boolean);
const cases = only ? file.cases.filter(test => only.includes(test.id)) : file.cases;
if (only && cases.length !== only.length) throw new Error(`--only 里有不存在的用例。用例有：${file.cases.map(test => test.id).join(", ")}`);
const texts = values.texts === undefined ? {} : usablePromptTexts(JSON.parse(readFileSync(values.texts, "utf8")));
const startedAt = new Date();
const out = values.out ?? `eval-out/aliveness-${model.id.replace(/[^A-Za-z0-9.-]/g, "_")}-${startedAt.toISOString().replace(/[:.]/g, "-")}.md`;

const call = createModelCaller(catalog);
let inputTokens = 0, outputTokens = 0, costCents = 0;
const ask = async (which: CatalogModel, prompt: { system: string; user: string }, maxTokens: number, purpose: "reply" | "other"): Promise<string> => {
  // "reply" gets the catalog's reply sampling (temperature), exactly like a real chat reply.
  const result = await call(which, { ...prompt, maxTokens, purpose, signal: AbortSignal.timeout(90_000) });
  inputTokens += result.inputTokens;
  outputTokens += result.outputTokens;
  costCents += catalog.cost(which, result.inputTokens, result.outputTokens);
  if (result.refused) throw new Error("模型拒绝回答");
  return result.text;
};
const reason = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : "unknown error").slice(0, 200);

const jobs = cases.flatMap(test => Array.from({ length: runs }, () => test));
const done = new Map<string, Run[]>();
let finished = 0;
console.error(`活人感测试：${model.id}，${cases.length} 个用例 × ${runs} 次${judge ? `，评审 ${judge.id}` : ""}`);
for (let i = 0; i < jobs.length; i += PARALLEL) {
  await Promise.all(jobs.slice(i, i + PARALLEL).map(async test => {
    const name = file.personas[test.persona]!.name;
    const { turn, memories, now } = claimOf(file, test, model.id);
    let run: Run;
    try {
      const raw = await ask(model, replyPrompt(turn, memories, texts, now), REPLY_TOKENS, "reply");
      const bubbles = bubblesOf(raw, name);
      run = { raw, bubbles, checked: checkReply(test, bubbles, name) };
      if (judge) {
        try { run.judged = parseJudged(await ask(judge, judgePrompt(file, test, bubbles), JUDGE_TOKENS, "other")); } catch { run.judged = null; }
      }
    } catch (error) {
      run = { raw: "", bubbles: [], checked: { bubbles: 0, chars: 0, voiced: 0, issues: [] }, error: reason(error) };
    }
    done.set(test.id, [...(done.get(test.id) ?? []), run]);
    finished += 1;
    console.error(`  ${finished}/${jobs.length} ${test.id}${run.error ? ` 失败：${run.error}` : run.checked.issues.length > 0 ? ` 有问题：${run.checked.issues.join("；")}` : ""}`);
  }));
}

const results: CaseResult[] = cases.map(test => ({ test, runs: done.get(test.id) ?? [] }));
const report = renderReport({ model: model.id, judge: judge?.id ?? null, runs, startedAt, costCents, inputTokens, outputTokens,
  texts: values.texts === undefined ? "内置的默认文字（后台改过的不算）" : `来自 ${values.texts}` }, results, file);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, report);
console.error(`报告：${out}（输入 ${inputTokens} token，输出 ${outputTokens} token，约 ${costCents.toFixed(2)} 美分）`);
