import type { UiPalette } from "../theme/skinTokens";
import { StyleSheet } from "react-native";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";

const FEED_CARD_GUTTER = SPACING.gridGap;
const FEED_MAX_WIDTH = 640;

export const createLocalStyles = (ui: UiPalette) => StyleSheet.create({
  profileWidth: { width: "100%", alignSelf: "stretch", minWidth: 0 },
  profileAmbientSection: { paddingVertical: 6, backgroundColor: "transparent" },
  feedContent: { width: "100%", maxWidth: FEED_MAX_WIDTH, alignSelf: "center", paddingHorizontal: 0, gap: 0 },
  stickyModes: { backgroundColor: ui.background[0] },
  modesFade: { zIndex: 0, top: "100%" },
  underlineTabsRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 18, flex: 1, minWidth: 0 },
  underlineTab: { minHeight: 44, minWidth: 44, flexShrink: 1, justifyContent: "center" },
  underlineTabInner: { alignItems: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 4, position: "relative" },
  underlineTabLabel: { fontSize: 16, lineHeight: 20 },
  underlineBar: { position: "absolute", bottom: 5, height: 2, width: 18, borderRadius: 1 },
  fullWidthPost: { paddingBottom: 0 },
  statusStack: { gap: FEED_CARD_GUTTER },
  feedStatus: { gap: FEED_CARD_GUTTER, paddingHorizontal: CHROME.screenInset, paddingBottom: FEED_CARD_GUTTER },
  commentSheetWrap: { gap: 10, paddingBottom: 6 },
  commentQuoteBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.control,
    borderWidth: StyleSheet.hairlineWidth,
  },
  commentQuoteText: { fontSize: 12.5, lineHeight: 18 },
  glassGroupCard: {
    borderRadius: RADIUS.cardInner,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  glassGroupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  glassGroupLabel: { fontSize: 15, fontWeight: "500" },
  glassGroupDivider: { height: StyleSheet.hairlineWidth, marginLeft: 45 },
  profilePrompt: { minHeight: 44, justifyContent: "center" },
  profilePromptText: { fontSize: 13, color: ui.accentInk, textAlign: "center" },
  latestPill: { position: "absolute", alignSelf: "center", borderRadius: RADIUS.pill, shadowColor: ui.shadow },
  latestPillInner: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, borderRadius: RADIUS.pill, overflow: "hidden" },
  latestPillText: { fontSize: 14, fontWeight: "600", color: ui.accentInk },
  refreshBanner: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
  },

  detailHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.concentricPadding },
  detailHeaderButtonWrap: { width: 44, height: 44, borderRadius: RADIUS.pill, overflow: "hidden" },
  detailHeaderButton: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  subHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  subTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: ui.ink,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  detailCommentsHeading: {
    borderTopWidth: 0.5,
    borderTopColor: ui.highlight,
    paddingTop: 12,
    marginTop: 2,
    fontSize: 15,
    fontWeight: "700",
    color: ui.ink,
  },
  noticePill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
});
