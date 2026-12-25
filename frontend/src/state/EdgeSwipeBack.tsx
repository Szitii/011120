import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { BackHandler, Platform, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { addBackHandler, hasBackHandler, isBackSwipe, onBackHandlersChanged, runBack } from "./back-handlers";

const EDGE_WIDTH = 20;

// React Native's BackHandler does nothing on an iPhone, which has no Back key.
if (Platform.OS === "ios") BackHandler.addEventListener = (_event, handler) => addBackHandler(handler as () => unknown);

/** On an iPhone a swipe from the left edge does what Android's Back does. Sheets are drawn in a window of their own and never see it. */
export function EdgeSwipeBack({ children }: { children: ReactNode }) {
  const canGoBack = useSyncExternalStore(onBackHandlersChanged, hasBackHandler);
  const swipe = useMemo(() => Gesture.Pan()
    .enabled(canGoBack)
    .hitSlop({ left: 0, width: EDGE_WIDTH })
    .maxPointers(1)
    .activeOffsetX(12)
    .failOffsetY([-12, 12])
    .runOnJS(true)
    .onEnd((event, finished) => {
      if (finished && isBackSwipe(event.translationX, event.translationY)) runBack();
    }), [canGoBack]);
  if (Platform.OS !== "ios") return children;
  return <GestureDetector gesture={swipe}><View collapsable={false} style={{ flex: 1 }}>{children}</View></GestureDetector>;
}
