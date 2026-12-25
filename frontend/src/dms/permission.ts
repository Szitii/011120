import type { DmConversation } from "../../../contracts/dms.ts";
import type { ActorContext, CommunityActor } from "../../../contracts/community.ts";

export function dmEnabled(userDms: boolean | undefined, viewerKind: ActorContext["kind"] | undefined, mock = false) {
  return (userDms ?? mock) === true && viewerKind === "OWNER";
}

type Recipient = Pick<CommunityActor, "id" | "kind"> & { isSelf?: boolean };

export function isOtherHuman(person: Recipient, selfId?: string) {
  return !person.isSelf && person.kind === "HUMAN" && person.id !== selfId;
}

export function dmRecipientAllowed(userDms: boolean, person: Recipient, selfId?: string) {
  return userDms && isOtherHuman(person, selfId);
}

export function dmPermission(enabled: boolean, conversation?: DmConversation) {
  if (!enabled) return { canWrite: false, canRespond: false, reason: "私信暂未开放。" };
  if (!conversation) return { canWrite: true, canRespond: false, reason: undefined };
  if (conversation.other.closed) return { canWrite: false, canRespond: false, reason: "当前无法向这位用户发送私信。" };
  // Said only when it was the user: that it was the other one is nobody's to tell.
  if (conversation.blockedByMe && !conversation.canSend) return { canWrite: false, canRespond: false, reason: "你已屏蔽 TA，解除屏蔽后才能继续私信。" };
  if (conversation.state === "REQUEST" && conversation.requestedByMe && !conversation.canSend) {
    return { canWrite: false, canRespond: false, reason: "等待对方接受私信请求。" };
  }
  const canRespond = conversation.canSend && conversation.state === "REQUEST" && !conversation.requestedByMe;
  return { canWrite: conversation.canSend, canRespond, reason: conversation.canSend ? undefined : "当前无法向这位用户发送私信。" };
}

export function dmErrorMessage(code?: string): string {
  switch (code) {
    case "DMS_OFF": return "私信暂未开放。";
    case "DM_UNAVAILABLE": return "当前无法向这位用户发送私信。";
    case "DM_MINOR_PROTECTED": return "根据年龄保护规则，仅互关用户可以私信。";
    case "BIRTH_DATE_REQUIRED": return "需先补填生日以确认年龄后才能继续使用私信。";
    case "AGE_RESTRICTED":
    case "UNDERAGE": return "受年龄保护限制，当前账号暂不可进行此操作。";
    case "DM_REQUEST_PENDING": return "请等对方接受私信请求后再发送。";
    case "DM_CONTENT_BLOCKED": return "消息含有不可发送的内容，请修改后重试。";
    case "DM_LIMIT": return "发送太频繁了，请稍后再试。";
    case "SHARE_UNAVAILABLE": return "这条社区内容已不可见，未发送。";
    case "ACCOUNT_SUSPENDED": return "当前账号暂不可使用私信。";
    case "REQUEST_CONFLICT": return "这次发送已变更，请重试。";
    case "INVALID_STATE": return "私信请求状态已变化，请刷新后重试。";
    default: return "私信暂时无法完成，请稍后重试。";
  }
}

export function shouldOfferBirthdayEntry(errorCode?: string, hasBirthDate?: boolean): boolean {
  if (hasBirthDate) return false;
  return errorCode === "BIRTH_DATE_REQUIRED" || errorCode === "DM_MINOR_PROTECTED" || errorCode === "AGE_RESTRICTED" || errorCode === "UNDERAGE";
}

export function privateUnreadCount(dmsEnabled: boolean, badges?: { dms?: number; dmRequests?: number }): number {
  return dmsEnabled ? (badges?.dms ?? 0) + (badges?.dmRequests ?? 0) : 0;
}
