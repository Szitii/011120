import { test } from "node:test";
import assert from "node:assert/strict";
import { createChatClient } from "../src/chat/client.ts";
import type { Wallet, WalletEntry } from "../../contracts/chat.ts";
import { quotaMessage, resetLabel, walletEntryRow } from "../src/wallet/wallet.ts";

const balance = {
  enabled: true, state: "ACTIVE", available: 0, freeCredits: 0, paidCredits: 0,
  reserved: 0, creditsPerCent: 10, priceVersion: "credits/10-per-cent", version: 1,
} satisfies Wallet;

test("wallet is requested using the authenticated read-only route", async () => {
  const client = createChatClient(async <T>(method: string, path: string, body?: unknown) => {
    assert.deepEqual([method, path, body], ["GET", "/v0/wallet", undefined]);
    return balance as T;
  });
  assert.deepEqual(await client.wallet!(), balance);
});

test("what came with server 0.11.0 is asked by its own routes", async () => {
  const asked: unknown[] = [];
  const client = createChatClient(async <T>(method: string, path: string, body?: unknown) => { asked.push([method, path, body]); return {} as T; });
  await client.walletEntries!();
  await client.walletEntries!("2026-12-24T00:00:00+08:00");
  await client.updateMemory!("c", "m", "喝咖啡加糖");
  await client.saveOwnerTimeZone!("Europe/London");
  assert.deepEqual(asked, [["GET", "/v0/wallet/entries", undefined], ["GET", "/v0/wallet/entries?cursor=2026-12-24T00%3A00%3A00%2B08%3A00", undefined],
    ["PATCH", "/v0/companions/c/memories/m", { body: "喝咖啡加糖" }], ["PUT", "/v0/owner/time-zone", { timeZone: "Europe/London" }]]);
});

test("a line of the credits' history says what for, how much and with whom; an unknown kind is shown plainly", () => {
  const today = new Date(2026, 11, 24, 12), at = new Date(2026, 11, 23, 9, 5).toISOString();
  const entry: WalletEntry = { at, kind: "USE", purpose: "DIARY", credits: -1200, running: false, companion: { companionId: "c", displayName: "小满", avatar: null } };
  assert.deepEqual(walletEntryRow(entry, today), { label: "写日记", detail: "-1,200", subtitle: "12月23日 09:05 · 小满" });
  assert.deepEqual(walletEntryRow({ ...entry, kind: "GRANT", purpose: null, credits: 500, companion: null }, today), { label: "赠送", detail: "+500", subtitle: "12月23日 09:05" });
  assert.match(walletEntryRow({ ...entry, running: true }, today).subtitle, /还没结束/);
  assert.deepEqual([walletEntryRow({ ...entry, purpose: "VOICE" as never }, today).label, walletEntryRow({ ...entry, kind: "TIP" as never }, today).label], ["模型调用", "其他变动"]);
});

const refused = { sentAt: "2026-12-24T13:00:00Z", retryable: false };
const soon = Date.parse("2026-12-24T13:05:00Z");
const quota = (wallet?: Wallet, reply = refused, now = soon) => quotaMessage(wallet, reply, now);

test("quota copy distinguishes a confirmed zero balance, outstanding reservations and a frozen wallet", () => {
  assert.match(quota(), /额度限制/);
  assert.match(quota(balance), /没有可用的平台积分/);
  assert.match(quota({ ...balance, reserved: 10 }), /正在结算/);
  assert.match(quota({ ...balance, available: 200, state: "FROZEN" }), /已冻结/);
  assert.match(quota({ ...balance, available: 200 }), /额度限制/);
});

test("free replies come back at the next UTC midnight, said on the phone's clock; once that has passed, they are back", () => {
  const back = new Date("2026-12-25T00:00:00Z");
  const clock = `${String(back.getHours()).padStart(2, "0")}:${String(back.getMinutes()).padStart(2, "0")}`;
  assert.match(quota({ enabled: false }), new RegExp(`免费回复用完了，(?:今天|明天) ${clock} 恢复。在这之前，.*照常能看`));
  assert.equal(quota({ enabled: false, daily: { usedCalls: 200, maxCalls: 200, resetsAt: back.toISOString() } }), quota({ enabled: false }));
  const morning = new Date(back);
  morning.setHours(0, 0, 0, 0);
  assert.equal(resetLabel(+back, +morning), `今天 ${clock}`);
  assert.equal(resetLabel(+back, +morning - 1), `明天 ${clock}`);
  assert.match(quota({ enabled: false }, refused, +back), /已经恢复.*再发一句/);
  assert.doesNotMatch(quota({ enabled: false }, refused, +back), /在这之前/);
  assert.match(quota({ enabled: false }, { ...refused, retryable: true }, +back), /已经恢复.*重新请求/);
  // The next day's are used up too, by another Companion. What was read before midnight says nothing about today.
  const usedUp = (resetsAt: string) => quota({ enabled: false, daily: { usedCalls: 200, maxCalls: 200, resetsAt } }, refused, +back + 60_000);
  assert.match(usedUp("2026-12-26T00:00:00Z"), new RegExp(`免费回复用完了，明天 ${clock} 恢复`));
  assert.match(usedUp(back.toISOString()), /已经恢复/);
});
