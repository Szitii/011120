import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { CHROME } from "../theme/layoutTokens";

/** How much of the screen the phone's own edges and the dock take, as measured. */
export function useScreenEdges() {
  const [frameHeight, setFrameHeight] = useState(0);
  const [top, setTop] = useState(0);
  const [safeBottomY, setSafeBottomY] = useState(0);
  const [dockHeight, setDockHeight] = useState(0);
  return {
    top,
    bottom: safeBottomY ? Math.max(0, frameHeight - safeBottomY) : 0,
    /** What a page with the dock over it leaves free at its end. */
    clearance: Math.max(CHROME.scrollBottomClearance, dockHeight + CHROME.floatingDockBottom + CHROME.sectionGap),
    onFrame: ({ nativeEvent: { layout } }: LayoutChangeEvent) => setFrameHeight(layout.height),
    onContent: ({ nativeEvent: { layout } }: LayoutChangeEvent) => { setSafeBottomY(layout.y + layout.height); setTop(layout.y); },
    onDock: setDockHeight,
  };
}
