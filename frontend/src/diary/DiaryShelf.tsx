import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Animated,
  Easing,
  Platform,

  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import { LinearGradient } from "expo-linear-gradient";
import type { OwnerCompanionSummary } from "../contracts";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { SkinTheme, UiPalette } from "../theme/skinTokens";
import { EDITORIAL_TYPOGRAPHY } from "../theme/typographyTokens";
import { hapticImpactLight } from "../utils/haptics";

const ITEM_STEP = 160;
const STAGE_HEIGHT = 356;
const BOOK_SHELL_W = 176;
const COVER_RADIUS = 14;
const EDGE_WIDTH = 7;
const BOOK_BODY_W = BOOK_SHELL_W - EDGE_WIDTH;
const OPEN_DURATION_MS = 720;

export type ShelfMeta = {
  count: number;
  hasMore: boolean;
  latestAt?: string;
  loading?: boolean;
  failed?: boolean;
};

type ShelfCompanionItem = {
  companionId: string;
  displayName: string;
  summary?: OwnerCompanionSummary;
};

function shortDate(iso?: string): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return undefined;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function coverYear(iso?: string): string {
  if (iso) {
    const date = new Date(iso);
    if (Number.isFinite(date.getTime())) return String(date.getFullYear());
  }
  return String(new Date().getFullYear());
}

function shelfSubtitle(meta?: ShelfMeta): string {
  if (meta?.failed) return "暂时无法读取日记数量";
  if (!meta || meta.loading) return "轻触封面翻开日记";
  const latest = shortDate(meta.latestAt);
  if (meta.count === 0) return "共 0 篇 · 还没写下日记";
  const countLabel = `共 ${meta.count}${meta.hasMore ? "+" : ""} 篇`;
  return latest ? `${countLabel} · ${latest}` : countLabel;
}

type BookPalette = {
  cover: readonly [string, string];
  border: string;
  ink: string;
  year: string;
  pageEdge: string;
  pageEdgeAlt: string;
  pageLine: string;
  spineShade: readonly [string, string, string];
  foil: readonly [string, string, string];
};

function bookPalettes(skin: SkinTheme, ui: UiPalette) {
  if (skin.isDark) {
    return {
      variants: [
        {
          cover: ["#262A36", "#1D202A"] as const,
          border: skin.glass.border,
          ink: ui.ink,
          year: ui.muted,
          pageEdge: "#3A3F4B",
          pageEdgeAlt: "#2E323D",
          pageLine: "rgba(255,255,255,0.13)",
          spineShade: ["rgba(0,0,0,0.34)", "rgba(255,255,255,0.06)", "rgba(0,0,0,0.22)"] as const,
          foil: ["transparent", "rgba(255,255,255,0.12)", "transparent"] as const,
        },
        {
          cover: ["#423540", "#352A33"] as const,
          border: "rgba(255,255,255,0.16)",
          ink: "#E7DCE4",
          year: "rgba(231,220,228,0.62)",
          pageEdge: "#3F343D",
          pageEdgeAlt: "#312730",
          pageLine: "rgba(255,255,255,0.13)",
          spineShade: ["rgba(0,0,0,0.32)", "rgba(255,255,255,0.05)", "rgba(0,0,0,0.18)"] as const,
          foil: ["transparent", "rgba(245,228,240,0.14)", "transparent"] as const,
        },
        {
          cover: ["#2E3A4C", "#232D3B"] as const,
          border: "rgba(255,255,255,0.16)",
          ink: "#DCE5F2",
          year: "rgba(220,229,242,0.62)",
          pageEdge: "#354050",
          pageEdgeAlt: "#293240",
          pageLine: "rgba(255,255,255,0.13)",
          spineShade: ["rgba(0,0,0,0.32)", "rgba(255,255,255,0.05)", "rgba(0,0,0,0.18)"] as const,
          foil: ["transparent", "rgba(218,232,250,0.14)", "transparent"] as const,
        },
      ] satisfies BookPalette[],
      activeDot: ui.accent,
      inactiveDot: "rgba(255,255,255,0.22)",
    };
  }
  return {
    variants: [
      {
        cover: ["#F2EFE9", "#E9E5DD"] as const,
        border: "rgba(255,255,255,0.92)",
        ink: "#2B2927",
        year: "#7E7A74",
        pageEdge: "#FAF8F3",
        pageEdgeAlt: "#E7E2D8",
        pageLine: "rgba(96,84,74,0.12)",
        spineShade: ["rgba(83,70,60,0.07)", "rgba(255,255,255,0.42)", "rgba(83,70,60,0.08)"] as const,
        foil: ["transparent", "rgba(255,255,255,0.52)", "transparent"] as const,
      },
      {
        cover: ["#C5B0BC", "#B39CA9"] as const,
        border: "rgba(255,255,255,0.68)",
        ink: "#3E3439",
        year: "rgba(62,52,57,0.7)",
        pageEdge: "#F6F3EC",
        pageEdgeAlt: "#DED8CE",
        pageLine: "rgba(62,52,57,0.12)",
        spineShade: ["rgba(62,52,57,0.10)", "rgba(255,255,255,0.24)", "rgba(62,52,57,0.10)"] as const,
        foil: ["transparent", "rgba(255,255,255,0.42)", "transparent"] as const,
      },
      {
        cover: ["#8699B4", "#7084A1"] as const,
        border: "rgba(255,255,255,0.68)",
        ink: "#283342",
        year: "rgba(40,51,66,0.72)",
        pageEdge: "#F6F3EC",
        pageEdgeAlt: "#DCE0E6",
        pageLine: "rgba(40,51,66,0.12)",
        spineShade: ["rgba(40,51,66,0.12)", "rgba(255,255,255,0.24)", "rgba(40,51,66,0.10)"] as const,
        foil: ["transparent", "rgba(255,255,255,0.42)", "transparent"] as const,
      },
    ] satisfies BookPalette[],
    activeDot: "#7B90AC",
    inactiveDot: "#D3CFC8",
  };
}

function ShelfVolumeSlot({
  index,
  scrollX,
  isFront,
  zOrder,
  isCurrent,
  title,
  year,
  palette,
  accessibilityLabel,
  openProgress,
  onPress,
}: {
  index: number;
  scrollX: Animated.Value;
  isFront: boolean;
  zOrder: number;
  isCurrent: boolean;
  title: string;
  year: string;
  palette: BookPalette;
  accessibilityLabel: string;
  openProgress?: Animated.Value;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const centerX = index * ITEM_STEP;

  const animatedStyle = useMemo(() => ({
    opacity: scrollX.interpolate({
      inputRange: [
        centerX - ITEM_STEP * 2.2,
        centerX - ITEM_STEP * 1.5,
        centerX - ITEM_STEP,
        centerX,
        centerX + ITEM_STEP,
        centerX + ITEM_STEP * 1.5,
        centerX + ITEM_STEP * 2.2,
      ],
      outputRange: [0, 0.56, 0.92, 1, 0.92, 0.56, 0],
      extrapolate: "clamp",
    }),
    transform: [
      { perspective: 950 },
      {
        translateX: scrollX.interpolate({
          inputRange: [
            centerX - ITEM_STEP * 2,
            centerX - ITEM_STEP,
            centerX,
            centerX + ITEM_STEP,
            centerX + ITEM_STEP * 2,
          ],
          outputRange: [-138, -66, 0, 66, 138],
          extrapolate: "clamp",
        }),
      },
      {
        translateY: scrollX.interpolate({
          inputRange: [
            centerX - ITEM_STEP * 2,
            centerX - ITEM_STEP,
            centerX,
            centerX + ITEM_STEP,
            centerX + ITEM_STEP * 2,
          ],
          outputRange: [16, 8, 0, 8, 16],
          extrapolate: "clamp",
        }),
      },
      {
        scale: scrollX.interpolate({
          inputRange: [
            centerX - ITEM_STEP * 2,
            centerX - ITEM_STEP,
            centerX,
            centerX + ITEM_STEP,
            centerX + ITEM_STEP * 2,
          ],
          outputRange: [0.68, 0.80, 1, 0.80, 0.68],
          extrapolate: "clamp",
        }),
      },
      {
        rotateY: scrollX.interpolate({
          inputRange: [
            centerX - ITEM_STEP * 1.5,
            centerX - ITEM_STEP,
            centerX,
            centerX + ITEM_STEP,
            centerX + ITEM_STEP * 1.5,
          ],
          outputRange: ["-20deg", "-14deg", "0deg", "14deg", "20deg"],
          extrapolate: "clamp",
        }),
      },
      {
        rotateZ: scrollX.interpolate({
          inputRange: [
            centerX - ITEM_STEP * 2,
            centerX - ITEM_STEP,
            centerX,
            centerX + ITEM_STEP,
            centerX + ITEM_STEP * 2,
          ],
          outputRange: ["10deg", "7deg", "0deg", "-7deg", "-10deg"],
          extrapolate: "clamp",
        }),
      },
    ],
  }), [centerX, scrollX]);

  const veilOpacity = useMemo(() => scrollX.interpolate({
    inputRange: [centerX - ITEM_STEP * 1.3, centerX - ITEM_STEP * 0.6, centerX, centerX + ITEM_STEP * 0.6, centerX + ITEM_STEP * 1.3],
    outputRange: [0.16, 0.07, 0, 0.07, 0.16],
    extrapolate: "clamp",
  }), [centerX, scrollX]);

  const foilStyle = useMemo(() => ({
    opacity: scrollX.interpolate({
      inputRange: [centerX - ITEM_STEP, centerX - ITEM_STEP * 0.35, centerX, centerX + ITEM_STEP * 0.35, centerX + ITEM_STEP],
      outputRange: [0, 0.85, 0.1, 0.85, 0],
      extrapolate: "clamp",
    }),
    transform: [
      {
        translateX: scrollX.interpolate({
          inputRange: [centerX - ITEM_STEP, centerX, centerX + ITEM_STEP],
          outputRange: [92, 0, -92],
          extrapolate: "clamp",
        }),
      },
      { rotate: "16deg" },
    ],
  }), [centerX, scrollX]);

  // 0 -> 0.22 轻抬放大；0.22 -> 0.72 沿左侧书脊丝滑翻开封面；0.72 -> 1.00 (~200ms) 停顿定格内页后再跳页
  const liftScale = openProgress
    ? openProgress.interpolate({ inputRange: [0, 0.22, 0.72, 1], outputRange: [1, 1.07, 1.08, 1.08] })
    : 1;
  const liftY = openProgress
    ? openProgress.interpolate({ inputRange: [0, 0.22, 0.72, 1], outputRange: [0, -10, -10, -10] })
    : 0;
  const coverFlip = openProgress
    ? openProgress.interpolate({ inputRange: [0, 0.22, 0.72, 1], outputRange: ["0deg", "0deg", "-118deg", "-118deg"] })
    : "0deg";
  const coverFade = openProgress
    ? openProgress.interpolate({ inputRange: [0, 0.50, 0.70, 1], outputRange: [1, 1, 0, 0] })
    : 1;

  return (
    <View style={[styles.slotCell, { zIndex: zOrder }]}>
      <Animated.View style={[styles.volumeShell, isFront ? styles.frontShadow : styles.backShadow, animatedStyle]}>
        <Animated.View
          style={[
            styles.volumeInner,
            openProgress ? { transform: [{ translateY: liftY }, { scale: liftScale }] } : undefined,
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            onPress={onPress}
            style={({ pressed }) => [
              styles.volumePressable,
              pressed && { transform: [{ scale: 0.985 }] },
            ]}
          >
            <View
              pointerEvents="none"
              style={[
                styles.paperStackOuter,
                {
                  borderTopRightRadius: COVER_RADIUS - 2,
                  borderBottomRightRadius: COVER_RADIUS - 2,
                  backgroundColor: palette.pageEdgeAlt,
                  width: EDGE_WIDTH + 10,
                },
              ]}
            >
              <View
                style={[
                  styles.paperStackInner,
                  {
                    borderTopRightRadius: COVER_RADIUS - 3,
                    borderBottomRightRadius: COVER_RADIUS - 3,
                    backgroundColor: palette.pageEdge,
                    right: 3,
                  },
                ]}
              />
            </View>

            {/* 完整内页层：封面沿书脊翻开后露出温润纸页 */}
            <View
              pointerEvents="none"
              style={[
                styles.innerPageSurface,
                {
                  borderTopRightRadius: COVER_RADIUS,
                  borderBottomRightRadius: COVER_RADIUS,
                  marginRight: EDGE_WIDTH,
                  backgroundColor: palette.pageEdge,
                },
              ]}
            >
              <View style={[styles.innerPageSpine, { backgroundColor: palette.pageLine }]} />
              <View style={styles.innerPageLines}>
                <View style={[styles.innerPageHeader, { backgroundColor: palette.pageLine }]} />
                <View style={[styles.innerPageLine, { backgroundColor: palette.pageLine, width: "68%" }]} />
                <View style={[styles.innerPageLine, { backgroundColor: palette.pageLine }]} />
                <View style={[styles.innerPageLine, { backgroundColor: palette.pageLine, width: "86%" }]} />
                <View style={[styles.innerPageLine, { backgroundColor: palette.pageLine, width: "58%" }]} />
              </View>
            </View>

            <Animated.View
              style={[
                styles.bookBody,
                {
                  borderRadius: COVER_RADIUS,
                  marginRight: EDGE_WIDTH,
                  borderColor: palette.border,
                },
                openProgress
                  ? {
                      opacity: coverFade,
                      transform: [
                        { perspective: 1000 },
                        { translateX: -BOOK_BODY_W / 2 },
                        { rotateY: coverFlip },
                        { translateX: BOOK_BODY_W / 2 },
                      ],
                    }
                  : undefined,
              ]}
            >
              <LinearGradient
                colors={palette.cover}
                start={{ x: 0.15, y: 0 }}
                end={{ x: 0.9, y: 1 }}
                style={styles.fillLayer}
              />
              <LinearGradient
                pointerEvents="none"
                colors={palette.spineShade}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={styles.spineCrease}
              />
              <View pointerEvents="none" style={styles.spineLine} />

              <Animated.View pointerEvents="none" style={[styles.foilSheenWrap, foilStyle]}>
                <LinearGradient
                  colors={palette.foil}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={styles.fillLayer}
                />
              </Animated.View>

              <View style={styles.coverTextWrap}>
                <Text
                  accessibilityRole={isCurrent ? "header" : undefined}
                  numberOfLines={2}
                  style={[EDITORIAL_TYPOGRAPHY.magazineTitle, styles.coverTitle, { color: palette.ink }]}
                >
                  {title}
                </Text>
                <Text style={[EDITORIAL_TYPOGRAPHY.diaryDate, styles.coverYear, { color: palette.year }]}>{year}</Text>
              </View>

              <Animated.View
                pointerEvents="none"
                style={[styles.fillLayer, styles.depthVeil, { opacity: veilOpacity }]}
              />
            </Animated.View>
          </Pressable>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

export function DiaryShelf({ id, name, companions, meta, metaById, reducedMotion = false, onSelect, onOpen }: {
  id: string;
  name: string;
  companions: OwnerCompanionSummary[];
  meta?: ShelfMeta;
  metaById?: Record<string, ShelfMeta>;
  reducedMotion?: boolean;
  onSelect?: (item: OwnerCompanionSummary) => void;
  onOpen: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui, typography } = useSkin();
  const palettes = useMemo(() => bookPalettes(skin, ui), [skin, ui]);

  const effectiveCompanions = useMemo<ShelfCompanionItem[]>(() => {
    const mapped: ShelfCompanionItem[] = companions.map(item => ({
      companionId: item.companionId,
      displayName: item.companionId === id ? name : item.displayName,
      summary: item,
    }));
    if (mapped.some(item => item.companionId === id)) return mapped;
    return [{ companionId: id, displayName: name }, ...mapped];
  }, [companions, id, name]);

  const activeIndex = Math.max(0, effectiveCompanions.findIndex(item => item.companionId === id));
  const maxIndex = Math.max(0, effectiveCompanions.length - 1);

  const [stageWidth, setStageWidth] = useState(360);
  const [frontIndex, setFrontIndex] = useState(activeIndex);
  const scrollX = useRef(new Animated.Value(activeIndex * ITEM_STEP)).current;
  const openProgress = useRef(new Animated.Value(0)).current;
  const openingRef = useRef(false);
  useEffect(() => {
    openingRef.current = false;
    openProgress.stopAnimation();
    openProgress.setValue(0);
  }, [id, openProgress]);
  const triggerOpen = useCallback(() => {
    if (openingRef.current) return;
    hapticImpactLight();
    if (reducedMotion) {
      onOpen();
      return;
    }
    openingRef.current = true;
    openProgress.stopAnimation();
    openProgress.setValue(0);
    Animated.timing(openProgress, {
      toValue: 1,
      duration: OPEN_DURATION_MS,
      easing: Easing.bezier(0.22, 0.84, 0.32, 1),
      useNativeDriver: Platform.OS !== "web",
    }).start(({ finished }) => {
      if (finished) {
        onOpen();
      } else {
        openingRef.current = false;
        openProgress.setValue(0);
      }
    });
  }, [onOpen, openProgress, reducedMotion]);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const liveOffsetRef = useRef(activeIndex * ITEM_STEP);
  const didInitialScrollRef = useRef(false);
  const programmaticTargetRef = useRef<number | null>(null);
  const webSettleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const sub = scrollX.addListener(({ value }) => {
      liveOffsetRef.current = value;
      const nearest = Math.max(0, Math.min(maxIndex, Math.round(value / ITEM_STEP)));
      setFrontIndex(prev => (prev === nearest ? prev : nearest));
    });
    return () => scrollX.removeListener(sub);
  }, [maxIndex, scrollX]);

  useEffect(() => {
    setFrontIndex(activeIndex);
    if (programmaticTargetRef.current === activeIndex) {
      programmaticTargetRef.current = null;
      return;
    }
    const targetX = activeIndex * ITEM_STEP;
    if (Math.abs(liveOffsetRef.current - targetX) > 2) {
      scrollRef.current?.scrollTo?.({ x: targetX, animated: !reducedMotion });
    }
  }, [activeIndex, reducedMotion]);

  useEffect(() => () => {
    if (webSettleTimerRef.current) clearTimeout(webSettleTimerRef.current);
  }, []);

  const commitSettledIndex = useCallback((idx: number) => {
    const clamped = Math.max(0, Math.min(maxIndex, idx));
    setFrontIndex(clamped);
    const chosen = effectiveCompanions[clamped];
    if (chosen && chosen.companionId !== id && chosen.summary) {
      programmaticTargetRef.current = clamped;
      onSelect?.(chosen.summary);
    }
  }, [effectiveCompanions, id, maxIndex, onSelect]);

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 120 && nextWidth !== stageWidth) {
      setStageWidth(nextWidth);
    }
    if (!didInitialScrollRef.current && nextWidth > 120) {
      didInitialScrollRef.current = true;
      const initialX = activeIndex * ITEM_STEP;
      liveOffsetRef.current = initialX;
      scrollX.setValue(initialX);
      scrollRef.current?.scrollTo?.({ x: initialX, animated: false });
    }
  }, [activeIndex, scrollX, stageWidth]);

  const nativeOnScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { x: scrollX } } }],
        {
          useNativeDriver: true,
          listener: Platform.OS === "web"
            ? (event: NativeSyntheticEvent<NativeScrollEvent>) => {
                const x = event.nativeEvent.contentOffset.x;
                if (webSettleTimerRef.current) clearTimeout(webSettleTimerRef.current);
                webSettleTimerRef.current = setTimeout(() => {
                  const target = Math.max(0, Math.min(maxIndex, Math.round(x / ITEM_STEP)));
                  const targetX = target * ITEM_STEP;
                  if (Math.abs(x - targetX) > 1.5) {
                    scrollRef.current?.scrollTo?.({ x: targetX, animated: !reducedMotion });
                  }
                  commitSettledIndex(target);
                }, 110);
              }
            : undefined,
        },
      ),
    [commitSettledIndex, maxIndex, reducedMotion, scrollX],
  );

  const handleMomentumEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = event.nativeEvent.contentOffset.x;
    const target = Math.max(0, Math.min(maxIndex, Math.round(x / ITEM_STEP)));
    commitSettledIndex(target);
  }, [commitSettledIndex, maxIndex]);

  const handleScrollEndDrag = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const velocityX = event.nativeEvent.velocity?.x ?? 0;
    const x = event.nativeEvent.contentOffset.x;
    if (Math.abs(velocityX) < 0.08) {
      const target = Math.max(0, Math.min(maxIndex, Math.round(x / ITEM_STEP)));
      if (Platform.OS === "web") {
        scrollRef.current?.scrollTo?.({ x: target * ITEM_STEP, animated: !reducedMotion });
      }
      commitSettledIndex(target);
    }
  }, [commitSettledIndex, maxIndex, reducedMotion]);

  const jumpToCompanion = useCallback((targetIdx: number, item: ShelfCompanionItem) => {
    programmaticTargetRef.current = targetIdx;
    setFrontIndex(targetIdx);
    scrollRef.current?.scrollTo?.({ x: targetIdx * ITEM_STEP, animated: !reducedMotion });
    if (item.companionId !== id && item.summary) {
      onSelect?.(item.summary);
    }
  }, [id, onSelect, reducedMotion]);

  const sidePadding = Math.max(0, (stageWidth - ITEM_STEP) / 2);
  const displayItem = effectiveCompanions[frontIndex] ?? effectiveCompanions[activeIndex];
  const displayName = displayItem?.companionId === id ? name : (displayItem?.displayName ?? name);
  const displayMeta = (displayItem ? metaById?.[displayItem.companionId] : undefined)
    ?? (displayItem?.companionId === id ? meta : undefined);
  const year = coverYear(displayMeta?.latestAt ?? meta?.latestAt);
  const dots = effectiveCompanions.length > 1 ? effectiveCompanions : [];

  return (
    <View style={styles.shelf}>
      <View onLayout={handleStageLayout} style={styles.booksStage}>
        <Animated.ScrollView
          ref={(node: ComponentRef<typeof ScrollView> | null) => { scrollRef.current = node; }}
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          bounces
          directionalLockEnabled
          decelerationRate="fast"
          snapToInterval={ITEM_STEP}
          snapToAlignment="start"
          disableIntervalMomentum
          scrollEventThrottle={16}
          contentOffset={{ x: activeIndex * ITEM_STEP, y: 0 }}
          onScroll={nativeOnScroll}
          onMomentumScrollEnd={handleMomentumEnd}
          onScrollEndDrag={handleScrollEndDrag}
          style={styles.carouselScroll}
          contentContainerStyle={[styles.carouselContent, { paddingHorizontal: sidePadding }]}
        >
          {effectiveCompanions.map((item, i) => {
            const isCurrent = item.companionId === id;
            const isFront = i === frontIndex;
            const zOrder = isFront ? 20 : Math.max(1, 10 - Math.abs(i - frontIndex));
            const palette = palettes.variants[i % palettes.variants.length];
            const itemMeta = metaById?.[item.companionId];
            const itemYear = coverYear(itemMeta?.latestAt ?? (isCurrent ? meta?.latestAt : undefined));
            return (
              <ShelfVolumeSlot
                key={item.companionId}
                index={i}
                scrollX={scrollX}
                openProgress={isFront ? openProgress : undefined}
                isFront={isFront}
                zOrder={zOrder}
                isCurrent={isCurrent}
                title={item.displayName}
                year={itemYear || year}
                palette={palette}
                accessibilityLabel={isCurrent ? `打开 ${name} 的日记本` : `切换到 ${item.displayName} 的日记本`}
                onPress={() => {
                  if (isFront && isCurrent) {
                    triggerOpen();
                  } else {
                    jumpToCompanion(i, item);
                  }
                }}
              />
            );
          })}
        </Animated.ScrollView>
      </View>

      <View style={styles.bottomArea}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`打开 ${displayName} 的日记`}
          onPress={triggerOpen}
          style={({ pressed }) => [styles.infoEditorial, pressed && { opacity: 0.72 }]}
        >
          <Text style={[styles.infoTitle, typography.magazineTitle]} numberOfLines={1}>{displayName}的日记</Text>
          <View style={[styles.infoRule, { backgroundColor: ui.line }]} />
          <Text style={[styles.infoSubtitle, typography.diaryDate]} numberOfLines={1}>{shelfSubtitle(displayMeta)}</Text>
        </Pressable>

        {dots.length > 0 && (
          <View style={styles.dotsRow} accessibilityRole="tablist">
            {dots.map((item, dotIdx) => {
              const active = dotIdx === frontIndex;
              return (
                <Pressable
                  key={item.companionId}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`切换到 ${item.displayName} 的日记本`}
                  onPress={() => {
                    if (!active || item.companionId !== id) {
                      jumpToCompanion(dotIdx, item);
                    }
                  }}
                  hitSlop={10}
                  style={[
                    styles.dot,
                    { backgroundColor: active ? palettes.activeDot : palettes.inactiveDot },
                    active && styles.dotActive,
                  ]}
                />
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  shelf: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 6,
    paddingBottom: 16,
    gap: 28,
  },
  booksStage: {
    width: "100%",
    height: STAGE_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
  },
  carouselScroll: {
    width: "100%",
    height: STAGE_HEIGHT,
    overflow: "visible",
    ...(Platform.OS === "web"
      ? ({
          touchAction: "pan-x",
          overscrollBehaviorX: "contain",
          overscrollBehaviorY: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
        } as object)
      : null),
  },
  carouselContent: {
    alignItems: "center",
    height: STAGE_HEIGHT,
    overflow: "visible",
  },
  slotCell: {
    width: ITEM_STEP,
    height: STAGE_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
  },
  volumeShell: {
    width: BOOK_SHELL_W,
    height: 268,
    overflow: "visible",
  },
  volumeInner: {
    flex: 1,
    overflow: "visible",
  },
  frontShadow: {
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.14,
    shadowRadius: 24,
    elevation: 6,
  },
  backShadow: {
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 2,
  },
  volumePressable: {
    flex: 1,
  },
  fillLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  paperStackOuter: {
    position: "absolute",
    top: 4,
    bottom: 4,
    right: 0,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
  },
  paperStackInner: {
    position: "absolute",
    top: 1,
    bottom: 1,
    left: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
  },
  innerPageSurface: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
    overflow: "hidden",
  },
  innerPageSpine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 10,
    opacity: 0.7,
  },
  innerPageLines: {
    flex: 1,
    paddingLeft: 24,
    paddingRight: 20,
    paddingTop: 52,
    gap: 18,
  },
  innerPageHeader: {
    width: "42%",
    height: 5,
    borderRadius: 3,
    opacity: 0.75,
    marginBottom: 4,
  },
  innerPageLine: {
    height: 1.5,
    borderRadius: 1,
  },
  bookBody: {
    flex: 1,
    borderWidth: 1,
    overflow: "hidden",
    backfaceVisibility: "hidden",
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
  },
  spineCrease: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 11,
  },
  spineLine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 11,
    width: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(0,0,0,0.07)",
  },
  foilSheenWrap: {
    position: "absolute",
    top: -40,
    bottom: -40,
    left: 36,
    width: 84,
  },
  coverTextWrap: {
    flex: 1,
    paddingLeft: 24,
    paddingRight: 16,
    paddingTop: 58,
    paddingBottom: 22,
    alignItems: "center",
    justifyContent: "space-between",
  },
  coverTitle: {
    fontSize: 22,
    fontWeight: "600",
    letterSpacing: 0.8,
    textAlign: "center",
  },
  coverYear: {
    fontSize: 12,
    fontWeight: "400",
    letterSpacing: 1.2,
  },
  depthVeil: {
    backgroundColor: "#0F1218",
  },
  bottomArea: {
    width: "100%",
    alignItems: "center",
    gap: 16,
  },
  infoEditorial: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 8,
    gap: 6,
    backgroundColor: "transparent",
  },
  infoRule: {
    width: 28,
    height: 1,
    marginVertical: 2,
  },
  infoTitle: {
    color: ui.ink,
    fontSize: 20,
    fontWeight: "600",
    letterSpacing: 0.3,
  },
  infoSubtitle: {
    color: ui.muted,
    fontSize: 12.5,
    fontWeight: "400",
  },
  dotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    minHeight: 16,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: RADIUS.pill,
  },
  dotActive: {
    width: 22,
  },
});
