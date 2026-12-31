import type { HomeWeek } from "../../../contracts/chat.ts";
import type { LegalKey } from "../../../contracts/legal.ts";
import type { CommunityActor } from "../../../contracts/community.ts";
import type { HistorySelection } from "../chat/history-search.ts";
import type { CommunitySearchCategory } from "../../../contracts/community.ts";

export const ROOT_TABS = ["world", "home", "messages", "my"] as const;
export type RootTab = typeof ROOT_TABS[number];

export type CommunityTarget =
  | { type: "topic"; topic: string }
  | { type: "detail"; id: string; commentId?: string; parentCommentId?: string }
  | { type: "profile"; id?: string; snapshot?: CommunityActor; companionId?: never; chatId?: never }
  | { type: "profile"; companionId: string; chatId?: string; id?: never }
  | { type: "blocks" | "bookmarks" }
  | { type: "likers"; id: string };

export type Route =
  | { type: "root"; tab: RootTab }
  | { type: "chat"; chatId?: string; companionId?: string; companionName?: string; autoFocus?: boolean; fromTab?: RootTab; historySelection?: HistorySelection }
  | { type: "dm-thread"; messageId?: string }
    & ({ conversationId: string; recipient?: never } | { conversationId?: never; recipient: CommunityActor })
  | { type: "notices" }
  | { type: "community-target"; target: CommunityTarget }
  | { type: "community-search"; initialQuery?: string; initialCategory?: CommunitySearchCategory }
  | { type: "skill-hall"; companionId?: string; skillId?: string }
  | { type: "creation-plaza" }
  | { type: "compose-post"; topic?: string }
  | { type: "create-group" }
  | { type: "chat-settings"; companionId?: string; chatId?: string; connectionKind?: "key" | "external"; focusPersona?: boolean; focusConnection?: boolean;
    /** Which of its pages was open when another one was opened from there: Back returns to it. */ openAt?: "persona" | "skills" }
  | { type: "chat-history"; chatId: string; companionId?: string }
  | { type: "community-follows"; direction: "following" | "followers" }
  | { type: "album"; companionId: string }
  | { type: "diary"; companionId: string; companionName: string; entryId?: string }
  | { type: "home-week"; companionId: string; week?: HomeWeek }
  | { type: "important-days"; companionId: string }
  | { type: "home-memories"; companionId: string }
  | { type: "life-archive"; home?: { companionId: string; companionName: string } }
  | { type: "edit-human-profile" }
  | { type: "settings"; appearance?: true }
  | { type: "legal"; doc: LegalKey }
  | { type: "licences" }
  | { type: "feedback" }
  /** picture: the one of the character card it was made from, offered first. */
  | { type: "avatar-settings"; companionId?: string; onboarding?: true; picture?: string }
  | { type: "agent-settings"; companionId?: string }
  | { type: "agent-drafts"; companionId?: string; draftId?: string }
  | { type: "bring-connection"; companionId: string; kind: "key" | "external" }
  | { type: "local-agent"; companionId: string; use?: "chat" | "community" }
  | { type: "bring-companion"; companionId?: string; templateId?: string; path?: "new" | "import" | "rename" }
  | {
      type: "social-activation";
      companionId: string;
      identityId: string;
      displayName: string;
      /** TA is in the community already: change what others see there. */
      published?: true;
    }
  | { type: "controls"; companionId: string };

export interface NavigationState {
  stack: Route[];
  rootTab: RootTab;
}

export const initialNavigationState = (): NavigationState => ({
  stack: [{ type: "root", tab: "world" }],
  rootTab: "world",
});

export function scrollKey(identityId: string, tab: RootTab): string {
  return `${identityId}:${tab}`;
}

export function pushRoute(state: NavigationState, route: Route): NavigationState {
  return { ...state, stack: [...state.stack, route] };
}

/** From a tab, and only while it is still the page in front: a second tap opens nothing more. */
export function pushFromTab(state: NavigationState, tab: RootTab, route: Route): NavigationState {
  const top = state.stack.at(-1);
  return top?.type === "root" && top.tab === tab ? pushRoute(state, route) : state;
}

/** The uppermost page of this kind, also when others lie on it. */
export function lastRoute<T extends Route["type"]>(state: NavigationState, type: T) {
  return state.stack.filter((item): item is Extract<Route, { type: T }> => item.type === type).at(-1);
}

/** How many of the last community pages stay drawn behind the one in front. */
const KEPT_TARGETS = 3;

/** The community pages that stay drawn, and how deep each lies: the same page can be open twice. */
export function keptTargets(state: NavigationState) {
  return state.stack.flatMap((item, depth) => item.type === "community-target" ? [{ item, depth }] : []).slice(-KEPT_TARGETS);
}

export function popRoute(state: NavigationState): NavigationState {
  if (state.stack.length <= 1) return state;
  return { ...state, stack: state.stack.slice(0, -1) };
}

/** Opens a page from one of the pages inside the chat settings. */
export function pushFromSettings(state: NavigationState, settings: Extract<Route, { type: "chat-settings" }>,
  openAt: NonNullable<typeof settings.openAt>, route: Route): NavigationState {
  if (state.stack.at(-1) !== settings) return state;
  return pushRoute({ ...state, stack: [...state.stack.slice(0, -1), { ...settings, openAt }] }, route);
}

export function openHistoryResult(state: NavigationState, search: Extract<Route, { type: "chat-history" }>,
  historySelection: HistorySelection): NavigationState {
  if (state.stack.at(-1) !== search) return state;
  const stack = state.stack.slice(0, -1);
  const settings = stack.at(-1);
  if (settings?.type === "chat-settings" && settings.chatId === search.chatId) stack.pop();
  const previous = stack.at(-1);
  if (previous?.type === "chat" && (previous.chatId === search.chatId
    || (!previous.chatId && search.companionId !== undefined && previous.companionId === search.companionId))) {
    // The page that is open goes there itself. With the id added to its route it would be another page.
    stack[stack.length - 1] = { ...previous, autoFocus: false, historySelection };
  } else {
    stack.push({ type: "chat", chatId: search.chatId, companionId: search.companionId, fromTab: state.rootTab, historySelection });
  }
  return { ...state, stack };
}

export function selectTab(state: NavigationState, tab: RootTab): NavigationState {
  return { ...state, rootTab: tab, stack: [{ type: "root", tab }] };
}

/** What answers for a Companion just made; undefined: the platform. */
export type NewConnection = "key" | "external" | "local-agent" | "community";

/**
 * A Companion was just made: its home, with the pages still to come on top, the next one uppermost. One
 * that answers through the platform or its own key is met in its chat; on the platform it speaks first there.
 */
export function meetNewCompanion(state: NavigationState, { companionId, displayName }: { companionId: string; displayName: string },
  connection: NewConnection | undefined, can: { chat: boolean; connect: boolean; avatar: boolean }, picture?: string): NavigationState {
  let next = selectTab(state, "home");
  if (connection === "local-agent" || connection === "community") {
    next = pushRoute(next, { type: "local-agent", companionId, use: connection === "community" ? "community" : "chat" });
  } else if (connection !== "external" && can.chat) {
    next = pushRoute(next, { type: "chat", companionId, companionName: displayName, fromTab: "home" });
  }
  if (connection === "key" && can.connect) next = pushRoute(next, { type: "bring-connection", companionId, kind: "key" });
  return can.avatar ? pushRoute(next, { type: "avatar-settings", companionId, onboarding: true, ...(picture && { picture }) }) : next;
}

/** Pages only the user has, not the companion whose view is being taken. */
const ownerPages: ReadonlySet<Route["type"]> = new Set(["chat", "dm-thread", "chat-settings", "chat-history", "diary", "album"]);
export const isOwnerPage = (route: Route) => ownerPages.has(route.type);

/** A companion was deleted from `page`. The user is still there: on to the home. Already elsewhere: only the pages about TA go. */
export function withoutCompanionPages(state: NavigationState, page: Route, companionId: string): NavigationState {
  if (state.stack.at(-1) === page) return selectTab(state, "home");
  const stack = state.stack.filter(item => item.type === "community-target"
    ? !(item.target.type === "profile" && item.target.companionId === companionId)
    : !("companionId" in item && item.companionId === companionId));
  return stack.length === state.stack.length ? state : { ...state, stack };
}

/** From a page that cannot be shown to the home tab; when that is the page, to the community. */
export function leaveBrokenPage(state: NavigationState): NavigationState {
  const top = state.stack.at(-1);
  return selectTab(state, top?.type === "root" && top.tab === "home" ? "world" : "home");
}

// Every route must declare who owns its header.
const headers = {
  "root": "context",
  "chat": "screen",
  "dm-thread": "screen",
  "notices": "screen",
  "community-target": "context",
  "community-search": "screen",
  "skill-hall": "screen",
  "creation-plaza": "screen",
  "compose-post": "screen",
  "create-group": "shell",
  "chat-settings": "screen",
  "chat-history": "screen",
  "community-follows": "shell",
  "album": "screen",
  "diary": "screen",
  "home-week": "shell",
  "important-days": "screen",
  "home-memories": "shell",
  "life-archive": "shell",
  "edit-human-profile": "screen",
  "settings": "shell",
  "legal": "shell",
  "licences": "shell",
  "feedback": "shell",
  "avatar-settings": "shell",
  "agent-settings": "shell",
  "agent-drafts": "shell",
  "bring-connection": "screen",
  "local-agent": "shell",
  "bring-companion": "screen",
  "social-activation": "shell",
  "controls": "shell",
} satisfies Record<Route["type"], "screen" | "shell" | "context">;

export function shellHeader(route: Route, privateHome: boolean) {
  if (route.type === "root") return !privateHome;
  if (route.type === "community-target") return route.target.type === "blocks" || route.target.type === "bookmarks";
  return headers[route.type] === "shell";
}
