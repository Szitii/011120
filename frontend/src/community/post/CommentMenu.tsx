import Ionicons from "@expo/vector-icons/Ionicons";
import { Fragment, type ComponentProps } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { CommunityComment, ReportTarget } from "../../../../contracts/community.ts";
import { BottomSheet } from "../../components/BottomSheet.tsx";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { opticalIcon } from "../../components/optical-icon";
import { Pressable } from "../../components/TouchTarget";
import type { OwnerCompanionSummary } from "../../contracts";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { RADIUS } from "../../theme/layoutTokens";
import { commentDangerActions, type CommentDangerAction } from "../post-menu";
import { createLocalStyles } from "../screen-styles";
import { ownCompanion } from "../social-display";
import { useAfterSheet } from "../useAfterSheet";
import type { CommunityPageState } from "../useCommunityPage";
import { copyText } from "./take-along";
import { DELETE_AS_COMPANION, type DeleteTarget } from "./useRemoval";

type Row = { label: string; hint?: string; icon: ComponentProps<typeof Ionicons>["name"]; size?: number; onPress: () => void };

function Group({ rows, tint }: { rows: (Row & { key: string })[]; tint: string }) {
  const { ui } = useSkin();
  const localStyles = useThemedStyles(createLocalStyles);
  return (
    <View style={[localStyles.glassGroupCard, { borderColor: ui.line }]}>
      <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
      {rows.map(({ key, label, hint, icon, size = 17, onPress }, index) => (
        <Fragment key={key}>
          {index > 0 && <View style={[localStyles.glassGroupDivider, { backgroundColor: ui.line }]} />}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hint ?? label}
            onPress={onPress}
            style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
          >
            <Ionicons name={icon} size={size} style={icon === "paper-plane-outline" && opticalIcon(icon, size)} color={tint} />
            <Text style={[localStyles.glassGroupLabel, { color: tint }]}>{label}</Text>
          </Pressable>
        </Fragment>
      ))}
    </View>
  );
}

/** What can be done with a comment. `onReply`, `onShare`: left out when the viewer cannot. */
export function CommentMenu({ page, comment, onClose, onReply, onShare, onReport, onRemove }: {
  page: CommunityPageState;
  comment?: CommunityComment;
  onClose: () => void;
  onReply?: (comment: CommunityComment) => void;
  onShare?: (comment: CommunityComment) => void;
  onReport: (target: ReportTarget) => void;
  onRemove: (target: DeleteTarget) => void;
}) {
  const { active, own, ownedCompanions } = page;
  const { ui } = useSkin();
  const localStyles = useThemedStyles(createLocalStyles);
  const afterMenu = useAfterSheet(active);
  const row = (key: string, { onPress, ...rest }: Row) => ({ key, ...rest, onPress: () => afterMenu.choose(onClose, onPress) });

  function dangerRow(key: CommentDangerAction, { id }: CommunityComment, companion?: OwnerCompanionSummary): Row {
    if (key === "remove") return { label: "移除", hint: "移除评论", icon: "remove-circle-outline", onPress: () => onRemove({ kind: "comments", id, under: true }) };
    if (key === "report") return { label: "举报", icon: "flag-outline", onPress: () => onReport({ kind: "COMMENT", id }) };
    return { label: companion ? DELETE_AS_COMPANION : "删除", hint: companion ? undefined : "删除评论", icon: "trash-outline",
      onPress: () => onRemove({ kind: "comments", id, by: companion }) };
  }

  function content(comment: CommunityComment) {
    const companion = comment.canDelete ? undefined : ownCompanion(ownedCompanions, comment.author);
    const danger = commentDangerActions({ canDelete: comment.canDelete || !!companion,
      canRemove: comment.canRemove, canReport: Boolean(own && comment.author.id !== own.id) });
    return (
      <View style={localStyles.commentSheetWrap}>
        <View style={[localStyles.commentQuoteBar, { borderColor: ui.line, backgroundColor: ui.accentWash }]}>
          <Text numberOfLines={1} style={[localStyles.commentQuoteText, { color: ui.muted }]}>
            <Text style={{ color: ui.ink, fontWeight: "600" }}>{comment.author.displayName}</Text>
            {"："}
            {comment.body || "（无正文）"}
          </Text>
        </View>
        <Group tint={ui.ink} rows={[
          ...(onReply ? [row("reply", { label: "回复评论", icon: "return-down-back-outline", size: 18, onPress: () => onReply(comment) })] : []),
          ...(onShare ? [row("share", { label: "转发给好友 / 家机", icon: "paper-plane-outline", onPress: () => onShare(comment) })] : []),
          row("copy", { label: "复制内容", icon: "copy-outline", onPress: () => void copyText(page, comment.body) }),
        ]} />
        {danger.length > 0 && <Group tint={ui.danger} rows={danger.map(key => row(key, dangerRow(key, comment, companion)))} />}
      </View>
    );
  }

  return (
    <BottomSheet glass visible={Boolean(comment)} onClose={onClose} onDismiss={afterMenu.ran}>
      {comment && content(comment)}
    </BottomSheet>
  );
}
