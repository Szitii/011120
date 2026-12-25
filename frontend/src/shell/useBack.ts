import { useLayoutEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";
import { popRoute } from "../state/navigation";
import type { useHomeRoom } from "./useHomeRoom";
import type { useMessagesHeader } from "./useMessagesHeader";
import type { useNavigation } from "./useNavigation";

/** Back: from the phone's button or gesture, and from the title bar. */
export function useBack({ navigation: { nav, setNav, route }, room, messagesHeader, restoreWorld, editsProfile }: {
  navigation: Pick<ReturnType<typeof useNavigation>, "nav" | "setNav" | "route">;
  room: Pick<ReturnType<typeof useHomeRoom>, "focused" | "leave">;
  messagesHeader: Pick<ReturnType<typeof useMessagesHeader>, "searching" | "close">;
  /** Changes with whatever decides where the community was left. */
  restoreWorld: () => void;
  /** The page with the user's own profile can be open. */
  editsProfile: boolean;
}) {
  /** Set by a page on which something is being written: it asks before that goes. */
  const pageExit = useRef<(() => void) | null>(null);

  function goBack() {
    const previous = nav.stack.at(-2);
    setNav(popRoute);
    if (previous?.type === "root" && previous.tab === "world") restoreWorld();
  }

  function leave() {
    if (pageExit.current) pageExit.current();
    else goBack();
  }

  // Before the pages do in the same step: what the page in front has open itself is asked first, also when it comes back.
  useLayoutEffect(() => {
    let back: () => void = leave;
    // On an iPhone Back is a drag from the left edge. In the room that is a drag of the room.
    if ((room.focused && Platform.OS !== "ios") || messagesHeader.searching) back = room.focused ? room.leave : messagesHeader.close;
    // These answer by themselves.
    else if (route.type === "root" || route.type === "compose-post" || route.type === "bring-companion" || route.type === "chat-settings"
      || (route.type === "edit-human-profile" && editsProfile)) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
      return true;
    });
    return () => subscription.remove();
  }, [route, nav, restoreWorld, room.focused, messagesHeader.searching]);

  return { goBack, leave, pageExit };
}
