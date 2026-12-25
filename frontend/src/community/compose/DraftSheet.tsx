import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps } from "react";
import { ScrollView, Text, View } from "react-native";
import { BottomSheet } from "../../components/BottomSheet";
import { GlassEmptyState } from "../../components/GlassEmptyState";
import { Pressable } from "../../components/TouchTarget";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import type { SavedPostDraft } from "../draftBox";
import { firstDraftLine, formatDraftTime } from "./draft-content";
import { DraftThumbnail } from "./DraftPictures";
import { createStyles } from "./styles";

type Dismiss = Parameters<Extract<ComponentProps<typeof BottomSheet>["children"], (...args: never[]) => unknown>>[0];

/** The drafts on this phone, the last one first. `onDelete` asks first, in a sheet of its own: `dismiss` closes this one for it. */
export function DraftSheet({ visible, drafts, onClose, onOpen, onDelete }: {
  visible: boolean;
  drafts: SavedPostDraft[];
  onClose: () => void;
  onOpen: (draft: SavedPostDraft) => void;
  onDelete: (draft: SavedPostDraft, dismiss: Dismiss) => void;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  return (
    <BottomSheet
      visible={visible}
      title="草稿箱"
      badge={drafts.length > 0 ? `${drafts.length}` : undefined}
      onClose={onClose}
    >
      {dismiss => drafts.length === 0 ? (
        <GlassEmptyState
          icon="document-text-outline"
          title="还没有草稿"
          subtitle="未发布的动态保存后会出现在这里。"
        />
      ) : (
        <ScrollView style={s.draftListScroll} contentContainerStyle={s.draftListContent}>
          {drafts.map(item => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => onOpen(item)}
              style={({ pressed }) => [s.draftRow, pressed && { opacity: 0.78 }]}
            >
              {item.photos[0] ? (
                <DraftThumbnail localPath={item.photos[0].localPath} />
              ) : (
                <View style={s.draftTextTile}>
                  <Ionicons name="document-text-outline" size={18} color={ui.muted} />
                </View>
              )}
              <View style={s.draftRowBody}>
                <Text style={s.draftRowTitle} numberOfLines={1}>
                  {firstDraftLine(item.text)}
                </Text>
                <Text style={s.draftRowMeta} numberOfLines={1}>
                  {formatDraftTime(item.updatedAt)} · {item.accountLabel}
                  {item.photos.length > 0 ? ` · ${item.photos.length} 图` : ""}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="删除草稿"
                hitSlop={8}
                onPress={event => {
                  event.stopPropagation?.();
                  onDelete(item, dismiss);
                }}
                style={({ pressed }) => [s.draftDeleteBtn, pressed && { opacity: 0.6 }]}
              >
                <Ionicons name="trash-outline" size={17} color={ui.muted} />
              </Pressable>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </BottomSheet>
  );
}
