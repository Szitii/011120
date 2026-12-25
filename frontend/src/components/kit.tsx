import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { StyleSheet, Text, View } from "react-native";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";

export function CommunityButton({
  label,
  accessibilityLabel,
  onPress,
  disabled = false,
  selected = false,
  glass = false,
  primary = false,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  glass?: boolean;
  primary?: boolean;
}) {
  const communityStyles = useCommunityStyles();
  const { skin } = useSkin();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={communityStyles.buttonWrap}
      contentStyle={[
        communityStyles.button,
        glass && communityStyles.glassFilter,
        selected && communityStyles.selected,
        primary && communityStyles.primaryBtn,
        disabled && { opacity: 0.45 },
      ]}
    >
      {(glass || (primary && skin.isDark)) && (
        <LiquidGlassSurface
          glass
          tint={skin.isDark ? "dark" : "light"}
          variant="capsule"
          borderRadius={RADIUS.pill}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Text
        style={[
          communityStyles.buttonText,
          selected && communityStyles.selectedText,
          primary && communityStyles.primaryText,
        ]}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

export function SecondaryHeading({ title }: { title: string }) {
  const communityStyles = useCommunityStyles();
  return (
    <View style={communityStyles.heading}>
      <Text accessibilityRole="header" style={communityStyles.title}>{title}</Text>
    </View>
  );
}

export function useCommunityStyles() { return useThemedStyles(createCommunityStyles); }

export const createCommunityStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  communityPage: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 8, paddingBottom: 48, gap: 12 },
  feedContent: { paddingBottom: CHROME.scrollBottomClearance },
  heading: { paddingVertical: 4, backgroundColor: "transparent" },
  title: { fontSize: 24, fontWeight: "700", color: ui.ink, letterSpacing: -0.3 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  buttonWrap: { flexShrink: 1, minWidth: 44 },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  glassFilter: { backgroundColor: "transparent", borderWidth: 0, overflow: "hidden" },
  selected: { backgroundColor: ui.accentWash, borderColor: ui.muted, borderWidth: 0.5 },
  primaryBtn: { backgroundColor: ui.primaryFill, borderColor: ui.primaryBorder, borderWidth: 1, overflow: "hidden" },
  buttonText: { textAlign: "center", color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  selectedText: { color: ui.ink, fontWeight: "700" },
  primaryText: { color: ui.primaryInk, fontWeight: "600" },
  card: {
    backgroundColor: ui.white,
    padding: CHROME.screenInset,
    borderRadius: RADIUS.cardOuter,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    gap: 10,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
  },
  flatContent: { gap: 8 },
  flatHighlight: { backgroundColor: ui.accentWash, borderRadius: RADIUS.cardInner, marginHorizontal: -SPACING.concentricPadding, paddingHorizontal: SPACING.concentricPadding },
  flatFooter: { borderTopWidth: 0, paddingTop: 0 },
  feedCard: {
    marginHorizontal: CHROME.screenInset,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.line,
    paddingTop: CHROME.screenInset,
    paddingBottom: SPACING.concentricPadding,
  },
  feedStack: { minWidth: 0, gap: SPACING.gridGap },
  feedAuthor: { gap: 4 },
  feedTime: { fontSize: 12, lineHeight: 17, color: ui.muted },
  readMore: { color: ui.topicInk, fontWeight: "600", fontSize: 14 },
  feedBody: { fontSize: 16, lineHeight: 24, color: ui.ink },
  actorEntry: { alignSelf: "flex-start", maxWidth: "100%" },
  actorRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  actorTextWrap: { flex: 1, minWidth: 0 },
  actorNameLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  identityPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.chip,
    backgroundColor: ui.background[0],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  identityPillText: { fontSize: 10.5, fontWeight: "500", color: ui.muted },
  author: { fontSize: 15, color: ui.ink, fontWeight: "600", flexShrink: 1 },
  meta: { fontSize: 11.5, color: ui.muted, lineHeight: 17, marginTop: 1 },
  body: { fontSize: 15, lineHeight: 23, color: ui.ink },
  detailBody: { fontSize: 16, lineHeight: 25, color: ui.ink },
  commentLayout: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  commentAvatarBtn: { width: 30, height: 30, borderRadius: 15, overflow: "hidden", marginTop: 1, flexShrink: 0 },
  commentRightCol: { flex: 1, minWidth: 0, gap: 4 },
  commentHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  commentAuthor: { fontSize: 13.5, color: ui.ink, fontWeight: "600", flexShrink: 1 },
  commentLikeBtn: { flexDirection: "row", alignItems: "center", gap: 3, minWidth: 32, justifyContent: "flex-end", paddingVertical: 2 },
  commentLikeCount: { fontSize: 11.5, color: ui.muted, fontWeight: "500", fontVariant: ["tabular-nums"], minWidth: 12, textAlign: "left" },
  commentBody: { fontSize: 14, lineHeight: 22, color: ui.ink },
  commentReplyPrefix: { fontSize: 14, lineHeight: 22, color: ui.muted },
  cardInner: { gap: SPACING.gridGap },
  coaxialHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  coaxialAuthorBtn: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  feedAvatarBtn: { width: 38, height: 38, borderRadius: 19, overflow: "hidden", flexShrink: 0 },
  detailAvatarBtn: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", flexShrink: 0 },
  coaxialAuthorMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flex: 1, minWidth: 0 },
  coaxialTime: { fontSize: 12, color: ui.muted, flexShrink: 1 },
  coaxialVisibility: { fontSize: 11, color: ui.muted, flexShrink: 0 },
  cardFooter: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.line,
  },
  commentActionCard: { paddingVertical: SPACING.concentricPadding / 2 },
  shareActionSlot: { flexShrink: 0, alignItems: "flex-end", justifyContent: "center" },
  sharePlaceholder: { width: 26, flexShrink: 0 },
  feedCardFooter: { flexWrap: "wrap", columnGap: SPACING.concentricPadding, marginTop: 0, paddingTop: 0, borderTopWidth: 0 },
  actionGroup: { flexDirection: "row", alignItems: "center", minWidth: 38, flexShrink: 0 },
  actionItem: { minWidth: 44, minHeight: 44, flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 2 },
  countSlot: { minWidth: 16 },
  singleAction: { minWidth: 44 },
  reactionBtn: { minHeight: 44, minWidth: 30, alignItems: "center", justifyContent: "center", paddingHorizontal: 2 },
  countTrigger: { minWidth: 28, minHeight: 44, justifyContent: "center", paddingLeft: 2, paddingRight: 4 },
  feedCardAction: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  actionChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 4, paddingHorizontal: 2 },
  actionChipInner: { flexDirection: "row", alignItems: "center", gap: 5 },
  actionChipText: { fontSize: 12.5, color: ui.muted, fontWeight: "500", fontVariant: ["tabular-nums"] },
  input: {
    minHeight: 110,
    textAlignVertical: "top",
    backgroundColor: ui.white,
    borderWidth: 1,
    borderColor: ui.line,
    borderRadius: 16,
    padding: 14,
    fontSize: 15,
    color: ui.ink,
  },
  error: { color: ui.danger, fontSize: 13, lineHeight: 20 },
  mediaGrid: { gap: SPACING.concentricPadding },
  mediaRow: { flexDirection: "row", gap: SPACING.concentricPadding },
  mediaTile: { flex: 1, aspectRatio: 1, borderRadius: RADIUS.control, overflow: "hidden" },
});
