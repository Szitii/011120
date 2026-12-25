import { ApiProblemError, safeClientMessage } from "../../api/errors.ts";
import { chatLogErrorMessage } from "../chat-log-import.ts";
import type { Method } from "./shell.ts";

export const CARD_SIZE_MESSAGE = "角色卡里的文字太多，平台收不下。请在原处删减世界书或人设后再试。";
/** The server counts characters and entries too, so it can refuse a card that is small enough in bytes. */
const cardTooLong: ReadonlySet<string> = new Set(["IMPORT_STRING_TOO_LONG", "IMPORT_TEXT_BUDGET_EXCEEDED", "IMPORT_MAX_NODES_EXCEEDED"]);
export const COMPANION_LIMIT = 10;
export const COMPANION_LIMIT_MESSAGE = `每个账号最多可接入 ${COMPANION_LIMIT} 位家机。移除一位后可继续添加。`;

/** Why it did not go on, in the words of the way that was being gone. `updating`: it was to be added to a companion that lives here. */
export function importMessage(error: unknown, method?: Method, updating = false): string {
  if (method === "chat-log") return chatLogErrorMessage(error, COMPANION_LIMIT_MESSAGE);
  if (error instanceof ApiProblemError) {
    if (error.code === "CONTENT_NOT_ALLOWED") return "资料里有平台不能接收的内容，请删去后再试。";
    if (error.code === "TWIN_PRIVATE") return "这位家机有社区主页，不能并入照着真人做的分身。请另建一个家机。";
    if (method === "letter") {
      if (error.code === "IMPORT_NAME_REQUIRED") return "信里没找到 TA 的名字，请在回信下面填写。";
      if (error.code === "LETTER_UNREADABLE") return "这里面只有发给 TA 的那段话，没有回信。请复制 TA 的回答再贴回来。";
      if (error.status === 400 || error.status === 413) return "这封回信无法读取，请检查是否复制完整。";
    }
    if (method === "export") {
      if (error.code === "CHAT_LOG_TOO_SHORT") return "TA 能用的回复太少，整理不出说话的样子。请多选几个对话。";
      if (error.status === 400 || error.status === 413) return "这些对话无法整理，请换几个对话再试。";
    }
    if (error.code === "COMPANION_LIMIT") return COMPANION_LIMIT_MESSAGE;
    if (error.code === "IMPORT_NAME_REQUIRED") return "请先给家机填一个名字。";
    if (error.status === 413 || cardTooLong.has(error.code)) return CARD_SIZE_MESSAGE;
    if (error.status === 415 || error.status === 400) return "这份资料无法读取，请检查名字与内容格式。";
    if (error.status === 404) return "这次审核已不可用，请返回重新核对资料。";
    if (updating && error.status === 409 && error.code === "INVALID_STATE") {
      return "更新未完成。请检查审核状态或减少勾选的记忆、世界书条目后再试。";
    }
    if (error.status === 409) return "审核状态已经变化，请返回重新核对资料。";
  }
  return safeClientMessage(error).title;
}
