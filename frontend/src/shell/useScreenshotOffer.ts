import * as ScreenCapture from "expo-screen-capture";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { shouldListenForScreenshots } from "../album/album-layout";
import { CAPTURE_WINDOW_MS } from "../album/screenshot";
import type { Route } from "../state/navigation";
import type { useHomeSelection } from "./useHomeSelection";
import type { useIdentity } from "./useIdentity";
import type { useRoster } from "./useRoster";

/** A picture was taken of the screen: it can go into the album of the companion the page is about, while that page is open. */
export function useScreenshotOffer(route: Route, { ownerId, scopeKey }: Pick<ReturnType<typeof useIdentity>, "ownerId" | "scopeKey">,
  roster: Pick<ReturnType<typeof useRoster>, "find">, home: Pick<ReturnType<typeof useHomeSelection>, "companion" | "loaded">) {
  const companion = route.type === "chat" ? roster.find(route.companionId) : home.companion;
  const companionId = companion?.companionId;
  const [capture, setCapture] = useState<{ at: number; target: string; pick: boolean }>();
  const last = useRef(0);
  const page = route.type === "chat" ? route.chatId : route.type === "root" ? route.tab
    : route.type === "dm-thread" ? route.conversationId ?? route.recipient?.id : undefined;
  const captureKey = JSON.stringify([scopeKey, companionId, route.type, page]);
  const listening = Platform.OS !== "web" && home.loaded &&
    (route.type === "chat" || route.type === "dm-thread" ||
      (route.type === "root" && (route.tab === "home" || route.tab === "world"))) &&
    shouldListenForScreenshots(route.type, Boolean(ownerId && companionId));
  useEffect(() => {
    setCapture(undefined);
    if (!listening) return;
    const subscription = ScreenCapture.addScreenshotListener(() => {
      const at = Date.now();
      const pick = at - last.current <= CAPTURE_WINDOW_MS;
      last.current = at;
      setCapture({ at, target: captureKey, pick });
    });
    return () => subscription.remove();
  }, [listening, captureKey]);
  const dismiss = useCallback(() => setCapture(undefined), []);
  return { companion, offer: listening && capture?.target === captureKey ? capture : undefined, dismiss };
}
