import { useState } from "react";
import { Platform, Text, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassActionGroups } from "../components/GlassActionGroups";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { CommunityButton } from "../components/kit";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { Pressable } from "../components/TouchTarget";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";
import type { DiaryClient } from "./client";
import { DiaryBook } from "./DiaryBook";
import { DiaryFrequency } from "./DiaryFrequency";
import { WEB_VERTICAL_TOUCH } from "./DiaryPaper";
import type { createStyles } from "./styles";
import type { Diary } from "./useDiary";
import type { DiaryShare } from "./useDiaryShare";
import type { PageTurn } from "./usePageTurn";

/** The page with the book open: what is being read or written, the book, and what can be done with the entry on top. */
export function DiaryReader({ client, companionId, companionName, evenings, diary, turn, share, seeking, menuOpen, onMenu, ds }: {
  client: DiaryClient;
  companionId: string;
  companionName: string;
  /** As DiaryFrequency has it. */
  evenings: boolean;
  diary: Diary;
  turn: PageTurn;
  share: DiaryShare;
  /** The entry that was asked for has not been found yet. */
  seeking: boolean;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  ds: ReturnType<typeof createStyles>;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { skin, ui, typography } = useSkin();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmId, setConfirmId] = useState<string>();
  const { items, loading, loadingOlder, refreshing, readError, read, writing, notice, askToWrite, deleting, remove } = diary;
  const { entry, close: closeBook } = turn;
  const canSeek = diary.canLookFurther();
  const glassTint = skin.isDark ? "dark" : "light";
  const headerInk = skin.isDark ? ui.ink : "#343230";
  return (
    <View style={ds.screen}>
      <View style={ds.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回日记书架"
          onPress={closeBook}
          hitSlop={8}
          style={({ pressed }) => [ds.circleButtonHit, pressed ? ds.pressed : null]}
        >
          <LiquidGlassSurface glass blur={false} tint={glassTint} borderRadius={RADIUS.chip} style={ds.circleButton}>
            <Ionicons name="chevron-back" size={20} color={headerInk} />
          </LiquidGlassSurface>
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={windowWidth < 360 || fontScale > 1.25 ? 2 : 1} style={[typography.magazineTitle, ds.topTitle]}>{companionName}的日记</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="更多日记操作"
          onPress={() => { setConfirmId(undefined); onMenu(true); }}
          hitSlop={8}
          style={({ pressed }) => [ds.circleButtonHit, pressed ? ds.pressed : null]}
        >
          <LiquidGlassSurface glass blur={false} tint={glassTint} borderRadius={RADIUS.chip} style={ds.circleButton}>
            <Ionicons name="ellipsis-horizontal" size={19} color={headerInk} />
          </LiquidGlassSurface>
        </Pressable>
      </View>

      <View style={ds.readerViewport}>
        <View
          style={[ds.readerGestureStage, WEB_VERTICAL_TOUCH]}
          {...turn.gestures.page}
          ref={turn.gestures.webBack}
        >
          {(writing || notice !== "" || (share.notice && entry && share.notice.id === entry.id)) && (
            <View style={[ds.statusStack, writing && !items.length && ds.centerState]}>
              {writing && <View style={ds.writingStatus}>
                <DewdropLoader size="sm" accessibilityLabel="正在写日记" />
                <Text accessibilityLiveRegion="polite" style={ds.statusText}>TA 正在写日记…</Text>
              </View>}
              {notice !== "" && <Text accessibilityLiveRegion="polite" style={ds.statusText}>{notice}</Text>}
              {share.notice && entry && share.notice.id === entry.id && (
                <Text accessibilityLiveRegion="polite" style={ds.statusText}>{share.notice.message}</Text>
              )}
            </View>
          )}

          {loading && !writing && items.length === 0 && (
            <View style={ds.centerState}>
              <DewdropLoader size="sm" accessibilityLabel="正在读取日记" />
            </View>
          )}

          {readError && !loading && !loadingOlder && (
            <GlassEmptyState
              icon="cloud-offline-outline"
              title={readError.title}
              actionLabel={readError.cursor ? "重试加载更早的日记" : "重新加载"}
              onAction={() => void read(readError.cursor)}
              compact
            />
          )}

          {!loading && !writing && !readError && items.length === 0 && (
            <GlassEmptyState icon="book-outline" title="还没有日记" compact />
          )}

          {seeking && !canSeek && !loading && !loadingOlder && !readError && (
            <Text accessibilityLiveRegion="polite" style={ds.statusText}>没找到这篇日记，可以先看看其他几篇。</Text>
          )}

          {entry && <DiaryBook turn={turn} entry={entry} items={items} loadingOlder={loadingOlder} ds={ds} />}
        </View>
        {Platform.OS !== "web" && <View
          style={ds.nativeBackGutter}
          collapsable={false}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          {...turn.gestures.nativeBack}
        />}
      </View>

      <BottomSheet
        visible={menuOpen}
        title="日记操作"
        onClose={() => { onMenu(false); setConfirmId(undefined); }}
      >
        <View style={ds.sheetSection}>
          <GlassActionGroups main={[
            ...(entry ? [{ key: "copy", label: "复制日记", icon: "copy-outline" as const,
              onPress: () => { void share.send(entry, true); onMenu(false); } }] : []),
            ...(entry && share.available ? [{ key: "share", label: "分享日记", icon: "share-outline" as const,
              onPress: () => { void share.send(entry, false); onMenu(false); } }] : []),
            { key: "refresh", label: refreshing ? "正在刷新…" : "刷新日记", icon: "refresh-outline",
              disabled: loading || loadingOlder || refreshing, onPress: () => { void read(undefined, "refresh"); onMenu(false); } },
            { key: "write", label: "检查能否写日记", icon: "create-outline", disabled: writing, onPress: () => {
              if (!askToWrite()) return;
              hapticImpactLight();
              onMenu(false);
            } },
            { key: "settings", label: settingsOpen ? "收起日记设置" : "日记设置", icon: "settings-outline",
              onPress: () => setSettingsOpen(open => !open) },
          ]} danger={entry && confirmId !== entry.id ? [{ key: "delete", label: "删除这篇日记", icon: "trash-outline",
            disabled: deleting, onPress: () => setConfirmId(entry.id) }] : []} />
          {entry && confirmId === entry.id && <View style={ds.confirmBox}>
            <Text style={ds.confirmText}>删除后无法恢复。</Text>
            <View style={ds.confirmRow}>
              <CommunityButton label="确认删除" disabled={deleting} onPress={() => void remove(entry.id)} />
              <CommunityButton label="取消" disabled={deleting} onPress={() => setConfirmId(undefined)} />
            </View>
          </View>}
          {settingsOpen && <DiaryFrequency client={client} companionId={companionId} evenings={evenings} />}
        </View>
      </BottomSheet>
    </View>
  );
}
