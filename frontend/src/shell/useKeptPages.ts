import { useRef } from "react";
import type { ActorContext } from "../../../contracts/community";
import { keptTargets, lastRoute } from "../state/navigation";
import type { useNavigation } from "./useNavigation";

/** The pages that stay drawn while others lie on top: going back finds the place and the words that were left there. */
export function useKeptPages({ nav, route }: Pick<ReturnType<typeof useNavigation>, "nav" | "route">, viewer: ActorContext | undefined) {
  const chatRoute = lastRoute(nav, "chat");
  const chatKey = chatRoute && JSON.stringify([viewer?.kind, viewer?.id, chatRoute.chatId, chatRoute.companionId]);
  // One that was never in front yet (a new Companion's, below the pages that set it up) is not opened by that.
  const shownChat = useRef<string>(undefined);
  if (route === chatRoute || !chatRoute) shownChat.current = chatKey;
  return {
    chat: chatRoute && shownChat.current === chatKey ? { route: chatRoute, key: chatKey } : undefined,
    targets: keptTargets(nav),
    search: lastRoute(nav, "community-search"),
    skillHall: lastRoute(nav, "skill-hall"),
    plaza: lastRoute(nav, "creation-plaza"),
    follows: lastRoute(nav, "community-follows"),
    notices: lastRoute(nav, "notices"),
    settings: lastRoute(nav, "settings"),
  };
}
