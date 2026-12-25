import type { ChatMessage, Wallet, WalletEntry } from "../../../contracts/chat.ts";
import { chatTimeDivider } from "../chat/message-time.ts";

const DAY_MS = 86_400_000;

/** The free replies are counted by the UTC day: they are back at its end, 08:00 in Beijing. */
const freeRepliesBack = (at: number) => (Math.floor(at / DAY_MS) + 1) * DAY_MS;

/** On this phone's clock, for a moment within the next 24 hours. */
export function resetLabel(at: number, now: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date.toDateString() === new Date(now).toDateString() ? "今天" : "明天"} ${time}`;
}

/** None of these asks a model; a reminder that is due comes in fixed words then. */
const MEANWHILE = "在这之前，聊天记录、日记和社区都照常能看，设好的提醒也会到点发。";

export function quotaMessage(wallet: Wallet | undefined, reply: Pick<ChatMessage, "sentAt" | "retryable">, now: number): string {
  if (!wallet) return "本次回复已达额度限制，请稍后再试。";
  if (!wallet.enabled) {
    const back = freeRepliesBack(Date.parse(reply.sentAt)), { daily } = wallet;
    const usedUpAgain = !!daily && daily.usedCalls >= daily.maxCalls && Date.parse(daily.resetsAt) > now;
    if (now >= back && !usedUpAgain) return `当时免费回复用完了，现在已经恢复。${reply.retryable ? "可以重新请求回复。" : "再发一句就能接着聊。"}`;
    return `今天的免费回复用完了，${resetLabel(daily ? Date.parse(daily.resetsAt) : back, now)} 恢复。${MEANWHILE}`;
  }
  if (wallet.state === "FROZEN") return "平台积分钱包已冻结。";
  if (wallet.available === 0) {
    return wallet.reserved > 0 ? "当前没有可用积分，部分积分正在结算。" : "当前没有可用的平台积分。";
  }
  return "本次回复已达额度限制。请查看平台积分或稍后再试。";
}

const USES: Record<string, string> = { CHAT: "回复", DIARY: "写日记", POST: "写动态", MEMORY: "整理记忆", LIFE: "TA 自己的一天" };
const KINDS: Record<string, string> = { GRANT: "赠送", PURCHASE: "购买", REFUND: "退款", ADJUST: "官方调整" };

/** One line of the credits' history. A kind or a use this version does not know yet is shown plainly. */
export function walletEntryRow({ at, kind, purpose, credits, running, companion }: WalletEntry, today = new Date()) {
  return {
    label: kind === "USE" ? USES[purpose ?? ""] ?? "模型调用" : KINDS[kind] ?? "其他变动",
    detail: `${credits > 0 ? "+" : ""}${credits.toLocaleString("zh-CN")}`,
    subtitle: [chatTimeDivider(at, undefined, today), companion?.displayName, running ? "还没结束，数字可能变" : undefined].filter(Boolean).join(" · "),
  };
}
