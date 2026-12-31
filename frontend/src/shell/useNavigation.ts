import { useCallback, useState } from "react";
import {
  initialNavigationState, leaveBrokenPage, popRoute, pushFromTab, pushRoute, selectTab,
  type CommunityTarget, type NavigationState, type RootTab, type Route,
} from "../state/navigation.ts";

/** The pages that are open and the ways to the next one. What each move does to them is in state/navigation.ts. */
export function useNavigation() {
  const [initialNav] = useState(initialNavigationState);
  const [nav, setNav] = useState<NavigationState>(initialNav);
  const route = nav.stack.at(-1) ?? { type: "root" as const, tab: "world" as const };
  const leaveBroken = useCallback(() => setNav(leaveBrokenPage), []);

  function open(next: Route) {
    setNav(current => pushRoute(current, next));
  }

  function openFrom(tab: RootTab, next: Route) {
    setNav(current => pushFromTab(current, tab, next));
  }

  function openCommunity(target: CommunityTarget) {
    open({ type: "community-target", target });
  }

  function goTo(tab: RootTab) {
    setNav(current => selectTab(current, tab));
  }

  function toTab() {
    setNav(current => selectTab(current, current.rootTab));
  }

  /** Only while `page` is still in front: what it was waiting for can come after the person has left it. */
  function moveFrom(page: Route, move: (state: NavigationState) => NavigationState) {
    setNav(current => current.stack.at(-1) === page ? move(current) : current);
  }

  const close = (page: Route) => moveFrom(page, popRoute);

  return { nav, setNav, initialNav, route, leaveBroken, open, openFrom, openCommunity, goTo, toTab, moveFrom, close };
}
