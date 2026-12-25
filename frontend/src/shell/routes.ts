import type { Chat, HomeChange } from "../../../contracts/chat.ts";
import type { HistorySelection } from "../chat/history-search.ts";
import type { LifeEventInboxItem, OwnerCompanionSummary } from "../contracts.ts";
import type { RootTab, Route } from "../state/navigation.ts";

// Which page something on the screen leads to.

type Companion = Pick<OwnerCompanionSummary, "companionId" | "displayName">;

/** The chat with one companion. Without `chatId` it is the one there is, or a new one. */
export const companionChatRoute = ({ companionId, displayName }: Companion, fromTab: RootTab, chatId?: string): Route =>
  ({ type: "chat", companionId, companionName: displayName, chatId, fromTab });

/** A chat from the list, also one with several companions. */
export const conversationRoute = ({ id, direct, title, members }: Chat, fromTab: RootTab, historySelection?: HistorySelection): Route => ({
  type: "chat", chatId: id, companionId: direct ? members[0]?.companionId : undefined,
  companionName: title ?? members.map(member => member.displayName).join("、"), fromTab, historySelection,
});

export const diaryRoute = ({ companionId, displayName }: Companion, entryId?: string): Route =>
  ({ type: "diary", companionId, companionName: displayName, entryId });

/** One of the things that happened at home meanwhile. Some are only told, and what is switched off is not opened. */
export function homeChangeRoute(change: HomeChange, companion: Companion, can: { chat: boolean; diary: boolean }): Route | undefined {
  switch (change.kind) {
    case "DIARY": return can.diary ? diaryRoute(companion, change.entryId) : undefined;
    case "MESSAGES": return can.chat && change.chatId ? companionChatRoute(companion, "home", change.chatId) : undefined;
    case "MEMORIES": return { type: "home-memories", companionId: companion.companionId };
    case "DRAFTS": case "POSTS": case "REACTIONS": return undefined;
  }
}

/** The page that gives a companion its public profile, or (`published`) changes the one TA has. */
export const publicProfileRoute = ({ companionId, identityId, displayName }: OwnerCompanionSummary, published?: true): Route =>
  ({ type: "social-activation", companionId, identityId, displayName, published });

/** The community side of a companion: its settings, or first the page that gives it a public profile. */
export const communitySideRoute = (companion: OwnerCompanionSummary): Route =>
  companion.socialReady ? { type: "controls", companionId: companion.companionId } : publicProfileRoute(companion);

/** A notice that a companion's draft waits: its draft box, at that draft when the notice is about one. */
export function draftNoticeRoute({ kind, companionId, linkedObject }: LifeEventInboxItem, grouped?: boolean): Route | undefined {
  if (kind !== "AGENT_DRAFT" && linkedObject?.type !== "AGENT_DRAFT") return;
  return { type: "agent-drafts", companionId, draftId: grouped ? undefined : linkedObject?.id };
}
