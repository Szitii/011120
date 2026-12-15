import type { ChatLogFormat, ChatLogSpeaker } from "../contracts.ts";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api.ts";

export const CHAT_LOG_CHAR_LIMIT = 4_194_304;
export const CHAT_LOG_BYTE_LIMIT = 4_500_000;
export const CHAT_LOG_MIN_MESSAGES = 30;

const CHAT_LOG_FORMAT_LABELS: Record<ChatLogFormat, string> = {
  WEFLOW_JSON: "WeFlow JSON",
  WEFLOW_CHATLAB: "WeFlow ChatLab",
  WECHATMSG_CSV: "留痕 CSV",
  QQ_EXPORTER: "QQChatExporter",
  TELEGRAM_JSON: "Telegram JSON",
  WHATSAPP_TEXT: "WhatsApp 文本",
  PLAIN_TEXT: "纯文本记录",
};

export function formatChatLogFormatLabel(format: ChatLogFormat | string): string {
  return CHAT_LOG_FORMAT_LABELS[format as ChatLogFormat] ?? "聊天记录";
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isOversizedChatLog(text: string, reportedBytes?: number): boolean {
  if (reportedBytes !== undefined && reportedBytes > CHAT_LOG_BYTE_LIMIT) return true;
  if (text.length > CHAT_LOG_CHAR_LIMIT) return true;
  // Fast conservative bound before full UTF-8 encoding.
  if (text.length * 3 <= CHAT_LOG_BYTE_LIMIT) return false;
  return utf8ByteLength(text) > CHAT_LOG_BYTE_LIMIT;
}

/** Prefer the highest-volume non-self speaker; fall back to the first speaker if all are marked self. */
export function pickDefaultChatLogSpeaker(speakers: readonly ChatLogSpeaker[]): ChatLogSpeaker | undefined {
  if (!speakers.length) return undefined;
  const nonSelf = speakers.filter(speaker => !speaker.self);
  const pool = nonSelf.length ? nonSelf : speakers;
  return [...pool].sort((a, b) => b.messages - a.messages)[0];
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
      return "聊天记录超过 4.5 MB 或 419 万字上限，请截取近期对话后再试。";
    }
    if (error.status === 415 || error.status === 400) {
      return "聊天记录格式不受支持或内容有误，请检查导出文件后重试。";
    }
  }
  return safeClientMessage(error).title;
}
