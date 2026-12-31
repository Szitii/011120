import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Animated, PanResponder, Platform, useWindowDimensions, type LayoutChangeEvent, type View } from "react-native";
import { useWebHorizontalSwipe } from "../components/useWebHorizontalSwipe";
import { frameLeft } from "../state/web-frame";
import { animateWithMotion, MOTION_SPRING, REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";
import { createPageMotion, USE_IOS_PAGE_SLIDE } from "./page-curl";
import { BACK_GESTURE_DISTANCE, clamp, computeCurlAngleDeg, dragAxis, GRAB_SLOP_PX, isBackSwipe, otherPageSlot, turnsOver, uMaxForAngle,
  type Curl, type DragAxis, type PageSlot, type TurnDirection } from "./page-turn";
import { SYSTEM_EDGE_WIDTH } from "./styles";
import type { Diary } from "./useDiary";

const WEB_BACK_TOUCH_WIDTH = 112;
const WEB_BACK_MOUSE_WIDTH = 144;
const READER_FADE_HALF = REDUCED_MOTION_FADE_MS / 2;
const PAGE_SETTLE_SPRING = { ...MOTION_SPRING.gentle, overshootClamping: true };

/**
 * Which page of the open book is on top, and how it is turned: by dragging, by a tap on its corner, or with a fade
 * where less motion is asked for. Two slots take turns, so the next page is drawn before this one moves.
 * `onLeave` is called when the book is closed from here, and must stay the same function.
 */
export function usePageTurn({ diary, bookOpen, startId, reducedMotion, menuOpen, onLeave }: {
  diary: Pick<Diary, "items" | "cursor" | "loadingOlder" | "read">;
  bookOpen: boolean;
  /** The entry to begin with; without one, the newest. */
  startId?: string;
  reducedMotion: boolean;
  /** Under an open menu nothing turns. */
  menuOpen: boolean;
  onLeave: () => void;
}) {
  const { items, cursor, loadingOlder, read } = diary;
  const { width: windowWidth } = useWindowDimensions();
  const [{ selectedId, activeSlot, curl, resetSelectedPage }, setPage] = useState<{
    selectedId?: string;
    activeSlot: PageSlot;
    curl?: Curl;
    resetSelectedPage?: boolean;
  }>({ selectedId: startId, activeSlot: 0 });
  const transition = useRef(new Animated.Value(1)).current;
  const readerOpacity = useRef(new Animated.Value(1)).current;

  const [pageMotion] = useState(() => [createPageMotion(), createPageMotion()] as const);
  const [slidePosition] = useState(() => new Animated.Value(0));
  const [slideOffsets] = useState(() => [new Animated.Value(0), new Animated.Value(1)] as const);
  const settledPosition = useRef(0);
  const rearSlot = otherPageSlot(activeSlot);
  const foldingSlot = curl?.direction === "prev" ? rearSlot : activeSlot;
  const curlProgress = useRef(new Animated.Value(0)).current;
  const liveAngleRef = useRef(0);
  const liveProgressRef = useRef(0);
  const touchStartX = useRef(0);
  const nativeBackStart = useRef<{ id: number; x: number; y: number }>(undefined);
  const nativeTouchStart = useRef<{ id: number; x: number; y: number }>(undefined);
  const webBackCandidate = useRef(false);
  const touchRelYRef = useRef<number | null>(null);
  const viewportTopYRef = useRef<number | null>(null);
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const pendingLaunchFrameRef = useRef<number | null>(null);
  const pendingTurnStart = useRef<{
    direction: TurnDirection;
    targetId?: string;
    apply: () => void;
    settle?: () => void;
  } | null>(null);
  const settlingAnimation = useRef<Animated.CompositeAnimation | null>(null);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stageWidth = stageSize.width > 0 ? stageSize.width : 356;
  const stageHeight = stageSize.height > 0 ? stageSize.height : 540;
  const hasMeasuredStage = stageSize.width > 0 && stageSize.height > 0;

  // Even square clip box large enough to cover the page at any curl angle
  const clipSize = useMemo(() => {
    const raw = Math.ceil(Math.hypot(stageWidth, stageHeight)) + 28;
    return raw % 2 === 0 ? raw : raw + 1;
  }, [stageHeight, stageWidth]);

  const turnModeRef = useRef<"idle" | "next" | "prev">("idle");
  const gestureAxisRef = useRef<DragAxis>("none");
  const isAnimatingTurnRef = useRef(false);
  const pendingTurn = useRef<string | undefined>(undefined);

  const restFoldX = stageWidth / 2 + 2;

  const cancelPendingFrames = useCallback(() => {
    if (pendingLaunchFrameRef.current !== null) {
      cancelAnimationFrame(pendingLaunchFrameRef.current);
      pendingLaunchFrameRef.current = null;
    }
    pendingTurnStart.current = null;
  }, []);

  const resetCurlState = useCallback((nextId?: string) => {
    cancelPendingFrames();
    const animation = settlingAnimation.current;
    settlingAnimation.current = null;
    animation?.stop();
    liveAngleRef.current = 0;
    liveProgressRef.current = 0;
    touchRelYRef.current = null;
    gestureAxisRef.current = "none";
    turnModeRef.current = "idle";
    isAnimatingTurnRef.current = false;
    setPage(previous => ({
      activeSlot: previous.activeSlot,
      selectedId: nextId ?? previous.selectedId,
      resetSelectedPage: true,
    }));
  }, [cancelPendingFrames]);

  useLayoutEffect(() => {
    if (curl) return;
    if (USE_IOS_PAGE_SLIDE) {
      if (resetSelectedPage) slidePosition.setValue(settledPosition.current);
    } else {
      // Recycle the rear clip after the stacking order has changed.
      pageMotion[rearSlot].angle.setValue(0);
      pageMotion[rearSlot].fold.setValue(restFoldX);
      curlProgress.setValue(0);
      if (resetSelectedPage) {
        pageMotion[activeSlot].angle.setValue(0);
        pageMotion[activeSlot].fold.setValue(restFoldX);
      }
    }
    if (turnModeRef.current !== "idle") {
      turnModeRef.current = "idle";
      isAnimatingTurnRef.current = false;
    }
  }, [activeSlot, curl, curlProgress, pageMotion, rearSlot, resetSelectedPage, restFoldX, slidePosition]);

  useLayoutEffect(() => {
    if (turnModeRef.current !== "idle") {
      resetCurlState();
      return;
    }
    for (const { angle, fold } of pageMotion) {
      angle.setValue(0);
      fold.setValue(restFoldX);
    }
  }, [stageHeight, restFoldX, pageMotion, resetCurlState]);

  useLayoutEffect(() => {
    const pending = pendingTurnStart.current;
    if (!pending || curl?.direction !== pending.direction) return;
    if (USE_IOS_PAGE_SLIDE) {
      const side = curl.direction === "next" ? 1 : -1;
      slideOffsets[rearSlot].setValue(side - settledPosition.current);
    } else if (curl.direction === "next") {
      // On reversal, the previous page has just moved behind the selected one.
      pageMotion[rearSlot].angle.setValue(0);
      pageMotion[rearSlot].fold.setValue(restFoldX);
    }
    pendingLaunchFrameRef.current = requestAnimationFrame(() => {
      pendingLaunchFrameRef.current = null;
      if (pendingTurnStart.current !== pending) return;
      pendingTurnStart.current = null;
      pending.apply();
      pending.settle?.();
    });
    return () => {
      if (pendingLaunchFrameRef.current !== null) {
        cancelAnimationFrame(pendingLaunchFrameRef.current);
        pendingLaunchFrameRef.current = null;
      }
    };
  }, [curl, pageMotion, rearSlot, restFoldX, slideOffsets]);

  const measureViewportTop = useCallback(() => {
    viewportRef.current?.measureInWindow?.((_x, y) => {
      if (Number.isFinite(y)) viewportTopYRef.current = y;
    });
  }, []);

  const selectedIndex = items.findIndex(item => item.id === selectedId);
  const pageIndex = Math.max(0, selectedIndex);
  const entry = items[pageIndex];
  const nextEntry = items[pageIndex + 1];
  const prevEntry = pageIndex > 0 ? items[pageIndex - 1] : undefined;
  useEffect(() => {
    if (!pendingTurn.current || loadingOlder || curl) return;
    const from = items.findIndex(item => item.id === pendingTurn.current);
    pendingTurn.current = undefined;
    const target = from >= 0 ? items[from + 1] : undefined;
    if (target) resetCurlState(target.id);
  }, [curl, items, loadingOlder, resetCurlState]);
  // A turn waits for the older page it asked for only while that page is still being read for this book.
  useEffect(() => {
    if (!bookOpen) return;
    return () => { pendingTurn.current = undefined; };
  }, [bookOpen, read]);

  /** The book rises a little as it opens. */
  function open() {
    readerOpacity.stopAnimation();
    readerOpacity.setValue(1);
    transition.stopAnimation();
    if (reducedMotion) {
      transition.setValue(1);
      return;
    }
    transition.setValue(0.97);
    requestAnimationFrame(() => {
      animateWithMotion(transition, 1, "gentle", false).start();
    });
  }

  const close = useCallback(() => {
    readerOpacity.stopAnimation();
    readerOpacity.setValue(1);
    transition.stopAnimation();
    transition.setValue(1);
    resetCurlState();
    onLeave();
  }, [onLeave, readerOpacity, resetCurlState, transition]);

  const requestOlderPage = useCallback(() => {
    if (items[pageIndex] && cursor && !loadingOlder) {
      pendingTurn.current = items[pageIndex].id;
      void read(cursor);
    }
  }, [cursor, items, loadingOlder, pageIndex, read]);

  const webBackSwipeRef = useWebHorizontalSwipe({
    distance: BACK_GESTURE_DISTANCE,
    rightOnly: true,
    canStart: (event, node) => {
      const mouse = event.pointerType === "mouse";
      const bounds = node.getBoundingClientRect();
      const withinReader = event.clientX - bounds.left <= Math.min(bounds.width / 3, mouse ? WEB_BACK_MOUSE_WIDTH : WEB_BACK_TOUCH_WIDTH);
      webBackCandidate.current = !menuOpen && !isAnimatingTurnRef.current
        && turnModeRef.current === "idle"
        && (mouse || event.clientX >= SYSTEM_EDGE_WIDTH)
        && withinReader
        && !(event.target instanceof Element && event.target.closest("button, [role=button], input, textarea"));
      return webBackCandidate.current;
    },
    onSwipe: close,
  });

  const nativeBackGesture = useMemo(() => PanResponder.create({
    // This surface sits outside the paper's ScrollView, so it can own the touch from the start.
    onStartShouldSetPanResponder: event => !menuOpen && !isAnimatingTurnRef.current
      && turnModeRef.current === "idle" && event.nativeEvent.touches.length === 1
      && event.nativeEvent.pageX >= SYSTEM_EDGE_WIDTH,
    onPanResponderGrant: event => {
      const touch = event.nativeEvent.touches[0];
      nativeBackStart.current = touch ? { id: touch.identifier, x: touch.pageX, y: touch.pageY } : undefined;
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderStart: (_, gesture) => {
      if (gesture.numberActiveTouches > 1) nativeBackStart.current = undefined;
    },
    onPanResponderRelease: (event, gesture) => {
      const start = nativeBackStart.current;
      nativeBackStart.current = undefined;
      if (!start) return;
      const end = event.nativeEvent.changedTouches.find(touch => touch.identifier === start.id);
      const dx = end ? end.pageX - start.x : gesture.dx;
      const dy = end ? end.pageY - start.y : gesture.dy;
      if (isBackSwipe(dx, dy)) close();
    },
    onPanResponderTerminate: () => { nativeBackStart.current = undefined; },
  }), [close, menuOpen]);

  const claimHorizontalGesture = useCallback((dx: number, dy: number, startX: number, touches: number): boolean => {
    if (!entry || menuOpen || isAnimatingTurnRef.current || touches !== 1
      || startX < SYSTEM_EDGE_WIDTH || startX > windowWidth - SYSTEM_EDGE_WIDTH) return false;
    if (gestureAxisRef.current === "vertical") return false;
    if (gestureAxisRef.current !== "none") return true;
    gestureAxisRef.current = dragAxis(dx, dy, startX, Platform.OS === "web", webBackCandidate.current);
    return gestureAxisRef.current === "horizontal" || gestureAxisRef.current === "back";
  }, [entry, menuOpen, windowWidth]);

  const updateCurl = useCallback((direction: TurnDirection, angle: number, fold: number, progress: number) => {
    const entering = turnModeRef.current !== direction;
    const motion = pageMotion[direction === "next" ? activeSlot : rearSlot];
    const targetId = direction === "next" ? nextEntry?.id : prevEntry?.id;
    const apply = () => {
      if (USE_IOS_PAGE_SLIDE) {
        const displacement = direction === "next" ? -progress : 1 - progress;
        slidePosition.setValue(settledPosition.current + displacement);
        return;
      }
      motion.angle.setValue(angle);
      motion.fold.setValue(fold);
      curlProgress.setValue(progress);
    };
    liveAngleRef.current = angle;
    liveProgressRef.current = progress;
    if (entering) {
      cancelPendingFrames();
      if (USE_IOS_PAGE_SLIDE) {
        slidePosition.setValue(settledPosition.current);
      } else {
        // Start the curl from its resting edge when a drag changes direction.
        pageMotion[activeSlot].angle.setValue(0);
        pageMotion[activeSlot].fold.setValue(restFoldX);
        if (direction === "prev") {
          motion.angle.setValue(angle);
          motion.fold.setValue(-uMaxForAngle(stageWidth, stageHeight, angle));
        }
        curlProgress.setValue(direction === "next" ? 0 : 1);
      }
      turnModeRef.current = direction;
      pendingTurnStart.current = { direction, targetId, apply };
      setPage(previous => ({ ...previous, selectedId: entry?.id, curl: { direction, targetId } }));
    } else if (pendingTurnStart.current) {
      pendingTurnStart.current.apply = apply;
    } else {
      apply();
    }
  }, [
    activeSlot, cancelPendingFrames, curlProgress, entry?.id, nextEntry?.id, pageMotion,
    prevEntry?.id, rearSlot, restFoldX, slidePosition, stageHeight, stageWidth,
  ]);

  const settleCurl = useCallback((direction: TurnDirection, targetId?: string, releaseVx = 0) => {
    isAnimatingTurnRef.current = true;
    const { angle, fold } = pageMotion[direction === "next" ? activeSlot : rearSlot];
    const startAngle = liveAngleRef.current;
    const endAngle = targetId ? startAngle * (direction === "next" ? 0.42 : 0.35) : startAngle;
    const safeUMax = Math.max(
      uMaxForAngle(stageWidth, stageHeight, startAngle),
      uMaxForAngle(stageWidth, stageHeight, endAngle),
    );
    const endsCovered = targetId ? direction === "next" : direction === "prev";
    const destP = endsCovered ? 1 : 0;
    const destU = (destP === 1 ? -1 : 1) * (safeUMax + (targetId ? 12 : 4));
    const velocity = Math.min(2, Math.abs(releaseVx)) * (direction === "next" ? 1 : -1);
    const slideDestination = settledPosition.current + (targetId ? (direction === "next" ? -1 : 1) : 0);

    const runSpring = () => {
      const animation = USE_IOS_PAGE_SLIDE
        ? Animated.spring(slidePosition, {
            ...PAGE_SETTLE_SPRING,
            toValue: slideDestination,
            velocity: -velocity,
          })
        : Animated.parallel([
            Animated.spring(fold, { ...PAGE_SETTLE_SPRING, toValue: destU }),
            ...(targetId ? [Animated.spring(angle, { ...PAGE_SETTLE_SPRING, toValue: endAngle })] : []),
            Animated.spring(curlProgress, { ...PAGE_SETTLE_SPRING, toValue: destP, velocity }),
          ]);
      settlingAnimation.current = animation;
      animation.start(({ finished }) => {
        if (settlingAnimation.current !== animation) return;
        settlingAnimation.current = null;
        if (!finished || !targetId) {
          resetCurlState();
          return;
        }
        liveAngleRef.current = 0;
        liveProgressRef.current = 0;
        touchRelYRef.current = null;
        gestureAxisRef.current = "none";
        if (USE_IOS_PAGE_SLIDE) settledPosition.current = slideDestination;
        setPage({ selectedId: targetId, activeSlot: rearSlot });
      });
    };

    if (pendingTurnStart.current) {
      pendingTurnStart.current.settle = runSpring;
    } else {
      runSpring();
    }
  }, [activeSlot, curlProgress, pageMotion, rearSlot, resetCurlState, slidePosition, stageHeight, stageWidth]);

  const completePageCurl = useCallback((
    direction: TurnDirection,
    releaseVx = 0,
    presetAngleDeg?: number,
  ) => {
    if (isAnimatingTurnRef.current) return;
    const pending = pendingTurnStart.current;
    const targetId = pending?.direction === direction
      ? pending.targetId
      : curl?.direction === direction ? curl.targetId : undefined;
    const target = targetId
      ? items.find(item => item.id === targetId)
      : direction === "next" ? nextEntry : prevEntry;
    if (!entry || !target) {
      if (direction === "next") requestOlderPage();
      if (turnModeRef.current !== "idle") settleCurl(direction);
      return;
    }
    if (reducedMotion) {
      isAnimatingTurnRef.current = true;
      Animated.timing(readerOpacity, { toValue: 0, duration: READER_FADE_HALF, useNativeDriver: true })
        .start(({ finished }) => {
          if (!finished) return;
          resetCurlState(target.id);
          isAnimatingTurnRef.current = true;
          Animated.timing(readerOpacity, { toValue: 1, duration: READER_FADE_HALF, useNativeDriver: true })
            .start(({ finished }) => { if (finished) isAnimatingTurnRef.current = false; });
        });
      return;
    }
    if (turnModeRef.current !== direction) {
      const angle = presetAngleDeg ?? 0;
      const uMax = uMaxForAngle(stageWidth, stageHeight, angle);
      updateCurl(direction, angle, direction === "next" ? uMax : -uMax, direction === "next" ? 0 : 1);
    }

    settleCurl(direction, target.id, releaseVx);
  }, [
    curl, entry, items, nextEntry, prevEntry, readerOpacity, reducedMotion, requestOlderPage,
    resetCurlState, settleCurl, stageHeight, stageWidth, updateCurl,
  ]);

  const pageGesture = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: (evt) => {
      if (!isAnimatingTurnRef.current) {
        gestureAxisRef.current = "none";
        touchRelYRef.current = null;
        const { pageX, pageY } = evt.nativeEvent;
        const touch = evt.nativeEvent.touches?.[0];
        touchStartX.current = (touch?.pageX ?? pageX) - frameLeft();
        nativeTouchStart.current = Platform.OS !== "web" && evt.nativeEvent.touches?.length === 1 && touch
          ? { id: touch.identifier, x: touch.pageX, y: touch.pageY }
          : undefined;
        if (typeof pageY === "number" && viewportTopYRef.current !== null) {
          touchRelYRef.current = clamp(pageY - viewportTopYRef.current, 0, stageHeight);
        }
      }
      return false;
    },
    onMoveShouldSetPanResponder: (_, gesture) => claimHorizontalGesture(gesture.dx, gesture.dy, touchStartX.current, gesture.numberActiveTouches),
    onMoveShouldSetPanResponderCapture: (_, gesture) => claimHorizontalGesture(gesture.dx, gesture.dy, touchStartX.current, gesture.numberActiveTouches),
    onPanResponderTerminationRequest: () => false,
    onPanResponderStart: (_, gesture) => {
      if (gesture.numberActiveTouches > 1) nativeTouchStart.current = undefined;
    },
    onPanResponderMove: (_, gesture) => {
      if (gesture.numberActiveTouches !== 1) {
        gestureAxisRef.current = "vertical";
        return;
      }
      if (reducedMotion || !entry || isAnimatingTurnRef.current || gestureAxisRef.current !== "horizontal") return;
      const dx = gesture.dx;
      const dy = gesture.dy;
      const relY = touchRelYRef.current !== null
        ? touchRelYRef.current
        : viewportTopYRef.current !== null
          ? clamp(gesture.y0 - viewportTopYRef.current, 0, stageHeight)
          : stageHeight / 2;

      const travelSpan = Math.max(150, stageWidth * 0.88);

      if (dx < -GRAB_SLOP_PX) {
        const entering = turnModeRef.current !== "next";
        const targetAngle = computeCurlAngleDeg("next", relY, stageHeight, dy);
        const angle = entering
          ? targetAngle
          : liveAngleRef.current * 0.74 + targetAngle * 0.26;
        const uMax = uMaxForAngle(stageWidth, stageHeight, angle);
        const effectiveDx = dx + GRAB_SLOP_PX;
        const rawP = -effectiveDx / travelSpan;
        const p = nextEntry ? clamp(rawP, 0, 1) : Math.min(0.07, rawP * 0.18);
        const nextU = uMax * (1 - 2 * p);

        updateCurl("next", angle, nextU, p);
      } else if (dx > GRAB_SLOP_PX && prevEntry) {
        const entering = turnModeRef.current !== "prev";
        const targetAngle = computeCurlAngleDeg("prev", relY, stageHeight, dy);
        const angle = entering
          ? targetAngle
          : liveAngleRef.current * 0.74 + targetAngle * 0.26;
        const uMax = uMaxForAngle(stageWidth, stageHeight, angle);
        const effectiveDx = dx - GRAB_SLOP_PX;
        const p = clamp(1 - effectiveDx / travelSpan, 0, 1);
        const nextU = uMax * (1 - 2 * p);

        updateCurl("prev", angle, nextU, p);
      }
    },
    onPanResponderRelease: (event, gesture) => {
      const start = nativeTouchStart.current;
      nativeTouchStart.current = undefined;
      const axis = gestureAxisRef.current;
      gestureAxisRef.current = "none";
      if (!entry || isAnimatingTurnRef.current) return;
      if (axis === "back") {
        // PanResponder resets dx/dy on grant, after the swipe has already started.
        const end = start && event.nativeEvent.changedTouches.find(touch => touch.identifier === start.id);
        if (!start || !end) return;
        const dx = end.pageX - start.x;
        if (isBackSwipe(dx, end.pageY - start.y)) close();
        return;
      }
      if (reducedMotion && axis === "horizontal") {
        if (Math.abs(gesture.dx) >= BACK_GESTURE_DISTANCE && Math.abs(gesture.dx) >= Math.abs(gesture.dy) * 1.35) {
          completePageCurl(gesture.dx < 0 ? "next" : "prev");
        }
        return;
      }
      const mode = turnModeRef.current;
      if (axis !== "horizontal") {
        if (mode !== "idle") settleCurl(mode);
        return;
      }
      if (mode === "next") {
        if (turnsOver("next", liveProgressRef.current, gesture.vx) && (nextEntry || cursor)) {
          completePageCurl("next", gesture.vx);
        } else {
          settleCurl("next");
        }
      } else if (mode === "prev") {
        if (turnsOver("prev", 1 - liveProgressRef.current, gesture.vx) && prevEntry) {
          completePageCurl("prev", gesture.vx);
        } else {
          settleCurl("prev");
        }
      }
    },
    onPanResponderTerminate: () => {
      nativeTouchStart.current = undefined;
      gestureAxisRef.current = "none";
      const mode = turnModeRef.current;
      if (mode !== "idle" && !isAnimatingTurnRef.current) settleCurl(mode);
    },
  }), [
    claimHorizontalGesture,
    close,
    completePageCurl,
    cursor,
    entry,
    nextEntry,
    prevEntry,
    reducedMotion,
    settleCurl,
    stageHeight,
    stageWidth,
    updateCurl,
  ]);

  useEffect(() => () => {
    cancelPendingFrames();
    const animation = settlingAnimation.current;
    settlingAnimation.current = null;
    animation?.stop();
    transition.stopAnimation();
    for (const { angle, fold } of pageMotion) {
      angle.stopAnimation();
      fold.stopAnimation();
    }
    curlProgress.stopAnimation();
  }, [cancelPendingFrames, curlProgress, pageMotion, transition]);

  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const measuredWidth = event.nativeEvent.layout.width;
    const width = USE_IOS_PAGE_SLIDE ? measuredWidth : Math.round(measuredWidth);
    const height = Math.round(event.nativeEvent.layout.height);
    if (width > 120 && height > 200) {
      setStageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
    measureViewportTop();
  }, [measureViewportTop]);

  return {
    /** `found`: false while the entry that was asked for has not been read yet, and the newest one is shown. */
    selectedId, found: selectedIndex >= 0, entry, nextEntry, pageIndex,
    open, close,
    turn: completePageCurl,
    curl, activeSlot, foldingSlot,
    stage: { width: stageWidth, height: stageHeight, clipSize, measured: hasMeasuredStage, ref: viewportRef, onLayout: onViewportLayout },
    motion: { page: pageMotion, progress: curlProgress, slidePosition, slideOffsets, opacity: readerOpacity, scale: transition },
    /** For the reader, for the web and for the strip outside the paper on a phone: they turn pages and leave the book. */
    gestures: { page: pageGesture.panHandlers, webBack: webBackSwipeRef, nativeBack: nativeBackGesture.panHandlers },
  };
}

export type PageTurn = ReturnType<typeof usePageTurn>;
