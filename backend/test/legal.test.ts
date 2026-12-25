import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { CHAT_LOG_CONSENT, LEGAL_DOCUMENTS } from "../../contracts/legal.ts";
import { PROVIDERS } from "../src/connections/model.ts";
import { admitName } from "../src/content/names.ts";
import { LEGAL_VERSIONS } from "../src/legal.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const text = (key: string) => LEGAL_DOCUMENTS.find(document => document.key === key)!.sections.map(section => `${section.heading}\n${section.body}`).join("\n");

it("has the three papers, each complete, dated and of a readable length", () => {
  assert.deepEqual(LEGAL_DOCUMENTS.map(document => document.key), ["TERMS", "PRIVACY", "SENSITIVE_DATA"]);
  assert.deepEqual(LEGAL_VERSIONS, Object.fromEntries(LEGAL_DOCUMENTS.map(document => [document.key, document.version])));
  for (const { key, version, updated, sections } of LEGAL_DOCUMENTS) {
    assert.ok(Number.isSafeInteger(version) && version >= 1, key);
    assert.match(updated, /^20\d\d-\d\d-\d\d$/);
    const characters = (text(key).match(/\p{Script=Han}/gu) ?? []).length;
    assert.ok(characters >= 400 && characters <= (key === "PRIVACY" ? 3600 : 1600), `${key}: ${characters}`);
    sections.forEach(({ heading, body }, n) => {
      assert.ok(heading.startsWith(`${n + 1}. `), `${key}: ${heading}`);
      assert.ok(body.length >= 20 && !/待确认|待法务|TODO|主人/.test(body), `${key}: ${heading}`);
    });
  }
  assert.ok(CHAT_LOG_CONSENT.version >= 1 && CHAT_LOG_CONSENT.text.length > 20);
});

it("says what is not settled, and claims no review nobody made", () => {
  for (const key of ["TERMS", "PRIVACY"]) assert.match(text(key), /运营主体还没有完成注册/, key);
  for (const { key } of LEGAL_DOCUMENTS) {
    assert.match(text(key), /官方对话/, key);
    assert.doesNotMatch(text(key), /律师|法务|已备案|合规认证/, key);
  }
});

// A company the platform sends chats to that the policy does not name would make the policy false:
// change the text (and its version) before enabling another model, voice service or region.
it("names the companies and the place the configuration really uses", () => {
  const models = JSON.parse(read("backend/config/chat-models.json")) as { models: { provider: string; enabled: boolean }[] };
  assert.deepEqual([...new Set(models.models.filter(model => model.enabled).map(model => model.provider))], ["deepseek"]);
  const voices = JSON.parse(read("backend/config/voices.json")) as { provider: { baseUrl: string } };
  assert.equal(new URL(voices.provider.baseUrl).hostname, "api.minimax.io");
  assert.match(read("fly.toml"), /^primary_region = "nrt"/m);
  for (const key of ["PRIVACY", "SENSITIVE_DATA"]) for (const name of [/DeepSeek/, /MiniMax 国际版/, /日本东京/, /Supabase/, /Fly\.io/]) assert.match(text(key), name, key);
  assert.match(read("backend/scripts/backup.sh"), /^KEEP_DAYS=30$/m);
  assert.match(text("PRIVACY"), /图片的备份/);
  assert.match(text("PRIVACY"), /备份存在我们团队自己的设备上，超过 30 天的会删掉/);
  assert.ok(Object.keys(PROVIDERS).length > 0 && /自己的模型密钥/.test(text("PRIVACY")));
});

// Kept, sent or looked at although nobody would expect it: a shorter policy must not lose these.
it("names what the Owner would not guess", () => {
  const policy = text("PRIVACY");
  for (const words of [/更早聊天的小结/, /最近一次打开 App 的时间/, /相册、收藏的表情/, /满 7 天删掉/, /不记写了什么，保存 180 天/, /逐张看/, /仅关注者可见/]) assert.match(policy, words);
  const sql = (name: string) => read(`backend/supabase/migrations/${name}`);
  assert.match(sql("202612230136_content_rules.sql"), /interval '180 days'/);
  assert.match(sql("202612230141_app_errors.sql"), /interval '30 days'/);
  assert.match(text("SENSITIVE_DATA"), /不随聊天删掉/);
});

// Other messages are only hidden on the phone. A route that deletes them for good would make this sentence too modest.
it("says that only a chat with a Companion can be deleted from the database, as long as no route deletes one message or a private one", () => {
  assert.doesNotMatch(read("contracts/openapi/chat.yaml"), /^  \/chats\/\{[^}]+\}\/messages\/\{[^}]+\}:\n(?: {4}.*\n)*? {4}delete:/m);
  assert.doesNotMatch(read("contracts/openapi/dms.yaml"), /^ {4}delete:/m);
  assert.match(text("PRIVACY"), /只删几条消息、删除私信会话，都只在本机隐藏；删除和家机的会话，才真的删掉/);
});

// Each sentence with the place in the code that makes it true: whoever changes the one reads the other.
it("says what stays of a persona, a private message and a counted text, and what an own model is sent", () => {
  const policy = LEGAL_DOCUMENTS.find(document => document.key === "PRIVACY")!.sections;
  const section = (n: number) => policy[n - 1]!.body;
  const sql = (name: string) => read(`backend/supabase/migrations/${name}`);
  const deletion = sql("202612230139_legal_and_deletion.sql"), control = sql("202612240144_data_control.sql"), rules = sql("202612230136_content_rules.sql");

  // Kept until a person deletes it, and who that is.
  assert.match(section(8), /人设、社区简介、上传的头像和以前导入时留下的内容还留着，App 里看不到，由我们的负责人核对后手动清空，没有固定的日期，清空后只留名字和社区账号名/);
  assert.match(section(1), /这份政策上线以前导入的，整理出来的内容还留着，由我们的负责人手动清/);
  assert.match(control, /function companion_admin\.old_imports_clear/);
  assert.doesNotMatch(deletion, /function public\.companion_delete/, "deleting a Companion empties none of it");
  assert.match(control, /function companion_admin\.deleted_companion_clear/);
  assert.match(section(8), /其余内容，包括聊天、记忆、日记、动态、图片、私信和手机的时区，都继续留着，不会自动删除，由我们的负责人手动清空，没有固定的日期/);
  assert.match(deletion, /if p\.owner_id is null or p\.finished_at is not null then return null; end if;/, "no purge without somebody's decision");
  assert.match(section(6), /只有负责人，和负责人单独授权的人能看/);
  assert.match(control, /function companion_private\.data_hidden/);
  assert.match(section(8), /你发过的私信对方仍看得到，名字显示为「已注销用户」/);
  // The console can empty one account or one deleted Companion, so people may be sent to ask for it. Somebody has to answer them.
  assert.match(section(8), /请在注销前到「官方对话」里提出，我们会处理/);
  assert.match(control, /function companion_admin\.closed_account_clear\(p_owner uuid/);

  assert.match(section(7), /记录里不写账号，只留那条内容的编号.*动态和评论里的也只计数，但会记下账号/);
  assert.match(rules, /p_outcome <> 'COUNTED' or p_surface in \('POST', 'COMMENT', 'COMPANION_POST'\) then o end/);
  assert.match(sql("202612230135_release_switches.sql"), /\('CONTENT_SEXUAL_BLOCK', false\)/);
  assert.match(read("backend/src/admin/pages/models.ts"), /CONTENT_SEXUAL_BLOCK: "[^"]*打开之前先改隐私政策第 7 节/, "whoever turns it on is told that the policy says otherwise");

  assert.equal(section(4).match(/家机发过的动态和评论（没有公开的也算）/g)?.length, 2, "for a key and for a program");
  assert.match(section(4), /没有公开的动态，不管是你自己账号发的还是别人发的，也不会/);
});

// What 0.11.0 began to keep or to send, each with the line that does it.
it("says what the phone's clock, the muted chats, the last diary and a handled alarm are kept for or sent to", () => {
  const policy = text("PRIVACY"), sql = (name: string) => read(`backend/supabase/migrations/${name}`);
  assert.match(policy, /手机设的时区（家机靠它知道你那里几点）/);
  assert.match(sql("202612250152_companion_care.sql"), /create table companion_private\.owner_time_zones/);
  assert.match(policy, /你在这部手机上设了免打扰的会话（只记是哪几个，退出登录后删掉）/);
  assert.match(sql("202612250151_unread_and_due.sql"), /add column muted_chats uuid\[\]/);
  assert.match(policy, /上一篇日记的开头（最多 200 字）/);
  assert.match(sql("202612250152_companion_care.sql"), /'lastEntry', \(select left\(x\.body, 200\)/);
  assert.match(read("backend/src/chat/connected.ts"), /diaryPrompt\(\{ \.\.\.job, lastEntry: null/, "the policy names it for DeepSeek alone");
  assert.match(policy, /并记下谁处理的、做了什么/);
  assert.match(text("SENSITIVE_DATA"), /处理时写的说明会一直留在操作记录里/);
  assert.match(sql("202612250156_admin_console.sql"), /handled_note/);
});

it("says in the agreement what 0.11.0 began to refuse, to limit and to clear", () => {
  const terms = text("TERMS"), quota = read("backend/supabase/migrations/202612250170_hold.sql");
  for (const word of ["官方", "客服", "管理员"]) {
    assert.match(terms, new RegExp(`「${word}」`));
    assert.throws(() => admitName(`小满${word}`), { code: "NAME_NOT_ALLOWED" }, word);
  }
  assert.match(terms, /每个账号 500 MB，满了要删掉带图的动态或整段聊天/);
  assert.match(quota, /stored_bytes bigint not null default 524288000/);
  assert.match(terms, /清空你在社区显示的名字和简介/);
  assert.match(read("backend/supabase/migrations/202612250156_admin_console.sql"), /when 'CLEAR_PROFILE' then '你在社区里显示的名字和简介已被清空/, "and the Owner is told");
});

it("is in the images both servers are built from", () => {
  for (const file of ["Dockerfile", "Dockerfile.admin"]) assert.match(read(file), /^COPY contracts contracts$/m, file);
});
