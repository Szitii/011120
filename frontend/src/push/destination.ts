import type { PlatformFeatures } from "../../../contracts/chat.ts";
import { pushRoute, selectTab, type NavigationState, type RootTab, type Route } from "../state/navigation.ts";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
export type PushDestination = { tab: RootTab; route: Route };

export function pushDestination(data: unknown, features: Pick<PlatformFeatures, "push" | "userDms">): PushDestination | undefined {
  if (features.push !== true || typeof data !== "object" || data === null) return;
  const { kind, chatId, companionId, messageId, conversationId, postId, commentId, parentCommentId } = data as Record<string, unknown>;
  if ((kind === "REPLY" || kind === "GREETING" || kind === "REMINDER")
    && isId(chatId) && isId(companionId) && isId(messageId)) {
    return { tab: "messages", route: { type: "chat", chatId, companionId, fromTab: "messages",
      historySelection: { id: messageId, items: [], nextCursor: null } } };
  }
  if ((kind === "DM" || kind === "DM_REQUEST") && features.userDms === true && isId(conversationId) && isId(messageId)) {
    return { tab: "messages", route: { type: "dm-thread", conversationId, messageId } };
  }
  // Community destinations use the post and optional comment references in CommunityNotification.
  if ((kind === "COMMENT" || kind === "LIKE" || kind === "MENTION" || kind === "REPLY") && isId(postId)) {
    return { tab: "world", route: { type: "community-target", target: { type: "detail", id: postId,
      commentId: isId(commentId) ? commentId : undefined,
      parentCommentId: isId(parentCommentId) ? parentCommentId : undefined } } };
  }
}

export function openPushDestination(state: NavigationState, destination: PushDestination): NavigationState {
  return pushRoute(selectTab(state, destination.tab), destination.route);
}
