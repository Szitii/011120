import { advanceCursor } from "../state/page-cursor";
import { poll } from "../state/polling";
import { GlassActionGroups } from "../components/GlassActionGroups";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { Animated, BackHandler, PanResponder, Platform, Share, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setStringAsync } from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import type { DiaryEntry, DiaryWriteResult } from "../../../contracts/chat.ts";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { useWebHorizontalSwipe } from "../components/useWebHorizontalSwipe";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { SubPageHeader } from "../components/SubPageHeader";
import { CommunityButton } from "../components/kit";
import { DiaryShelf, type ShelfMeta } from "./DiaryShelf";
import type { OwnerCompanionSummary } from "../contracts";
import { useAppIsActive } from "../state/useAppIsActive";
import { animateWithMotion, MOTION_SPRING, REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { sharedDiary } from "../chat/ai-identity";
import { DiaryFrequency } from "./DiaryFrequency";
import { markDiaryRead } from "./diary-read";
import { mergeDiaryEntries, type DiaryClient } from "./client";
import { createStyles, SYSTEM_EDGE_WIDTH, staticStyles } from "./styles";
import { type PageSlot, type Curl, createPageMotion, otherPageSlot, type TurnDirection, uMaxForAngle, clamp, computeCurlAngleDeg, usePageClip } from "./page-curl";
import { diaryDate, WEB_VERTICAL_TOUCH, DiaryPaperFace } from "./DiaryPaper";

const PAGE_TURN_VELOCITY = 0.18;
const PAGE_TURN_MIN_PROGRESS = 0.14;
const GRAB_SLOP_PX = 8;
const BACK_GESTURE_EDGE = 112;
const WEB_BACK_TOUCH_WIDTH = 112;
const WEB_BACK_MOUSE_WIDTH = 144;
const BACK_GESTURE_DISTANCE = 56;
const CYLINDER_SHADE_WIDTH = 58;
const FOLD_SHADOW_WIDTH = 42;
const FLAP_SHADOW_NEAR_OFFSET = 5;
const FLAP_SHADOW_FAR_OFFSET = 12;
const INTERP_RANGE = 3000;
const READER_FADE_HALF = REDUCED_MOTION_FADE_MS / 2;
const PAGE_SETTLE_SPRING = { ...MOTION_SPRING.gentle, overshootClamping: true };
const USE_IOS_PAGE_SLIDE = Platform.OS === "ios";

export function DiaryScreen({
  client,
  companionId,
  companionName,
  companions = [],
  ownerId,
  onSelectCompanion,
  onBack,
  entryId,
  evenings,
  reducedMotion = false,
}: {
  client: DiaryClient;
  companionId: string;
  companionName: string;
  companions?: OwnerCompanionSummary[];
  /** Whose phone it is: what was read here is no news on the home page. */
  ownerId?: string;
  entryId?: string;
  /** As DiaryFrequency has it. */
  evenings: boolean;
  reducedMotion?: boolean;
  onSelectCompanion?: (companion: OwnerCompanionSummary) => void;
  onBack?: () => void;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { skin, ui, typography } = useSkin();
  const ds = useMemo(() => createStyles(ui, skin.isDark), [ui, skin.isDark]);
  const [bookOpen, setBookOpen] = useState(Boolean(entryId));
  const [{ selectedId, activeSlot, curl, resetSelectedPage }, setPage] = useState<{
    selectedId?: string;
    activeSlot: PageSlot;
    curl?: Curl;
    resetSelectedPage?: boolean;
  }>({ selectedId: entryId, activeSlot: 0 });
  const transition = useRef(new Animated.Value(1)).current;
  const readerOpacity = useRef(new Animated.Value(1)).current;

  const [pageMotion] = useState(() => [createPageMotion(), createPageMotion()] as const);
  const [slidePosition] = useState(() => new Animated.Value(0));
  const [slideOffsets] = useState(() => [new Animated.Value(0), new Animated.Value(1)] as const);
  const settledPosition = useRef(0);
  const rearSlot = otherPageSlot(activeSlot);
  const foldingSlot = curl?.direction === "prev" ? rearSlot : activeSlot;
  const { angle: curlAngle, fold: uFold } = pageMotion[foldingSlot];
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

  const [bodyCanScroll, setBodyCanScroll] = useState(false);
  const gestureAxisRef = useRef<"none" | "horizontal" | "vertical" | "back">("none");
  const isAnimatingTurnRef = useRef(false);
  const pendingTurn = useRef<string | undefined>(undefined);
  const lookupCursors = useRef(new Set<string>());
  const writeVersion = useRef(0);

  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [items, setItems] = useState<DiaryEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sharedNotice, setSharedNotice] = useState<{ id: string; message: string }>();
  const sharing = useRef(false);
  const [generating, setGenerating] = useState(true);
  const announceWrite = useRef(false);
  const [writingElsewhere, setWritingElsewhere] = useState(false);
  const [readError, setReadError] = useState<{ title: string; cursor?: string }>();
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [shelfRetry, setShelfRetry] = useState(0);
  const [shelfMetaMap, setShelfMetaMap] = useState<Record<string, ShelfMeta>>({});
  const session = useRef(0);
  const write = useRef<Promise<DiaryWriteResult> | undefined>(undefined);
  const removed = useRef(new Set<string>());
  const reading = useRef(false);
  const polling = useRef(false);
  const foregroundRead = useRef(0);
  const removing = useRef(false);
  const appActive = useAppIsActive();

  const handleBodyScrollStateChange = useCallback((canScroll: boolean) => {
    setBodyCanScroll(prev => (prev === canScroll ? prev : canScroll));
  }, []);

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

  const dropDeniedDiary = useCallback((error: unknown) => {
    if (!(error instanceof ApiProblemError) || ![401, 403, 404].includes(error.status)) return false;
    write.current = undefined;
    announceWrite.current = false;
    setGenerating(false);
    setWritingElsewhere(false);
    setItems([]);
    setCursor(null);
    setShelfMetaMap({});
    setMenuOpen(false);
    setConfirmId(undefined);
    setNotice("");
    return true;
  }, []);

  const merge = useCallback((incoming: DiaryEntry[], complete = false) => {
    setItems(previous => mergeDiaryEntries(companionId, complete ? [] : previous, incoming, removed.current));
  }, [companionId]);

  const read = useCallback(async (older?: string, mode: "load" | "background" | "refresh" = "load") => {
    const background = mode === "background";
    const pending = background ? polling : reading;
    if (pending.current || (background && reading.current)) return;
    const scope = session.current;
    const observedWrite = writeVersion.current;
    const readRevision = background ? foregroundRead.current : ++foregroundRead.current;
    pending.current = true;
    if (!background) {
      setReadError(undefined);
      if (older) setLoadingOlder(true);
      else if (mode === "refresh") setRefreshing(true);
      else setLoading(true);
    }
    try {
      const page = await client.list(companionId, older);
      if (scope !== session.current || readRevision !== foregroundRead.current) return;
      merge(page.items, !older && !page.nextCursor && observedWrite === writeVersion.current);
      if (!background || (!older && !page.nextCursor)) setCursor(advanceCursor(lookupCursors.current, older, page.nextCursor));
      if (!older && observedWrite === writeVersion.current) setWritingElsewhere(page.writing);
    } catch (error) {
      if (scope !== session.current || readRevision !== foregroundRead.current) return;
      const denied = dropDeniedDiary(error);
      if (denied || !background) setReadError({ title: safeClientMessage(error).title, cursor: denied ? undefined : older });
    } finally {
      if (scope === session.current) {
        pending.current = false;
        if (!background) {
          setLoading(false);
          setLoadingOlder(false);
          setRefreshing(false);
        }
      }
    }
  }, [client, companionId, merge, dropDeniedDiary]);

  // Read-only shelf metadata with per-companion cache so swiping between diaries never flashes loading text.
  useEffect(() => {
    if (bookOpen) return;
    let active = true;
    setShelfMetaMap(prev => (
      prev[companionId]
        ? prev
        : { ...prev, [companionId]: { count: 0, hasMore: false, loading: true } }
    ));
    void client.list(companionId).then(page => {
      if (!active) return;
      const own = page.items
        .filter(item => item.companionId === companionId && !removed.current.has(item.id))
        .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt) || b.id.localeCompare(a.id));
      const nextMeta: ShelfMeta = {
        count: own.length,
        hasMore: Boolean(page.nextCursor),
        latestAt: own[0]?.writtenAt,
        loading: false,
      };
      setShelfMetaMap(prev => ({ ...prev, [companionId]: nextMeta }));
    }).catch(error => {
      if (!active) return;
      dropDeniedDiary(error);
      setShelfMetaMap(prev => ({
        ...prev,
        [companionId]: { ...(prev[companionId] ?? { count: 0, hasMore: false }), loading: false, failed: true },
      }));
    });
    return () => { active = false; };
  }, [bookOpen, client, companionId, shelfRetry, dropDeniedDiary]);

  useEffect(() => {
    if (!bookOpen) return;
    session.current++;
    setLoadingOlder(false);
    setRefreshing(false);
    void read();
    return () => {
      session.current++;
      reading.current = false;
      polling.current = false;
      pendingTurn.current = undefined;
    };
  }, [bookOpen, read]);

  // A generation check must not restart a page read or reset the reader's position.
  useEffect(() => {
    if (!bookOpen || !generating) return;
    let current = true;
    const userRequested = announceWrite.current;
    const request = write.current ?? client.writeIfDue(companionId);
    write.current = request;
    void request.then(result => {
      if (!current || write.current !== request) return;
      writeVersion.current++;
      setWritingElsewhere(result.status === "WRITING");
      if (result.status === "WRITTEN" && result.entry) merge([result.entry]);
      if (userRequested && result.status === "NOT_DUE") setNotice("还没到写下一篇日记的时间。");
      if (userRequested && result.status === "NOTHING_NEW") setNotice("从上一篇到现在，还没有新内容可写。");
      if (result.status === "OFF") setNotice("日记已关闭，可以在家机设置里开启。");
      if (result.failure === "UNAVAILABLE") setNotice("当前没有可用模型，暂时无法写日记。已有日记仍可阅读。");
      if (result.failure === "DISABLED") setNotice("日记生成暂未开放。已有日记仍可阅读。");
      if (result.failure === "QUOTA") setNotice("今天的日记生成额度已用完。");
      if (result.failure === "BLOCKED") setNotice("本次日记未通过内容审核。");
      if (result.failure === "ERROR") setNotice("本次日记没能生成。已有日记仍可阅读。");
    }).catch(() => {
      if (current && write.current === request) setNotice("暂时无法确认日记是否写好，已有日记仍可阅读。");
    }).finally(() => {
      if (current && write.current === request) {
        write.current = undefined;
        announceWrite.current = false;
        setGenerating(false);
      }
    });
    return () => { current = false; };
  }, [bookOpen, client, companionId, merge, generating]);

  useEffect(() => {
    if (!bookOpen || !appActive || generating || !writingElsewhere) return;
    let active = true;
    let remaining = 60;
    const stop = poll(async () => {
      await read(undefined, "background");
      if (active && --remaining === 0) {
        stop();
        setWritingElsewhere(false);
        setNotice("日记暂时还未写完，稍后再打开看看。");
      }
    }, 3000, false);
    return () => { active = false; stop(); };
  }, [bookOpen, appActive, generating, read, writingElsewhere]);

  async function remove(id: string) {
    if (removing.current) return;
    const scope = session.current;
    removing.current = true;
    setDeleting(true);
    setNotice("");
    try {
      await client.remove(companionId, id);
      removed.current.add(id);
      setItems(previous => previous.filter(entry => entry.id !== id));
      if (scope !== session.current) return;
      setConfirmId(undefined);
      setMenuOpen(false);
    } catch (error) {
      if (scope === session.current) setNotice(safeClientMessage(error).title);
    } finally {
      removing.current = false;
      if (scope === session.current) setDeleting(false);
    }
  }

  const writing = generating || writingElsewhere;
  const canShare = Platform.OS !== "web" || (typeof navigator !== "undefined" && typeof navigator.share === "function");
  async function shareEntry(entry: DiaryEntry, copy: boolean) {
    if (sharing.current) return;
    sharing.current = true;
    const scope = session.current;
    setSharedNotice(undefined);
    const text = sharedDiary(companionName, diaryDate(entry), entry.body);
    try {
      if (copy) {
        if (!await setStringAsync(text)) throw new Error("Clipboard unavailable.");
        if (scope === session.current) setSharedNotice({ id: entry.id, message: "日记已复制。" });
      } else if (Platform.OS === "web") {
        await navigator.share({ title: `${companionName}的日记`, text });
      } else {
        await Share.share({ message: text });
      }
    } catch (error) {
      if (scope === session.current && !(error instanceof Error && error.name === "AbortError")) {
        setSharedNotice({ id: entry.id, message: copy ? "复制失败，请重试。" : "分享未完成，请重试。" });
      }
    } finally { sharing.current = false; }
  }

  const refreshDiary = () => void read(undefined, "refresh");
  const selectedIndex = items.findIndex(item => item.id === selectedId);
  const pageIndex = Math.max(0, selectedIndex);
  const seeking = Boolean(entryId && selectedId === entryId && selectedIndex < 0);
  const canSeek = Boolean(cursor && !lookupCursors.current.has(cursor) && lookupCursors.current.size < 10);
  const entry = items[pageIndex];
  const nextEntry = items[pageIndex + 1];
  const prevEntry = pageIndex > 0 ? items[pageIndex - 1] : undefined;
  useEffect(() => {
    if (bookOpen && !seeking && entry && ownerId) markDiaryRead({ ownerId, companionId }, entry);
  }, [bookOpen, companionId, entry, ownerId, seeking]);
  useEffect(() => {
    if (!pendingTurn.current || loadingOlder || curl) return;
    const from = items.findIndex(item => item.id === pendingTurn.current);
    pendingTurn.current = undefined;
    const target = from >= 0 ? items[from + 1] : undefined;
    if (target) resetCurlState(target.id);
  }, [curl, items, loadingOlder, resetCurlState]);
  useEffect(() => {
    if (!bookOpen || !seeking || loading || loadingOlder || readError || !cursor
      || lookupCursors.current.has(cursor) || lookupCursors.current.size >= 10) return;
    void read(cursor);
  }, [bookOpen, cursor, loading, loadingOlder, read, readError, seeking]);

  function openBook() {
    readerOpacity.stopAnimation();
    readerOpacity.setValue(1);
    transition.stopAnimation();
    if (reducedMotion) {
      transition.setValue(1);
      setBookOpen(true);
      return;
    }
    transition.setValue(0.97);
    setBookOpen(true);
    requestAnimationFrame(() => {
      animateWithMotion(transition, 1, "gentle", false).start();
    });
  }

  const closeBook = useCallback(() => {
    readerOpacity.stopAnimation();
    readerOpacity.setValue(1);
    transition.stopAnimation();
    transition.setValue(1);
    resetCurlState();
    setMenuOpen(false);
    setSettingsOpen(false);
    setConfirmId(undefined);
    setBookOpen(false);
    setDeleting(false);
  }, [readerOpacity, resetCurlState, transition]);

  // Back does what the arrow on the open book does: first the shelf, then out.
  useEffect(() => {
    if (!bookOpen) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeBook();
      return true;
    });
    return () => subscription.remove();
  }, [bookOpen, closeBook]);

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
    onSwipe: closeBook,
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
      if (dx >= BACK_GESTURE_DISTANCE && dx >= Math.abs(dy) * 1.5) closeBook();
    },
    onPanResponderTerminate: () => { nativeBackStart.current = undefined; },
  }), [closeBook, menuOpen]);

  const claimHorizontalGesture = useCallback((dx: number, dy: number, startX: number, touches: number): boolean => {
    if (!entry || menuOpen || isAnimatingTurnRef.current || touches !== 1
      || startX < SYSTEM_EDGE_WIDTH || startX > windowWidth - SYSTEM_EDGE_WIDTH) return false;
    if (gestureAxisRef.current === "vertical") return false;
    if (gestureAxisRef.current !== "none") return true;
    const horizontal = Math.abs(dx);
    const vertical = Math.abs(dy);
    if (vertical >= GRAB_SLOP_PX && vertical > horizontal) {
      gestureAxisRef.current = "vertical";
      return false;
    }
    if (horizontal < GRAB_SLOP_PX || horizontal < vertical * 1.35) return false;
    if (Platform.OS === "web" && dx > 0 && webBackCandidate.current) return false;
    gestureAxisRef.current = Platform.OS !== "web" && dx > 0 && startX <= BACK_GESTURE_EDGE
      ? "back" : "horizontal";
    return true;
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
        touchStartX.current = touch?.pageX ?? pageX;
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
        if (dx >= BACK_GESTURE_DISTANCE && dx >= Math.abs(end.pageY - start.y) * 1.5) closeBook();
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
        const p = liveProgressRef.current;
        const shouldComplete =
          (p >= 0.46)
          || (p >= PAGE_TURN_MIN_PROGRESS && gesture.vx <= 0.28)
          || (gesture.vx <= -PAGE_TURN_VELOCITY);
        if (shouldComplete && (nextEntry || cursor)) {
          completePageCurl("next", gesture.vx);
        } else {
          settleCurl("next");
        }
      } else if (mode === "prev") {
        const progressed = 1 - liveProgressRef.current;
        const shouldComplete =
          (progressed >= 0.46)
          || (progressed >= PAGE_TURN_MIN_PROGRESS && gesture.vx >= -0.28)
          || (gesture.vx >= PAGE_TURN_VELOCITY);
        if (shouldComplete && prevEntry) {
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
    closeBook,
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

  const halfClip = clipSize / 2;
  // One position keeps the two native pages adjacent. The incoming page
  // reaches zero before selection changes, with the same transform attached.
  const slideStyles = useMemo(() => slideOffsets.map(offset => ({
    transform: [{ translateX: Animated.multiply(Animated.add(slidePosition, offset), stageWidth) }],
  })), [slideOffsets, slidePosition, stageWidth]);
  const firstClip = usePageClip(pageMotion[0], halfClip);
  const secondClip = usePageClip(pageMotion[1], halfClip);
  const foldingClip = foldingSlot === 0 ? firstClip : secondClip;
  const { outer: outerClipTransformStyle, inverseRotation: rotNeg } = foldingClip;
  const rotPos = useMemo(() => curlAngle.interpolate({
    inputRange: [-45, 45],
    outputRange: ["-45deg", "45deg"],
  }), [curlAngle]);

  const backShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + halfClip, INTERP_RANGE + halfClip],
  }), [halfClip, uFold]);

  const flapShadowNearShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [
      -INTERP_RANGE + halfClip - FLAP_SHADOW_NEAR_OFFSET,
      INTERP_RANGE + halfClip - FLAP_SHADOW_NEAR_OFFSET,
    ],
  }), [halfClip, uFold]);

  const flapShadowFarShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [
      -INTERP_RANGE + halfClip - FLAP_SHADOW_FAR_OFFSET,
      INTERP_RANGE + halfClip - FLAP_SHADOW_FAR_OFFSET,
    ],
  }), [halfClip, uFold]);

  const cylinderBandShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + CYLINDER_SHADE_WIDTH / 2, INTERP_RANGE + CYLINDER_SHADE_WIDTH / 2],
  }), [uFold]);

  const rightShadowShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE + FOLD_SHADOW_WIDTH / 2, INTERP_RANGE + FOLD_SHADOW_WIDTH / 2],
  }), [uFold]);

  const backSheetTransformStyle = useMemo(() => ({
    transform: [{ translateX: backShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [backShift, rotNeg]);

  const flapShadowNearStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.04, 0.9, 1],
      outputRange: [0, skin.isDark ? 0.24 : 0.11, skin.isDark ? 0.18 : 0.085, 0],
      extrapolate: "clamp",
    }),
    transform: [{ translateX: flapShadowNearShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [curlProgress, flapShadowNearShift, rotNeg, skin.isDark]);

  const flapShadowFarStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.05, 0.9, 1],
      outputRange: [0, skin.isDark ? 0.12 : 0.05, skin.isDark ? 0.08 : 0.04, 0],
      extrapolate: "clamp",
    }),
    transform: [{ translateX: flapShadowFarShift }, { scaleX: -1 }, { rotate: rotNeg }],
  }), [curlProgress, flapShadowFarShift, rotNeg, skin.isDark]);

  const cylinderBandTransformStyle = useMemo(() => ({
    transform: [{ rotate: rotPos }, { translateX: cylinderBandShift }],
  }), [cylinderBandShift, rotPos]);

  const rightFoldShadowStyle = useMemo(() => ({
    opacity: curlProgress.interpolate({
      inputRange: [0, 0.03, 0.92, 1],
      outputRange: [0, 1, 0.85, 0],
      extrapolate: "clamp",
    }),
    transform: [{ rotate: rotPos }, { translateX: rightShadowShift }],
  }), [curlProgress, rightShadowShift, rotPos]);

  const glassTint = skin.isDark ? "dark" : "light";
  const headerInk = skin.isDark ? ui.ink : "#343230";
  const currentCachedMeta = shelfMetaMap[companionId];
  const shelfMeta = currentCachedMeta && (!currentCachedMeta.loading || items.length === 0)
    ? currentCachedMeta
    : items.length > 0
      ? { count: items.length, hasMore: Boolean(cursor), latestAt: items[0]?.writtenAt, loading: false }
      : undefined;

  const isCurling = Boolean(curl);
  const rearPageIndex = curl?.targetId
    ? items.findIndex(item => item.id === curl.targetId)
    : pageIndex + 1;
  const rearEntry = items[rearPageIndex];
  const topEntry = curl?.direction === "prev" ? rearEntry ?? entry : entry;
  const topPageNumber = (curl?.direction === "prev" && rearEntry ? rearPageIndex : pageIndex) + 1;

  const clipBoxGeometry = useMemo(() => ({
    left: (stageWidth - clipSize) / 2,
    top: (stageHeight - clipSize) / 2,
    width: clipSize,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  const centeredPageInClipGeometry = useMemo(() => ({
    left: (clipSize - stageWidth) / 2,
    top: (clipSize - stageHeight) / 2,
    width: stageWidth,
    height: stageHeight,
  }), [clipSize, stageHeight, stageWidth]);

  const cylinderBandGeometry = useMemo(() => ({
    left: (stageWidth - CYLINDER_SHADE_WIDTH) / 2,
    top: (stageHeight - clipSize) / 2,
    width: CYLINDER_SHADE_WIDTH,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  const rightShadowGeometry = useMemo(() => ({
    left: (stageWidth - FOLD_SHADOW_WIDTH) / 2,
    top: (stageHeight - clipSize) / 2,
    width: FOLD_SHADOW_WIDTH,
    height: clipSize,
  }), [clipSize, stageHeight, stageWidth]);

  if (!bookOpen) {
    return (
      <View style={ds.screen}>
        <SubPageHeader title="日记" onBack={onBack} serifTitle />
        {currentCachedMeta?.failed && <CommunityButton label="重新读取书架" onPress={() => {
          setShelfMetaMap(prev => ({ ...prev, [companionId]: { ...prev[companionId], loading: true, failed: false } }));
          setShelfRetry(attempt => attempt + 1);
        }} />}
        <View style={ds.shelfBody}>
          <Animated.View style={{ width: "100%", alignItems: "center", transform: [{ scale: transition }] }}>
            <DiaryShelf
              id={companionId}
              name={companionName}
              companions={companions}
              meta={shelfMeta}
              metaById={shelfMetaMap}
              reducedMotion={reducedMotion}
              onSelect={onSelectCompanion}
              onOpen={openBook}
            />
          </Animated.View>
        </View>
      </View>
    );
  }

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
          onPress={() => { setConfirmId(undefined); setMenuOpen(true); }}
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
          {...pageGesture.panHandlers}
          ref={webBackSwipeRef}
        >
          {(writing || notice !== "" || (sharedNotice && entry && sharedNotice.id === entry.id)) && (
            <View style={[ds.statusStack, writing && !items.length && ds.centerState]}>
              {writing && <View style={ds.writingStatus}>
                <DewdropLoader size="sm" accessibilityLabel="正在写日记" />
                <Text accessibilityLiveRegion="polite" style={ds.statusText}>TA 正在写日记…</Text>
              </View>}
              {notice !== "" && <Text accessibilityLiveRegion="polite" style={ds.statusText}>{notice}</Text>}
              {sharedNotice && entry && sharedNotice.id === entry.id && (
                <Text accessibilityLiveRegion="polite" style={ds.statusText}>{sharedNotice.message}</Text>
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

          {entry && topEntry && (
            <Animated.View style={[ds.bookStage, { opacity: readerOpacity, transform: [{ scale: transition }] }]}>
              <View pointerEvents="none" style={ds.stackedEdgeBack} />
              <View pointerEvents="none" style={ds.stackedEdgeMid} />

              <View style={ds.paperShadowWrap}>
                {/* paperViewport has borderWidth: 0 so layout width === exact inner content width (zero text reflow!) */}
                <View
                  ref={viewportRef}
                  onLayout={onViewportLayout}
                  style={ds.paperViewport}
                >
                  {/* Shadow cast across the diagonal fold crease onto the stationary underlying page */}
                  {!USE_IOS_PAGE_SLIDE && <Animated.View
                    pointerEvents="none"
                    style={[ds.rightFoldShadow, rightShadowGeometry,
                      isCurling && hasMeasuredStage ? rightFoldShadowStyle : staticStyles.hiddenLayer]}
                  >
                    <LinearGradient
                      colors={ds.rightFoldShadowColors}
                      locations={[0, 0.32, 1]}
                      start={{ x: 0, y: 0.5 }}
                      end={{ x: 1, y: 0.5 }}
                      style={staticStyles.fillLayer}
                    />
                  </Animated.View>}

                  {([0, 1] as const).map(slot => {
                    const isSelected = slot === activeSlot;
                    const isTop = slot === foldingSlot;
                    const isReadable = isSelected && !isCurling;
                    const slotEntry = isSelected ? entry : rearEntry ?? entry;
                    const clip = slot === 0 ? firstClip : secondClip;
                    return (
                      <Animated.View
                        key={slot}
                        pointerEvents={isSelected ? "auto" : "none"}
                        accessibilityElementsHidden={!isReadable}
                        importantForAccessibility={isReadable ? "auto" : "no-hide-descendants"}
                        style={USE_IOS_PAGE_SLIDE ? [staticStyles.fillLayer, slideStyles[slot]] : [
                          ds.rotatedClipOuter,
                          hasMeasuredStage ? clipBoxGeometry : staticStyles.fillLayer,
                          isTop ? ds.frontClipLayer : ds.rearClipLayer,
                          hasMeasuredStage ? clip.outer : null,
                        ]}
                      >
                        <Animated.View style={[staticStyles.fillLayer,
                          !USE_IOS_PAGE_SLIDE && hasMeasuredStage ? clip.inner : null,
                        ]}>
                          <View style={[
                            ds.centeredPageBox,
                            !USE_IOS_PAGE_SLIDE && hasMeasuredStage
                              ? centeredPageInClipGeometry
                              : staticStyles.fillLayer,
                          ]}>
                            <DiaryPaperFace
                              key={slotEntry.id}
                              entry={slotEntry}
                              pageNumber={isSelected || !rearEntry ? pageIndex + 1 : rearPageIndex + 1}
                              totalPages={items.length}
                              loadingOlder={isReadable && loadingOlder}
                              bodyScrollEnabled={isReadable && bodyCanScroll}
                              onBodyScrollStateChange={isReadable ? handleBodyScrollStateChange : undefined}
                              ds={ds}
                            />
                          </View>
                        </Animated.View>
                      </Animated.View>
                    );
                  })}

                  {/* Reverse side of the cylindrical curl. */}
                  {!USE_IOS_PAGE_SLIDE && <Animated.View
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[ds.rotatedClipOuter, clipBoxGeometry, ds.curlBackLayer, outerClipTransformStyle,
                      (!isCurling || !hasMeasuredStage) && staticStyles.hiddenLayer]}
                  >
                    <Animated.View
                      style={[ds.flapDropShadow, centeredPageInClipGeometry, flapShadowFarStyle]}
                    />
                    <Animated.View
                      style={[ds.flapDropShadow, centeredPageInClipGeometry, flapShadowNearStyle]}
                    />

                    <Animated.View
                      style={[ds.curlBackSheet, centeredPageInClipGeometry, backSheetTransformStyle]}
                    >
                      <View style={ds.mirroredBleedWrap}>
                        <DiaryPaperFace
                          entry={topEntry}
                          pageNumber={topPageNumber}
                          totalPages={items.length}
                          selectable={false}
                          ds={ds}
                        />
                      </View>

                      <Animated.View
                        style={[ds.cylinderShadeBand, cylinderBandGeometry, cylinderBandTransformStyle]}
                      >
                        <LinearGradient
                          colors={ds.cylinderShadeColors}
                          locations={[0, 0.24, 0.56, 0.82, 1]}
                          start={{ x: 0, y: 0.5 }}
                          end={{ x: 1, y: 0.5 }}
                          style={staticStyles.fillLayer}
                        />
                      </Animated.View>
                    </Animated.View>
                  </Animated.View>}

                  {/* Unobtrusive tap hot-zones on bottom-right & top-right corners for angled one-tap curls */}
                  {!isCurling && nextEntry && (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="翻到下一页"
                        onPress={() => completePageCurl("next", 0, 22)}
                        style={ds.cornerBottomNextTapZone}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="从右上角翻到下一页"
                        onPress={() => completePageCurl("next", 0, -20)}
                        style={ds.cornerTopNextTapZone}
                      />
                    </>
                  )}
                </View>
              </View>
            </Animated.View>
          )}
        </View>
        {Platform.OS !== "web" && <View
          style={ds.nativeBackGutter}
          collapsable={false}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          {...nativeBackGesture.panHandlers}
        />}
      </View>

      <BottomSheet
        visible={menuOpen}
        title="日记操作"
        onClose={() => { setMenuOpen(false); setConfirmId(undefined); }}
      >
        <View style={ds.sheetSection}>
          <GlassActionGroups main={[
            ...(entry ? [{ key: "copy", label: "复制日记", icon: "copy-outline" as const,
              onPress: () => { void shareEntry(entry, true); setMenuOpen(false); } }] : []),
            ...(entry && canShare ? [{ key: "share", label: "分享日记", icon: "share-outline" as const,
              onPress: () => { void shareEntry(entry, false); setMenuOpen(false); } }] : []),
            { key: "refresh", label: refreshing ? "正在刷新…" : "刷新日记", icon: "refresh-outline",
              disabled: loading || loadingOlder || refreshing, onPress: () => { refreshDiary(); setMenuOpen(false); } },
            { key: "write", label: "检查能否写日记", icon: "create-outline", disabled: writing, onPress: () => {
              if (writing || announceWrite.current) return;
              announceWrite.current = true;
              hapticImpactLight();
              setGenerating(true);
              setNotice("");
              setMenuOpen(false);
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
