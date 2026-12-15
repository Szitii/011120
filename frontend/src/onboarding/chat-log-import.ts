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

export function isOversizedChatLog(text: string, reportedBytes?: number, fields?: { speaker: string; name?: string }): boolean {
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
  "boundaries", "aspirations", "dialogueExamples", "description", "personality",
]);

export type ImportReviewSource = "chat-log" | "card" | "resume";

export function importReviewDefaults(
  review: Pick<ImportReview, "chatLog" | "parserVersion" | "draft" | "sourceFormat">,
  updating: boolean,
  source: ImportReviewSource,
) {
  // A restored draft can lack both chat markers. Only trust known card formats in that case.
  const knownCard = review.sourceFormat === "CHARACTER_CARD_JSON_V2" || review.sourceFormat === "LEGACY_CHARACTER_JSON";
  const confirmExamples = source === "chat-log" || fromChatLog(review) || (source === "resume" && !knownCard);
  const selected = (review.draft?.candidates ?? []).filter(item => {
    if (!item.approvable || item.value == null) return false;
    if (item.field === "displayName") return true;
    if (updating || (confirmExamples && item.field === "dialogueExamples")) return false;
    return NEW_COMPANION_FIELDS.has(item.field);
  }).map(item => item.id);
  return { confirmExamples, selected };
}

export function canSubmitChatLog(consent: boolean, speaker?: ChatLogSpeaker): boolean {
  return consent && !!speaker && speaker.messages >= CHAT_LOG_MIN_MESSAGES;
}

export function pickDefaultChatLogSpeaker(speakers: readonly ChatLogSpeaker[]): ChatLogSpeaker | undefined {
  const eligible = speakers.filter(item => item.messages >= CHAT_LOG_MIN_MESSAGES);
  const peers = eligible.filter(item => !item.self);
  return (peers.length ? peers : eligible).sort((a, b) => b.messages - a.messages)[0];
}

export function chatLogErrorMessage(error: unknown, companionLimitMessage: string): string {
  if (error instanceof ApiProblemError) {
    if (error.code === "COMPANION_LIMIT") return companionLimitMessage;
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
