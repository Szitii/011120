import { useCallback, useEffect, useState } from "react";
import { Keyboard } from "react-native";
import type { Route } from "../state/navigation";

/** What is open from the title of the messages tab: its search, or the sheet to start a chat. Closed with the tab. */
export function useMessagesHeader(route: Route) {
  const [mode, setMode] = useState<"search" | "start">();
  const close = useCallback(() => setMode(undefined), []);
  const visible = route.type === "root" && route.tab === "messages";
  useEffect(() => {
    if (!visible) close();
  }, [close, route]);
  return {
    mode, close,
    searching: visible && mode === "search",
    toggleSearch() {
      if (mode === "search") Keyboard.dismiss();
      setMode(current => current === "search" ? undefined : "search");
    },
    start() {
      Keyboard.dismiss();
      setMode("start");
    },
  };
}
