import { useCallback, useLayoutEffect, useRef } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import type { DiaryEntry } from "../../../contracts/chat.ts";
import { useSkin } from "../theme/SkinProvider";
import { AI_TEXT_MARK } from "../chat/ai-identity";
import { createStyles } from "./styles";

export const WEB_VERTICAL_TOUCH = Platform.OS === "web" ? ({ touchAction: "pan-y" } as object) : undefined;

export function diaryDate(entry: DiaryEntry) {
  return new Date(entry.writtenAt).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
}

function readerDateLabel(entry: DiaryEntry) {
  const date = new Date(entry.writtenAt);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const base = `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  return date.getFullYear() === now.getFullYear() ? base : `${date.getFullYear()} 年 ${base}`;
}

type ReaderStyles = ReturnType<typeof createStyles>;

/**
- Pure matte book paper face — NO LiquidGlassSurface / backdrop-filter inside the book.
- Keeps editorial stationery aesthetics and eliminates GPU blur stalls during 60fps page curl.
 */
export function DiaryPaperFace({
  entry,
  pageNumber,
  totalPages,
  loadingOlder,
  selectable,
  bodyScrollEnabled,
  onBodyScrollStateChange,
  ds,
}: {
  entry: DiaryEntry;
  pageNumber: number;
  totalPages: number;
  loadingOlder?: boolean;
  selectable?: boolean;
  bodyScrollEnabled?: boolean;
  onBodyScrollStateChange?: (canScroll: boolean) => void;
  ds: ReaderStyles;
}) {
  const { typography } = useSkin();
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);

  const reportOverflow = useCallback(() => {
    if (!onBodyScrollStateChange) return;
    const overflows = contentHeightRef.current > viewportHeightRef.current + 4 && viewportHeightRef.current > 0;
    onBodyScrollStateChange(overflows);
  }, [onBodyScrollStateChange]);

  useLayoutEffect(reportOverflow, [reportOverflow]);

  return (
    <View style={ds.paperFace}>
      <LinearGradient
        pointerEvents="none"
        colors={ds.gutterColors}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={ds.spineGutter}
      />
      <View style={ds.paperInner}>
        <View style={ds.paperHeader}>
          <Text style={[typography.diaryDate, ds.dateLabel]}>
            {readerDateLabel(entry)} · {new Date(entry.writtenAt).toLocaleDateString("zh-CN", { weekday: "long" })}
          </Text>
          <View style={ds.paperRule} />
        </View>

        <ScrollView
          style={[ds.paperBodyScroll, WEB_VERTICAL_TOUCH]}
          contentContainerStyle={ds.paperBodyScrollContent}
          scrollEnabled={Boolean(onBodyScrollStateChange && bodyScrollEnabled)}
          directionalLockEnabled={Platform.OS === "ios"}
          disableScrollViewPanResponder={Platform.OS === "ios"}
          bounces={false}
          alwaysBounceVertical={false}
          showsVerticalScrollIndicator={false}
          onLayout={event => {
            viewportHeightRef.current = event.nativeEvent.layout.height;
            reportOverflow();
          }}
          onContentSizeChange={(_w, h) => {
            contentHeightRef.current = h;
            reportOverflow();
          }}
        >
          <Text selectable={Boolean(onBodyScrollStateChange && selectable)}
            style={[typography.diaryBody, ds.paperBody]}>{entry.body}</Text>
        </ScrollView>

        <View style={ds.pageFooter}>
          <Text style={ds.pageNumber}>{pageNumber} / {totalPages} · {AI_TEXT_MARK}</Text>
          {loadingOlder && <Text style={ds.loadingMoreText}>正在加载更早一篇…</Text>}
        </View>
      </View>
    </View>
  );
}
