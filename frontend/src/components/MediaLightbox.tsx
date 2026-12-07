import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, Modal, PanResponder, Platform, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { useWebHorizontalSwipe } from "./useWebHorizontalSwipe";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticSoft } from "../utils/haptics";

const LIGHTBOX_SWIPE_DISTANCE = 48;
const DISMISS_DRAG_DISTANCE = 100;
const DISMISS_DRAG_VELOCITY = 0.7;
const DRAG_SOFT_THRESHOLD = 120;

function dampDragDistance(dy: number): number {
  if (dy <= 0) return 0;
  if (dy <= DRAG_SOFT_THRESHOLD) return dy;
  return DRAG_SOFT_THRESHOLD + (dy - DRAG_SOFT_THRESHOLD) * 0.45;
}

export interface MediaLightboxItem {
  key: string;
  render: () => React.ReactNode;
}

export function MediaLightbox({
  visible = true,
  items,
  initialIndex = 0,
  title,
  notice,
  headerActions,
  closeLabel = "关闭大图预览",
  frostedBackdrop = false,
  onClose,
}: {
  visible?: boolean;
  items: readonly MediaLightboxItem[];
  initialIndex?: number;
  title?: string;
  notice?: React.ReactNode;
  headerActions?: React.ReactNode;
  closeLabel?: string;
  frostedBackdrop?: boolean;
  onClose: () => void;
}) {
  const { skin, ui, typography } = useSkin();
  const reducedMotion = useReducedMotion();
  const [index, setIndex] = useState(initialIndex);
  const lastIndex = Math.max(0, items.length - 1);
  const visibleIndex = Math.min(index, lastIndex);
  const [{ width: pageWidth, height: pageHeight }, setPageSize] = useState({ width: 0, height: 0 });

  const dragY = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const scaleRef = useRef(1);

  useEffect(() => {
    setIndex(Math.max(0, Math.min(lastIndex, initialIndex)));
  }, [initialIndex, lastIndex, visible]);

  useEffect(() => {
    if (!visible) return;
    dragY.setValue(0);
    fade.setValue(0);
    Animated.timing(fade, {
      toValue: 1,
      duration: reducedMotion ? REDUCED_MOTION_FADE_MS : 180,
      useNativeDriver: true,
    }).start();
  }, [visible, dragY, fade, reducedMotion]);

  const dismiss = useCallback(() => {
    hapticSoft();
    Animated.timing(fade, {
      toValue: 0,
      duration: REDUCED_MOTION_FADE_MS,
      useNativeDriver: true,
    }).start(() => onClose());
  }, [fade, onClose]);

  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      scaleRef.current <= 1.02 && gesture.dy > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
    onMoveShouldSetPanResponder: (_, gesture) =>
      scaleRef.current <= 1.02 && gesture.dy > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
    onPanResponderMove: (_, gesture) => {
      if (gesture.dy > 0) dragY.setValue(dampDragDistance(gesture.dy));
    },
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dy > DISMISS_DRAG_DISTANCE || gesture.vy > DISMISS_DRAG_VELOCITY) {
        dismiss();
        return;
      }
      hapticSoft();
      if (reducedMotion) {
        animateWithMotion(dragY, 0, "gentle", true).start();
      } else {
        Animated.spring(dragY, {
          toValue: 0,
          stiffness: motionTokens.sheetSpring.stiffness,
          damping: motionTokens.sheetSpring.damping,
          mass: motionTokens.sheetSpring.mass,
          velocity: Math.max(-2, Math.min(2, gesture.vy)),
          useNativeDriver: true,
        }).start();
      }
    },
    onPanResponderTerminate: () => {
      animateWithMotion(dragY, 0, "gentle", reducedMotion).start();
    },
  }), [dragY, dismiss, reducedMotion]);

  const move = useCallback((step: number) => {
    setIndex(current => Math.max(0, Math.min(lastIndex, Math.min(current, lastIndex) + step)));
  }, [lastIndex]);

  const webSwipeRef = useWebHorizontalSwipe({
    distance: LIGHTBOX_SWIPE_DISTANCE,
    canStart: event => lastIndex > 0 && !(event.target instanceof Element && event.target.closest("button, [role=button]")),
    onSwipe: direction => move(direction === "left" ? 1 : -1),
    onArrow: direction => move(direction === "right" ? 1 : -1),
  });

  if (!visible || items.length === 0) return null;

  const dragScale = reducedMotion ? 1 : dragY.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.85],
    extrapolate: "clamp",
  });
  const dragOpacity = dragY.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.38],
    extrapolate: "clamp",
  });
  const backdropOpacity = Animated.multiply(fade, dragOpacity);
  const frostedTintColor = skin.isDark
    ? (Platform.OS === "android" ? "rgba(22, 26, 34, 0.94)" : "rgba(24, 28, 36, 0.82)")
    : (Platform.OS === "android" ? "rgba(244, 245, 248, 0.95)" : "rgba(244, 245, 248, 0.84)");
  const chromeInk = frostedBackdrop ? skin.colors.ink : ui.onDark;

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="none" onRequestClose={dismiss}>
      <Animated.View style={[styles.backdrop, {
        backgroundColor: frostedBackdrop ? "transparent" : ui.lightboxScrim,
        opacity: backdropOpacity,
      }]}>
        {frostedBackdrop && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {Platform.OS !== "android" && (
              <BlurView
                intensity={skin.isDark ? 36 : 48}
                tint={skin.isDark ? "systemUltraThinMaterialDark" : "systemUltraThinMaterialLight"}
                style={StyleSheet.absoluteFill}
              />
            )}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: frostedTintColor }]} />
          </View>
        )}
        <SafeAreaView style={styles.modal} accessibilityViewIsModal>
          <Animated.View style={[styles.toolbar, { opacity: fade }]}>
            {title ? (
              <Text accessibilityRole="header" style={[typography.body, styles.title, { color: chromeInk }]} numberOfLines={1}>
                {title}
              </Text>
            ) : (
              <Text accessibilityLiveRegion="polite" style={[typography.caption, styles.count, { color: chromeInk, backgroundColor: frostedBackdrop ? "transparent" : ui.lightboxScrim }]}>
                {visibleIndex + 1} / {items.length}
              </Text>
            )}
            <View style={styles.toolbarRight}>
              {headerActions}
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                onPress={dismiss}
                style={[styles.control, !frostedBackdrop && { backgroundColor: ui.lightboxScrim }]}
                contentStyle={styles.controlInner}
              >
                {frostedBackdrop && (
                  <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
                )}
                <Ionicons name="close" size={20} color={chromeInk} />
              </PressableScale>
            </View>
          </Animated.View>
          {notice}
          <Animated.View
            style={[
              styles.stageWrap,
              { transform: [{ translateY: reducedMotion ? 0 : dragY }, { scale: dragScale }] },
            ]}
            {...panResponder.panHandlers}
          >
            {Platform.OS === "web" ? (
              <View
                ref={webSwipeRef}
                style={[styles.stage, { touchAction: "pan-y" } as object]}
                tabIndex={lastIndex > 0 ? 0 : undefined}
                accessibilityLabel={lastIndex > 0 ? "大图预览，可左右滑动切换图片" : undefined}
              >
                <View style={styles.frame}>{items[visibleIndex]?.render()}</View>
              </View>
            ) : (
              <View
                style={styles.pager}
                onLayout={event => {
                  const { width, height } = event.nativeEvent.layout;
                  setPageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
                }}
              >
                {pageWidth > 0 && pageHeight > 0 && (
                  <FlatList
                    key={pageWidth}
                    horizontal
                    pagingEnabled
                    scrollEnabled={lastIndex > 0}
                    showsHorizontalScrollIndicator={false}
                    initialScrollIndex={visibleIndex}
                    initialNumToRender={2}
                    windowSize={3}
                    getItemLayout={(_, idx) => ({ length: pageWidth, offset: pageWidth * idx, index: idx })}
                    data={items}
                    keyExtractor={(item) => item.key}
                    onScroll={event => {
                      const page = Math.round(event.nativeEvent.contentOffset.x / pageWidth);
                      setIndex(Math.max(0, Math.min(lastIndex, page)));
                    }}
                    scrollEventThrottle={16}
                    renderItem={({ item }) => (
                      <View style={[styles.stage, { flex: 0, width: pageWidth, height: pageHeight }]}>
                        <View style={styles.frame}>{item.render()}</View>
                      </View>
                    )}
                  />
                )}
              </View>
            )}
          </Animated.View>
        </SafeAreaView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  modal: { flex: 1, width: "100%", height: "100%" },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  toolbarRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    flex: 1,
    fontWeight: "600",
  },
  count: {
    overflow: "hidden",
    borderRadius: RADIUS.chip,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontWeight: "600",
  },
  control: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.chip,
  },
  controlInner: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  stageWrap: {
    flex: 1,
  },
  stage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  pager: {
    flex: 1,
  },
  frame: {
    width: "100%",
    height: "100%",
  },
});
