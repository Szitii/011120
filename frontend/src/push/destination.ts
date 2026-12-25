import type { PlatformFeatures } from "../../../contracts/chat.ts";
import { pushRoute, selectTab, type NavigationState, type RootTab, type Route } from "../state/navigation.ts";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
export type PushDestination = { tab: RootTab; route: Route };

/** A reminder this phone scheduled itself. One left from another account opens nothing. */
export function localReminderDestination(data: unknown, ownerId: string | undefined): PushDestination | undefined {
  if (typeof data !== "object" || data === null) return;
  const { kind, ownerId: owner, companionId } = data as Record<string, unknown>;
  if (kind !== "LOCAL_REMINDER" || !isId(companionId) || !ownerId || owner !== ownerId) return;
  return { tab: "messages", route: { type: "chat", companionId, fromTab: "messages" } };
}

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
  if (kind === "SUPPORT") return { tab: "messages", route: { type: "feedback" } };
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

// Opening a notification resets the stack. Let the editor's own exit flow finish first.
export function deferPushNavigation(stack: NavigationState["stack"], overlayOpen = false) {
  return overlayOpen || stack.some(route => {
    switch (route.type) {
      case "compose-post": case "edit-human-profile": case "bring-companion": case "bring-connection":
      case "chat-settings": case "local-agent": case "agent-settings": case "agent-drafts":
      case "feedback": case "important-days": case "diary": case "avatar-settings": case "create-group": case "social-activation":
        return true;
      default: return false;
    }
  });
}

/** What a tapped notification does next: wait, be forgotten, first give the app back to the user, or open its page. */
export function pushStep(data: unknown, { features, ownerId, viewerKind, stack, covered, askedForOwner }: {
  features: Pick<PlatformFeatures, "push" | "userDms"> | undefined;
  ownerId: string | undefined;
  viewerKind: string;
  stack: NavigationState["stack"];
  covered: boolean;
  askedForOwner: boolean;
}): "wait" | "drop" | "switch" | PushDestination {
  const destination = localReminderDestination(data, ownerId) ?? (features && pushDestination(data, features));
  if (!destination) return features ? "drop" : "wait";
  if (destination.route.type === "feedback" && stack.at(-1)?.type === "feedback") return "drop";
  if (deferPushNavigation(stack, covered)) return "wait";
  // A switch that was asked for and ended without the user: this tap is not opened later.
  if (destination.tab === "messages" && viewerKind !== "OWNER") return askedForOwner ? "drop" : "switch";
  return destination;
}
