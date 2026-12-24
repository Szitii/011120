import type { ChatMessage, ChatShareInput } from "../../../contracts/chat.ts";
import type { CommunityActor } from "../../../contracts/community.ts";
import { ApiProblemError, commonRefusal } from "../adapters/real-api.ts";
import { structuredShareInput } from "../community/share-message.ts";
import { dmErrorMessage } from "../dms/permission.ts";
import { decodeRecord, displayChatContent, FAVORITE_STICKER_BODY, RECORD_PREFIX } from "./chat-content.ts";

export type ForwardRecipient = {
  dmId?: string;
  personId?: string;
  key: string;
  name: string;
  avatar?: string | null;
  chatId?: string;
  companionId?: string;
};

export function excludeLoadedDirectoryPeople(
  loaded: readonly ForwardRecipient[],
  directoryPeople: readonly CommunityActor[],
): ForwardRecipient[] {
  return directoryPeople
    .filter(person => !loaded.some(item => item.personId === person.id))
    .map(person => ({
      key: `person:${person.id}`,
      name: person.displayName,
      avatar: person.avatar,
      personId: person.id,
    }));
}

export function resolveForwardTarget(
  known: readonly ForwardRecipient[],
  selected: ForwardRecipient | undefined,
  allowDirectoryDm: boolean,
): ForwardRecipient | undefined {
  if (!selected) return undefined;
  return known.find(item => item.key === selected.key)
    ?? (allowDirectoryDm && selected.personId && !selected.dmId ? selected : undefined);
}

export type ForwardMode = "each" | "merged";
export type ForwardPayload = { body: string; share?: ChatShareInput };
export type ForwardSource = { message: ChatMessage; speaker: string };

export function forwardPayloads(source: ForwardSource[], ids: string[], mode: ForwardMode, limit: number) {
  if (!ids.length || ids.length !== new Set(ids).size) throw Error("请重新选择消息。");
  const byId = new Map(source.map(entry => [entry.message.id, entry]));
  const lines: [string, string][] = [];
  const payloads: ForwardPayload[] = [];
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || entry.message.status !== "SENT") throw Error("消息已失效，请重新选择。");
    const m = entry.message;
    if (m.action || m.audio || m.images?.length || m.body === FAVORITE_STICKER_BODY) {
      throw Error("暂不支持转发图片、表情包、语音或互动消息，请取消选择后再试。");
    }
    const { text, forwarded, record } = displayChatContent(m.body, m.share);
    if (forwarded) {
      if (!forwarded.available) throw Error("动态已失效。");
      if (mode === "merged") throw Error("动态卡片请使用逐条转发。");
      const { share } = structuredShareInput(forwarded.share, forwarded.note);
      payloads.push({ body: forwarded.note, share });
    } else {
      if (!text.trim() || text.includes("[011120")) throw Error("所选内容暂不可转发。");
      if (record && mode === "merged") throw Error("已有聊天记录请逐条转发。");
      payloads.push({ body: record ? m.body! : text });
      lines.push([Array.from(entry.speaker.replace(/\s+/g, " ").trim() || "用户").slice(0, 40).join(""), text]);
    }
  }
  const result = mode === "each" ? payloads : [{ body: RECORD_PREFIX + JSON.stringify(lines) }];
  if (payloads.some(item => Array.from(item.body).length > limit)) {
    throw Error(`单条消息超过目标会话的 ${limit} 字上限，请取消选择该条，或复制后分段发送。`);
  }
  if (mode === "merged" && Array.from(result[0].body).length > limit) {
    throw Error(`合并后超过目标会话的 ${limit} 字上限，请减少选择或改用逐条转发。`);
  }
  if (mode === "merged" && !decodeRecord(result[0].body)) throw Error("无法生成聊天记录，请检查所选内容。");
  return result;
}

/** Why a forward stopped after `sent` of `total` messages. */
export function forwardFailure(error: unknown, sent: number, total: number, toPerson: boolean): string {
  const confirmed = `已确认 ${sent}/${total} 条`;
  const refusal = commonRefusal(error)?.title;
  if (refusal) return sent ? `${confirmed}。${refusal}` : refusal;
  if (!sent && toPerson && error instanceof ApiProblemError) return dmErrorMessage(error.code);
  return `${confirmed}，重试将从未确认的消息继续。`;
}

export async function sendInOrder(payloads: ForwardPayload[], attempt: { keys: string[]; next: number },
  send: (payload: ForwardPayload, key: string) => Promise<void>, valid: () => boolean) {
  while (attempt.next < payloads.length) {
    if (!valid()) throw Error("消息或会话已变化。");
    await send(payloads[attempt.next], attempt.keys[attempt.next]);
    attempt.next++;
  }
}
