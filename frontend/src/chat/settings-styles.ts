import { StyleSheet } from "react-native";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";

export const createSettingsStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 6, paddingBottom: 24, gap: 16 },
  padded: { padding: 12, gap: 8 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: ui.muted },
  meta: { color: ui.muted, fontSize: 13, lineHeight: 18, paddingVertical: 8 },
  note: { color: ui.accentInk, backgroundColor: ui.accentWash, borderRadius: RADIUS.cardInner, padding: 12, fontSize: 13, lineHeight: 19 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 6 },
  input: { minHeight: 44, color: ui.ink, paddingHorizontal: 12 },
});
