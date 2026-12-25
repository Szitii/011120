import { ApiProblemError, safeClientMessage } from "../../api/errors.ts";

/** Why a message did not go out, in the words that stand with it. */
export function sendFailure(err: unknown, isGroup: boolean): string {
  if (err instanceof ApiProblemError && err.code === "VOICE_UNAVAILABLE") return "语音转文字暂不可用，请稍后再试。";
  if (!(err instanceof ApiProblemError) || err.status >= 500) return "未确认发送结果，请核对后重试。";
  if (err.code === "VOICE_NOT_UNDERSTOOD") return "没听清，请再说一次。";
  if (err.code === "VOICE_LIMIT") return "今天的语音额度用完了，请改用打字。";
  if (err.code === "IMAGE_LIMIT") return "图片额度已用完，请稍后再试。";
  if (err.status === 409 && err.code === "INVALID_STATE") {
    return isGroup ? "群聊暂不可发送，或已达到近一小时 300 条消息的上限。请稍后再试。"
      : "暂时无法发送。请检查近一小时是否已发送 300 条消息，或稍后再试。";
  }
  return safeClientMessage(err).title;
}
