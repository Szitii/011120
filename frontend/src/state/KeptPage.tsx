import { createContext, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

/** Whether the page something is drawn on is the one in front. A sheet has a window of its own: without this it would lie over the next page. */
export const PageInFront = createContext(true);

/** A page that stays drawn behind the others, with its place and what was being written there, until it is in front again. */
export function KeptPage({ front, style, children }: { front: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return <View pointerEvents={front ? "auto" : "none"} aria-hidden={!front} accessibilityElementsHidden={!front}
    importantForAccessibility={front ? "auto" : "no-hide-descendants"} style={front ? [styles.front, style] : styles.behind}>
    <PageInFront.Provider value={front}>{children}</PageInFront.Provider>
  </View>;
}

const styles = StyleSheet.create({
  front: { flex: 1 },
  behind: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0, zIndex: -1 },
});
