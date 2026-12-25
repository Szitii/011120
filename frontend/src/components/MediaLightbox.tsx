import React, { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Animated, FlatList, PanResponder, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "./SafeArea";
import { Modal } from "./AppModal";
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
const DISMISS_DRAG_DISTANCE = 58;
const DISMISS_DRAG_VELOCITY = 0.45;
const DRAG_SOFT_THRESHOLD = 96;
const MIN_ZOOM_SCALE = 1;
const MAX_ZOOM_SCALE = 3;
const DOUBLE_TAP_SCALE = 2.4;

function dampSignedDrag(dy: number): number {
  const abs = Math.abs(dy);
  const sign = dy < 0 ? -1 : 1;
  if (abs <= DRAG_SOFT_THRESHOLD) return dy;
  return sign * (DRAG_SOFT_THRESHOLD + (abs - DRAG_SOFT_THRESHOLD) * 0.45);
}

function touchDistance(touches: readonly { pageX: number; pageY: number }[]): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

function clampValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export interface MediaLightboxItem {
  key: string;
  render: () => React.ReactNode;
  canZoom?: boolean;
}

export function MediaLightbox({
  visible = true,
  items,
  initialIndex = 0,
  title,
  notice,
  headerActions,
  footer,
  chromeVisible = true,
  onSingleTap,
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
  footer?: React.ReactNode;
  chromeVisible?: boolean;
  onSingleTap?: () => void;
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
  const zoomScale = useRef(new Animated.Value(1)).current;
  const panX = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const scaleRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const pinchStart = useRef<{ dist: number; baseScale: number } | null>(null);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef(0);
  const singleTapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touchStartPos = useRef<{ x: number; y: number } | null>(null);
  const touchMoved = useRef(false);
  const iosScrollRefs = useRef<Record<number, ComponentRef<typeof ScrollView> | null>>({});
  const [isZoomed, setIsZoomed] = useState(false);

  const clearTapTimer = useCallback(() => {
    if (singleTapTimer.current) {
      clearTimeout(singleTapTimer.current);
      singleTapTimer.current = undefined;
    }
  }, []);

  useEffect(() => clearTapTimer, [clearTapTimer]);

  const canZoomCurrent = items[visibleIndex]?.canZoom !== false;
  const canZoomRef = useRef(canZoomCurrent);
  canZoomRef.current = canZoomCurrent;

  const resetZoom = useCallback((animated = false) => {
    scaleRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    pinchStart.current = null;
    panStart.current = null;
    setIsZoomed(false);
    if (Platform.OS === "ios") {
      const scroller = iosScrollRefs.current[visibleIndex] as (ScrollView & {
        scrollResponderZoomTo?: (rect: { x: number; y: number; width: number; height: number; animated?: boolean }) => void;
      }) | null;
      if (scroller?.scrollResponderZoomTo && pageWidth > 0 && pageHeight > 0) {
        scroller.scrollResponderZoomTo({ x: 0, y: 0, width: pageWidth, height: pageHeight, animated });
      }
      return;
    }
    if (!animated || reducedMotion) {
      zoomScale.setValue(1);
      panX.setValue(0);
      panY.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.spring(zoomScale, { toValue: 1, ...motionTokens.sheetSpring, useNativeDriver: true }),
      Animated.spring(panX, { toValue: 0, ...motionTokens.sheetSpring, useNativeDriver: true }),
      Animated.spring(panY, { toValue: 0, ...motionTokens.sheetSpring, useNativeDriver: true }),
    ]).start();
  }, [zoomScale, panX, panY, reducedMotion, visibleIndex, pageWidth, pageHeight]);

  useEffect(() => {
    setIndex(Math.max(0, Math.min(lastIndex, initialIndex)));
    resetZoom(false);
  }, [initialIndex, lastIndex, visible, resetZoom]);

  useEffect(() => {
    resetZoom(false);
  }, [visibleIndex, resetZoom]);

  useEffect(() => {
    if (!canZoomCurrent && isZoomed) {
      resetZoom(false);
    }
  }, [canZoomCurrent, isZoomed, resetZoom]);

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
    clearTapTimer();
    hapticSoft();
    Animated.timing(fade, {
      toValue: 0,
      duration: REDUCED_MOTION_FADE_MS,
      useNativeDriver: true,
    }).start(() => onClose());
  }, [clearTapTimer, fade, onClose]);

  const toggleDoubleTapZoom = useCallback((tapX?: number, tapY?: number) => {
    if (!canZoomRef.current) return;
    if (Platform.OS === "ios") {
      const scroller = iosScrollRefs.current[visibleIndex] as (ScrollView & {
        scrollResponderZoomTo?: (rect: { x: number; y: number; width: number; height: number; animated?: boolean }) => void;
      }) | null;
      if (!scroller?.scrollResponderZoomTo || pageWidth <= 0 || pageHeight <= 0) return;
      const zoomingIn = scaleRef.current <= 1.05;
      if (zoomingIn) {
        const w = pageWidth / DOUBLE_TAP_SCALE;
        const h = pageHeight / DOUBLE_TAP_SCALE;
        const cx = tapX ?? pageWidth / 2;
        const cy = tapY ?? pageHeight / 2;
        const x = clampValue(cx - w / 2, 0, pageWidth - w);
        const y = clampValue(cy - h / 2, 0, pageHeight - h);
        scroller.scrollResponderZoomTo({ x, y, width: w, height: h, animated: !reducedMotion });
      } else {
        scroller.scrollResponderZoomTo({ x: 0, y: 0, width: pageWidth, height: pageHeight, animated: !reducedMotion });
      }
      return;
    }

    const next = scaleRef.current > 1.05 ? MIN_ZOOM_SCALE : DOUBLE_TAP_SCALE;
    scaleRef.current = next;
    setIsZoomed(next > 1.02);
    if (next <= 1.02) {
      panRef.current = { x: 0, y: 0 };
    }
    if (reducedMotion) {
      zoomScale.setValue(next);
      if (next <= 1.02) {
        panX.setValue(0);
        panY.setValue(0);
      }
      return;
    }
    Animated.parallel([
      Animated.spring(zoomScale, { toValue: next, ...motionTokens.sheetSpring, useNativeDriver: true }),
      ...(next <= 1.02
        ? [
            Animated.spring(panX, { toValue: 0, ...motionTokens.sheetSpring, useNativeDriver: true }),
            Animated.spring(panY, { toValue: 0, ...motionTokens.sheetSpring, useNativeDriver: true }),
          ]
        : []),
    ]).start();
  }, [zoomScale, panX, panY, reducedMotion, visibleIndex, pageWidth, pageHeight]);

  const handleTapEnd = useCallback((itemIdx: number, itemZoomable: boolean, x?: number, y?: number) => {
    if (touchMoved.current || itemIdx !== visibleIndex) return;
    clearTapTimer();
    const now = Date.now();
    if (now - lastTap.current < 220) {
      lastTap.current = 0;
      if (itemZoomable) toggleDoubleTapZoom(x, y);
      return;
    }
    lastTap.current = now;
    singleTapTimer.current = setTimeout(() => {
      singleTapTimer.current = undefined;
      if (onSingleTap) {
        onSingleTap();
      } else if (scaleRef.current <= 1.02) {
        dismiss();
      }
    }, 220);
  }, [clearTapTimer, dismiss, onSingleTap, toggleDoubleTapZoom, visibleIndex]);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: evt =>
      Platform.OS !== "ios" && canZoomRef.current && evt.nativeEvent.touches.length >= 2,
    onMoveShouldSetPanResponderCapture: (evt, gesture) => {
      if (Platform.OS === "ios") return false;
      if (evt.nativeEvent.touches.length >= 2) return canZoomRef.current;
      if (canZoomRef.current && scaleRef.current > 1.02) return Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4;
      return scaleRef.current <= 1.02 && Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.15;
    },
    onMoveShouldSetPanResponder: (evt, gesture) => {
      if (Platform.OS === "ios") return false;
      if (evt.nativeEvent.touches.length >= 2) return canZoomRef.current;
      if (canZoomRef.current && scaleRef.current > 1.02) return Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4;
      return scaleRef.current <= 1.02 && Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.15;
    },
    onPanResponderGrant: evt => {
      if (Platform.OS === "ios") return;
      const touches = evt.nativeEvent.touches;
      if (touches.length >= 2 && canZoomRef.current) {
        pinchStart.current = { dist: Math.max(1, touchDistance(touches)), baseScale: scaleRef.current };
        panStart.current = null;
      } else if (canZoomRef.current && scaleRef.current > 1.02) {
        panStart.current = { ...panRef.current };
        pinchStart.current = null;
      }
    },
    onPanResponderMove: (evt, gesture) => {
      if (Platform.OS !== "ios") {
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2 && canZoomRef.current) {
          const dist = touchDistance(touches);
          if (!pinchStart.current) {
            pinchStart.current = { dist: Math.max(1, dist), baseScale: scaleRef.current };
            return;
          }
          const raw = pinchStart.current.baseScale * (dist / pinchStart.current.dist);
          const nextScale = clampValue(raw, 0.85, 3.6);
          scaleRef.current = nextScale;
          zoomScale.setValue(nextScale);
          if (nextScale > 1.02 && !isZoomed) setIsZoomed(true);
          return;
        }
        if (scaleRef.current > 1.02) {
          const base = panStart.current ?? panRef.current;
          const maxX = Math.max(0, ((pageWidth || 360) * (scaleRef.current - 1)) / 2);
          const maxY = Math.max(0, ((pageHeight || 480) * (scaleRef.current - 1)) / 2);
          const nx = clampValue(base.x + gesture.dx, -maxX, maxX);
          const ny = clampValue(base.y + gesture.dy, -maxY, maxY);
          panRef.current = { x: nx, y: ny };
          panX.setValue(nx);
          panY.setValue(ny);
          return;
        }
      }
      dragY.setValue(dampSignedDrag(gesture.dy));
    },
    onPanResponderRelease: (_, gesture) => {
      if (Platform.OS !== "ios") {
        if (pinchStart.current) {
          pinchStart.current = null;
          const clamped = clampValue(scaleRef.current, MIN_ZOOM_SCALE, MAX_ZOOM_SCALE);
          scaleRef.current = clamped;
          const zoomed = clamped > 1.02;
          setIsZoomed(zoomed);
          if (!zoomed) {
            resetZoom(true);
          } else {
            const maxX = Math.max(0, ((pageWidth || 360) * (clamped - 1)) / 2);
            const maxY = Math.max(0, ((pageHeight || 480) * (clamped - 1)) / 2);
            const nx = clampValue(panRef.current.x, -maxX, maxX);
            const ny = clampValue(panRef.current.y, -maxY, maxY);
            panRef.current = { x: nx, y: ny };
            if (reducedMotion) {
              zoomScale.setValue(clamped);
              panX.setValue(nx);
              panY.setValue(ny);
            } else {
              Animated.parallel([
                Animated.spring(zoomScale, { toValue: clamped, ...motionTokens.sheetSpring, useNativeDriver: true }),
                Animated.spring(panX, { toValue: nx, ...motionTokens.sheetSpring, useNativeDriver: true }),
                Animated.spring(panY, { toValue: ny, ...motionTokens.sheetSpring, useNativeDriver: true }),
              ]).start();
            }
          }
          return;
        }
        if (scaleRef.current > 1.02) {
          panStart.current = null;
          return;
        }
      }
      if (scaleRef.current > 1.02) return;
      if (Math.abs(gesture.dy) > DISMISS_DRAG_DISTANCE || Math.abs(gesture.vy) > DISMISS_DRAG_VELOCITY) {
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
      pinchStart.current = null;
      panStart.current = null;
      if (scaleRef.current <= 1.02) {
        animateWithMotion(dragY, 0, "gentle", reducedMotion).start();
      }
    },
  }), [dragY, dismiss, reducedMotion, zoomScale, panX, panY, pageWidth, pageHeight, isZoomed, resetZoom]);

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
    inputRange: [-240, 0, 240],
    outputRange: [0.84, 1, 0.84],
    extrapolate: "clamp",
  });
  const dragOpacity = dragY.interpolate({
    inputRange: [-240, 0, 240],
    outputRange: [0.3, 1, 0.3],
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
          {chromeVisible && (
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
          )}
          {chromeVisible && notice}
          <Animated.View
            style={[
              styles.stageWrap,
              { transform: [{ translateY: reducedMotion || Platform.OS === "ios" ? 0 : dragY }, { scale: dragScale }] },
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
                    scrollEnabled={lastIndex > 0 && (Platform.OS === "ios" || !isZoomed)}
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
                    renderItem={({ item, index: itemIdx }) => {
                      const itemZoomable = item.canZoom !== false;
                      if (Platform.OS === "ios") {
                        return (
                          <ScrollView
                            ref={ref => { iosScrollRefs.current[itemIdx] = ref; }}
                            style={{ width: pageWidth, height: pageHeight }}
                            contentContainerStyle={[styles.stage, { width: pageWidth, height: pageHeight }]}
                            maximumZoomScale={itemZoomable ? MAX_ZOOM_SCALE : 1}
                            minimumZoomScale={MIN_ZOOM_SCALE}
                            bouncesZoom={itemZoomable}
                            alwaysBounceVertical={!isZoomed}
                            centerContent
                            showsHorizontalScrollIndicator={false}
                            showsVerticalScrollIndicator={false}
                            scrollEventThrottle={16}
                            onScroll={event => {
                              if (itemIdx !== visibleIndex) return;
                              const z = event.nativeEvent.zoomScale ?? 1;
                              scaleRef.current = z;
                              const zoomed = z > 1.02;
                              if (zoomed !== isZoomed) setIsZoomed(zoomed);
                              if (!zoomed) {
                                dragY.setValue(event.nativeEvent.contentOffset.y);
                              }
                            }}
                            onScrollEndDrag={event => {
                              if (itemIdx !== visibleIndex) return;
                              const z = event.nativeEvent.zoomScale ?? scaleRef.current;
                              const oy = event.nativeEvent.contentOffset.y;
                              const vy = event.nativeEvent.velocity?.y ?? 0;
                              if (z <= 1.02 && (Math.abs(oy) > 48 || Math.abs(vy) > 0.35)) {
                                dismiss();
                              }
                            }}
                            onTouchStart={evt => {
                              if (evt.nativeEvent.touches.length === 1) {
                                touchStartPos.current = { x: evt.nativeEvent.pageX, y: evt.nativeEvent.pageY };
                                touchMoved.current = false;
                              } else {
                                touchMoved.current = true;
                                clearTapTimer();
                              }
                            }}
                            onTouchMove={evt => {
                              if (evt.nativeEvent.touches.length > 1) {
                                touchMoved.current = true;
                                clearTapTimer();
                                return;
                              }
                              const start = touchStartPos.current;
                              if (start && Math.hypot(evt.nativeEvent.pageX - start.x, evt.nativeEvent.pageY - start.y) > 8) {
                                touchMoved.current = true;
                                clearTapTimer();
                              }
                            }}
                            onTouchEnd={evt => {
                              if (evt.nativeEvent.touches.length > 0) return;
                              handleTapEnd(itemIdx, itemZoomable, evt.nativeEvent.locationX, evt.nativeEvent.locationY);
                            }}
                          >
                            <View style={styles.frame}>{item.render()}</View>
                          </ScrollView>
                        );
                      }
                      return (
                        <View
                          style={[styles.stage, { flex: 0, width: pageWidth, height: pageHeight }]}
                          onTouchStart={evt => {
                            if (evt.nativeEvent.touches.length === 1) {
                              touchStartPos.current = { x: evt.nativeEvent.pageX, y: evt.nativeEvent.pageY };
                              touchMoved.current = false;
                            } else {
                              touchMoved.current = true;
                              clearTapTimer();
                            }
                          }}
                          onTouchMove={evt => {
                            if (evt.nativeEvent.touches.length > 1) {
                              touchMoved.current = true;
                              clearTapTimer();
                              return;
                            }
                            const start = touchStartPos.current;
                            if (start && Math.hypot(evt.nativeEvent.pageX - start.x, evt.nativeEvent.pageY - start.y) > 8) {
                              touchMoved.current = true;
                              clearTapTimer();
                            }
                          }}
                          onTouchEnd={evt => {
                            if (evt.nativeEvent.touches.length > 0) return;
                            handleTapEnd(itemIdx, itemZoomable);
                          }}
                        >
                          <Animated.View
                            style={[
                              styles.frame,
                              itemIdx === visibleIndex && {
                                transform: [{ translateX: panX }, { translateY: panY }, { scale: zoomScale }],
                              },
                            ]}
                          >
                            {item.render()}
                          </Animated.View>
                        </View>
                      );
                    }}
                  />
                )}
              </View>
            )}
          </Animated.View>
          {chromeVisible && footer}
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
