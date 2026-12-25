import { extendedImportAvailability } from "../connection-client.ts";
import { importCardName, prepareImportCard, sendableCard, worldBookCard, worldBookEntries, type SendableCard } from "../import-card.ts";
import { CARD_SIZE_MESSAGE } from "./import-message.ts";

/** What a card's words come to: one to send, one to send after asking (`ask`), one without a name, or why not. */
export type CardOutcome = { card: SendableCard; ask?: string } | { nameless: true } | { refused: string };

/** `typedName`: the name written next to the card, over the one in it. `currentName`: of the companion it is for, "" for a new one. */
export function readCardText(value: string, { typedName, currentName, recentServer }: { typedName: string; currentName: string; recentServer: boolean }): CardOutcome {
  const normalized = value.replace(/^\uFEFF/, "").trim();
  let payload: unknown;
  try {
    payload = JSON.parse(normalized);
  } catch {
    return { refused: /^(?:\{|\[)/.test(normalized)
      ? "这份角色卡格式不完整。请重新选择文件或粘贴完整内容。"
      : extendedImportAvailability().message };
  }
  const worldBook = worldBookEntries(payload);
  if (worldBook) {
    if (!currentName) return { refused: "这是世界书，不是角色卡。先把 TA 建好，再在 TA 的主页点「更新导入资料」，选「角色卡」带进来。" };
    const book = worldBookCard(worldBook, typedName.trim() || currentName, recentServer);
    return book ? { card: book } : { refused: CARD_SIZE_MESSAGE };
  }
  const prepared = prepareImportCard(payload, typedName);
  if (!prepared) return { refused: "请选择包含一位家机资料的角色卡。" };
  const card = sendableCard(prepared.card, recentServer);
  if (!card) return { refused: CARD_SIZE_MESSAGE };
  if (!importCardName(card.card)) return { nameless: true };
  return { card, ...(prepared.partial && { ask: prepared.partial }) };
}
