import type { ChatLogFormat, ChatLogSpeaker, ImportReview } from "../contracts.ts";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api.ts";

export const CHAT_LOG_CHAR_LIMIT = 4_194_304;
export const CHAT_LOG_BYTE_LIMIT = CHAT_LOG_CHAR_LIMIT + 512 * 1024;
export const CHAT_LOG_MIN_MESSAGES = 30;

const CHAT_LOG_FORMAT_LABELS: Record<ChatLogFormat, string> = {
  WEFLOW_JSON: "WeFlow JSON",
  WEFLOW_CHATLAB: "WeFlow ChatLab",
  WECHATMSG_CSV: "留痕 CSV",
  QQ_EXPORTER: "QQChatExporter",
  TELEGRAM_JSON: "Telegram JSON",
  WHATSAPP_TEXT: "WhatsApp 文本",
  PLAIN_JSON: "通用 JSON",
  PLAIN_TEXT: "纯文本记录",
};

export function formatChatLogFormatLabel(format: ChatLogFormat | string): string {
  return CHAT_LOG_FORMAT_LABELS[format as ChatLogFormat] ?? "聊天记录";
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export const CHAT_LOG_SIZE_MESSAGE = "聊天记录过大，请截取近期对话。上传内容含格式转义最多 4.5 MB。";

const JSON_CHUNK_LENGTH = 64 * 1024;

export function isOversizedChatLog(text: string, reportedBytes?: number, fields?: { speaker: string; name?: string; consent?: true }): boolean {
  if ((reportedBytes ?? 0) > CHAT_LOG_BYTE_LIMIT || text.length > CHAT_LOG_CHAR_LIMIT) return true;
  // Escaped controls can take six bytes each. Count the actual wire body near the limit.
  const overhead = utf8ByteLength(JSON.stringify({ text: "", ...fields }));
  if (text.length * 6 + overhead <= CHAT_LOG_BYTE_LIMIT) return false;
  // Bound temporary allocations even when nearly every character needs escaping.
  let remaining = CHAT_LOG_BYTE_LIMIT - overhead;
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + JSON_CHUNK_LENGTH, text.length);
    // JSON.stringify escapes lone surrogates, so keep each valid pair together.
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    remaining -= utf8ByteLength(JSON.stringify(text.slice(start, end))) - 2;
    if (remaining < 0) return true;
    start = end;
  }
  return remaining < 0;
}

export function fromChatLog(review: Pick<ImportReview, "chatLog" | "parserVersion">) {
  return !!review.chatLog || review.parserVersion?.startsWith("chat-log/");
}

const NEW_COMPANION_FIELDS = new Set([
  "body", "identitySummary", "personaTraits", "speakingStyle", "values",
  "boundaries", "aspirations", "dialogueExamples", "description", "personality", "worldEntry",
]);

type Candidate = NonNullable<NonNullable<ImportReview["draft"]>["candidates"]>[number];

/** Passed the server's check, so it is the reader's to take along or leave. */
export const canKeep = (item: Candidate) => item.approvable && item.value != null;

/** How many of them are not ticked, and so stay behind. */
export function leftBehind(candidates: readonly Candidate[], selected: readonly string[]): number {
  return candidates.filter(item => canKeep(item) && !selected.includes(item.id)).length;
}

export type ImportReviewSource = "chat-log" | "card" | "letter" | "ai-chat" | "resume";

export function importReviewDefaults(
  review: Pick<ImportReview, "chatLog" | "parserVersion" | "draft" | "sourceFormat">,
  updating: boolean,
  source: ImportReviewSource,
) {
  // The letter is the companion's own list of what it remembers, asked for line by line, and memories are
  // only ever added. Those in a card were written by whoever made the card, so they wait to be picked.
  const fromLetter = source === "letter" || review.parserVersion?.startsWith("letter/");
  // A restored draft can lack both chat markers. Only trust known card formats in that case.
  const knownCard = review.sourceFormat === "CHARACTER_CARD_JSON_V2" || review.sourceFormat === "LEGACY_CHARACTER_JSON";
  const confirmExamples = source === "chat-log" || fromChatLog(review) || (source === "resume" && !knownCard);
  const selected = (review.draft?.candidates ?? []).filter(item => {
    if (!canKeep(item)) return false;
    if (item.field === "displayName") return true;
    if (item.field === "memory") return fromLetter;
    if (updating || (confirmExamples && item.field === "dialogueExamples")) return false;
    return NEW_COMPANION_FIELDS.has(item.field);
  }).map(item => item.id);
  return { confirmExamples, selected };
}

/** A twin of a real person: agreed to, enough to learn from, and named by the one who makes it. */
export function canSubmitChatLog(consent: boolean, speaker: ChatLogSpeaker | undefined, name: string): boolean {
  return consent && !!speaker && speaker.messages >= CHAT_LOG_MIN_MESSAGES && !!name.trim();
}

export function pickDefaultChatLogSpeaker(speakers: readonly ChatLogSpeaker[]): ChatLogSpeaker | undefined {
  const eligible = speakers.filter(item => item.messages >= CHAT_LOG_MIN_MESSAGES);
  const peers = eligible.filter(item => !item.self);
  return (peers.length ? peers : eligible).sort((a, b) => b.messages - a.messages)[0];
}

export function chatLogErrorMessage(error: unknown, companionLimitMessage: string): string {
  if (error instanceof ApiProblemError) {
    if (error.code === "COMPANION_LIMIT") return companionLimitMessage;
    if (error.code === "FEATURE_OFF") return "分身现在没有开放。";
    if (error.code === "CONSENT_REQUIRED") return "请先勾选声明，再生成资料。";
    if (error.code === "CONTENT_NOT_ALLOWED") return "记录里有平台不能接收的内容，请删去后再试。";
    if (error.code === "CHAT_LOG_UNREADABLE") {
      return "这段聊天记录暂无法识别格式或没有有效文字消息，请更换导出文件后重试。";
    }
    if (error.code === "CHAT_LOG_SPEAKER_UNKNOWN") {
      return "未在记录中找到所选说话人，请重新识别后再试。";
    }
    if (error.code === "CHAT_LOG_TOO_SHORT") {
      return `该说话人的有效文字消息不足 ${CHAT_LOG_MIN_MESSAGES} 条，暂无法整理出说话习惯。`;
    }
    if (error.status === 413) {
      return CHAT_LOG_SIZE_MESSAGE;
    }
    if (error.status === 415 || error.status === 400) {
      return "聊天记录格式不受支持或内容有误，请检查导出文件后重试。";
    }
  }
  return safeClientMessage(error).title;
}
