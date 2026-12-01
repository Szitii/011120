import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setStringAsync } from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import type { DiaryEntry, DiaryWriteResult } from "../../../contracts/chat.ts";
import { safeClientMessage } from "../adapters/real-api";
import { useWebHorizontalSwipe } from "../components/useWebHorizontalSwipe";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { DiaryShelf, type ShelfMeta } from "./DiaryShelf";
import type { OwnerCompanionSummary } from "../contracts";
import { useAppIsActive } from "../state/useAppIsActive";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { DiaryFrequency } from "./DiaryFrequency";
import type { DiaryClient } from "./client";

const PAGE_TURN_VELOCITY = 0.18;
const PAGE_TURN_MIN_PROGRESS = 0.14;
const GRAB_SLOP_PX = 8;
const SYSTEM_EDGE_WIDTH = 24;
const NATIVE_BACK_GUTTER_WIDTH = 48;
const BACK_GESTURE_EDGE = 112;
const WEB_BACK_TOUCH_WIDTH = 112;
const WEB_BACK_MOUSE_WIDTH = 144;
const BACK_GESTURE_DISTANCE = 56;
const WEB_VERTICAL_TOUCH = Platform.OS === "web" ? ({ touchAction: "pan-y" } as object) : undefined;
const MAX_CURL_ANGLE_DEG = 28;
const CYLINDER_SHADE_WIDTH = 58;
const FOLD_SHADOW_WIDTH = 42;
const FLAP_SHADOW_NEAR_OFFSET = 5;
const FLAP_SHADOW_FAR_OFFSET = 12;
const INTERP_RANGE = 3000;
const PAPER_EASING = Easing.bezier(0.22, 1, 0.36, 1);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function uMaxForAngle(width: number, height: number, angleDeg: number): number {
  const rad = (angleDeg * Math.PI) / 180;
  return (width / 2) * Math.abs(Math.cos(rad)) + (height / 2) * Math.abs(Math.sin(rad));
}

function computeCurlAngleDeg(
  mode: "next" | "prev",
  relY: number,
  height: number,
  dy: number,
): number {
  const halfH = Math.max(1, height / 2);
  const yNorm = clamp((relY - halfH) / halfH, -1, 1);
  // Small center deadzone so horizontal mid-page swipes stay crisply upright
  let shapedY = 0;
  if (Math.abs(yNorm) >= 0.14) {
    const sign = yNorm > 0 ? 1 : -1;
    shapedY = sign * ((Math.abs(yNorm) - 0.14) / 0.86);
  }
  const baseDeg = shapedY * 21;
  const dyDeg = clamp((-dy / Math.max(110, height * 0.36)) * 18, -18, 18);
  if (mode === "next") {
    return clamp(baseDeg + dyDeg, -MAX_CURL_ANGLE_DEG, MAX_CURL_ANGLE_DEG);
  }
  return clamp(-baseDeg - dyDeg, -MAX_CURL_ANGLE_DEG, MAX_CURL_ANGLE_DEG);
}

function diaryDate(entry: DiaryEntry) {
  return new Date(entry.writtenAt).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
}

function readerDateLabel(entry: DiaryEntry) {
  const date = new Date(entry.writtenAt);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const base = `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  return date.getFullYear() === now.getFullYear() ? base : `${date.getFullYear()} 年 ${base}`;
}

function DiaryAtmosphere({ mode }: { mode: "shelf" | "reader" }) {
  const { skin } = useSkin();
  const baseColor = skin.isDark ? skin.colors.canvas : mode === "shelf" ? "#F5F4F2" : "#F1EEE9";
  const iceTop = skin.isDark
    ? (["rgba(125, 165, 200, 0.12)", "rgba(125, 165, 200, 0.02)", "transparent"] as const)
    : (["rgba(220, 228, 238, 0.65)", "rgba(220, 228, 238, 0.18)", "transparent"] as const);
  const lilacTop = skin.isDark
    ? (["rgba(167, 139, 178, 0.1)", "rgba(167, 139, 178, 0.02)", "transparent"] as const)
    : (["rgba(234, 227, 236, 0.62)", "rgba(234, 227, 236, 0.16)", "transparent"] as const);
  const warmBottom = skin.isDark
    ? (["rgba(125, 165, 200, 0.09)", "transparent"] as const)
    : (["rgba(232, 226, 217, 0.55)", "transparent"] as const);

  return (
    <View pointerEvents="none" style={[staticStyles.fillLayer, { backgroundColor: baseColor, overflow: "hidden" }]}>
      <LinearGradient
        colors={iceTop}
        locations={[0, 0.42, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.78, y: 0.52 }}
        style={staticStyles.fillLayer}
      />
      <LinearGradient
        colors={lilacTop}
        locations={[0, 0.4, 1]}
        start={{ x: 1, y: 0 }}
        end={{ x: 0.3, y: 0.48 }}
        style={staticStyles.fillLayer}
      />
      <LinearGradient
        colors={warmBottom}
        start={{ x: 0.5, y: 1 }}
        end={{ x: 0.5, y: 0.55 }}
        style={staticStyles.fillLayer}
      />
    </View>
  );
}

type ReaderStyles = ReturnType<typeof createStyles>;

/**
 * Pure matte book paper face — NO LiquidGlassSurface / backdrop-filter inside the book.
 * Keeps editorial stationery aesthetics and eliminates GPU blur stalls during 60fps page curl.
 */
function DiaryPaperFace({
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
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);

  const reportOverflow = useCallback(() => {
    if (!onBodyScrollStateChange) return;
    const overflows = contentHeightRef.current > viewportHeightRef.current + 4 && viewportHeightRef.current > 0;
    onBodyScrollStateChange(overflows);
  }, [onBodyScrollStateChange]);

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
          <Text style={ds.dateLabel}>{readerDateLabel(entry)}</Text>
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
          onLayout={onBodyScrollStateChange ? (event => {
            viewportHeightRef.current = event.nativeEvent.layout.height;
            reportOverflow();
          }) : undefined}
          onContentSizeChange={onBodyScrollStateChange ? ((_w, h) => {
            contentHeightRef.current = h;
            reportOverflow();
          }) : undefined}
        >
          <Text selectable={Boolean(onBodyScrollStateChange && selectable)} style={ds.paperBody}>{entry.body}</Text>
        </ScrollView>

        <View style={ds.pageFooter}>
          <Text style={ds.pageNumber}>{pageNumber} / {totalPages}</Text>
          {loadingOlder && <Text style={ds.loadingMoreText}>正在加载更早一篇…</Text>}
        </View>
      </View>
    </View>
  );
}

export function DiaryScreen({
  client,
  companionId,
  companionName,
  companions = [],
  onSelectCompanion,
  onBack,
  entryId,
  reducedMotion = false,
}: {
  client: DiaryClient;
  companionId: string;
  companionName: string;
  companions?: OwnerCompanionSummary[];
  entryId?: string;
  reducedMotion?: boolean;
  onSelectCompanion?: (companion: OwnerCompanionSummary) => void;
  onBack?: () => void;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const s = useCommunityStyles();
  const { skin, ui } = useSkin();
  const ds = useMemo(() => createStyles(ui, skin.isDark), [ui, skin.isDark]);
  const [bookOpen, setBookOpen] = useState(Boolean(entryId));
  const [{ selectedId, curl }, setPage] = useState<{
    selectedId?: string;
    curl?: { fromId: string; direction: "next" | "prev" };
  }>({ selectedId: entryId });
  const transition = useRef(new Animated.Value(1)).current;

  // Multi-angle GPU cylindrical page curl:
  // Layer 2 (active page) stays PERMANENTLY mounted so iOS Safari never drops touch.target
  // and text layout dimensions NEVER change by even 1px between idle and curling.
  const curlAngle = useRef(new Animated.Value(0)).current;
  const uFold = useRef(new Animated.Value(200)).current;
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
  const lookupCursors = useRef(new Set<string>());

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
  const [writingElsewhere, setWritingElsewhere] = useState(false);
  const [readError, setReadError] = useState<{ title: string; cursor?: string }>();
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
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

  const resetCurlState = useCallback((nextId?: string) => {
    curlAngle.stopAnimation();
    uFold.stopAnimation();
    curlProgress.stopAnimation();
    curlAngle.setValue(0);
    uFold.setValue(restFoldX);
    curlProgress.setValue(0);
    liveAngleRef.current = 0;
    liveProgressRef.current = 0;
    touchRelYRef.current = null;
    gestureAxisRef.current = "none";
    turnModeRef.current = "idle";
    isAnimatingTurnRef.current = false;
    setPage(previous => ({ selectedId: nextId ?? previous.selectedId }));
  }, [curlAngle, curlProgress, restFoldX, uFold]);

  // Keep rest fold aligned whenever viewport width is measured while idle
  useLayoutEffect(() => {
    if (turnModeRef.current === "idle" && !isAnimatingTurnRef.current && stageSize.width > 0) {
      uFold.setValue(stageSize.width / 2 + 2);
      curlAngle.setValue(0);
      curlProgress.setValue(0);
    }
  }, [curlAngle, curlProgress, stageSize.width, uFold]);

  const measureViewportTop = useCallback(() => {
    viewportRef.current?.measureInWindow?.((_x, y) => {
      if (Number.isFinite(y)) viewportTopYRef.current = y;
    });
  }, []);

  const merge = useCallback((incoming: DiaryEntry[]) => {
    const entries = incoming.filter(entry => entry.companionId === companionId);
    setItems(previous => {
      const byId = new Map([...previous, ...entries].map(entry => [entry.id, entry]));
      return [...byId.values()].filter(entry => !removed.current.has(entry.id))
        .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt) || b.id.localeCompare(a.id));
    });
  }, [companionId]);

  const read = useCallback(async (older?: string, mode: "load" | "background" | "refresh" = "load") => {
    const background = mode === "background";
    const pending = background ? polling : reading;
    if (pending.current || (background && reading.current)) return;
    const scope = session.current;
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
      merge(page.items);
      if (!background) setCursor(page.nextCursor);
      if (!older) setWritingElsewhere(page.writing);
    } catch (error) {
      if (scope === session.current && !background) setReadError({ title: safeClientMessage(error).title, cursor: older });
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
  }, [client, companionId, merge]);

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
    }).catch(() => {
      if (!active) return;
      setShelfMetaMap(prev => (
        prev[companionId] && !prev[companionId].loading
          ? prev
          : { ...prev, [companionId]: { count: 0, hasMore: false, loading: false } }
      ));
    });
    return () => { active = false; };
  }, [bookOpen, client, companionId]);

  useEffect(() => {
    if (!bookOpen) return;
    const scope = ++session.current;
    void read();
    write.current ??= client.writeIfDue(companionId);
    void write.current.then(result => {
      if (scope !== session.current) return;
      if (result.status === "WRITTEN" && result.entry) merge([result.entry]);
      if (result.status === "WRITING") setWritingElsewhere(true);
      if (result.status === "OFF") setNotice("日记已关闭，可以在家机设置里开启。");
      if (result.failure === "UNAVAILABLE") setNotice("当前没有可用模型，暂时无法写日记。已有日记仍可阅读。");
      if (result.failure === "DISABLED") setNotice("日记生成暂未开放。已有日记仍可阅读。");
      if (result.failure === "QUOTA") setNotice("今天的日记生成额度已用完。");
      if (result.failure === "BLOCKED") setNotice("本次日记未通过内容审核。");
      if (result.failure === "ERROR") setNotice("本次日记没能生成。已有日记仍可阅读。");
    }).catch(() => {
      if (scope === session.current) setNotice("暂时无法确认日记是否写好，已有日记仍可阅读。");
    }).finally(() => {
      if (scope === session.current) setGenerating(false);
    });
    return () => {
      session.current++;
      reading.current = false;
      polling.current = false;
    };
  }, [bookOpen, client, companionId, merge, read]);

  useEffect(() => {
    if (!appActive || generating || !writingElsewhere) return;
    let active = true;
    let remaining = 60;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await read(undefined, "background");
      if (active && --remaining > 0) timer = setTimeout(() => void tick(), 3000);
      else if (active) {
        setWritingElsewhere(false);
        setNotice("日记暂时还未写完，稍后再打开看看。");
      }
    };
    timer = setTimeout(() => void tick(), 3000);
    return () => { active = false; clearTimeout(timer); };
  }, [appActive, generating, read, writingElsewhere]);

  async function remove(id: string) {
    if (removing.current) return;
    const scope = session.current;
    removing.current = true;
    setDeleting(true);
    setNotice("");
    try {
      await client.remove(companionId, id);
      if (scope !== session.current) return;
      removed.current.add(id);
      setItems(previous => previous.filter(entry => entry.id !== id));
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
    const text = `${companionName}的日记 · ${diaryDate(entry)}

${entry.body}`;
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
  const pendingTurn = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!pendingTurn.current || loadingOlder) return;
    const from = items.findIndex(item => item.id === pendingTurn.current);
    pendingTurn.current = undefined;
    const target = from >= 0 ? items[from + 1] : undefined;
    if (target) setPage({ selectedId: target.id });
  }, [items, loadingOlder]);
  useEffect(() => {
    if (!bookOpen || !seeking || loading || loadingOlder || readError || !cursor
      || lookupCursors.current.has(cursor) || lookupCursors.current.size >= 10) return;
    lookupCursors.current.add(cursor);
    void read(cursor);
  }, [bookOpen, cursor, loading, loadingOlder, read, readError, seeking]);

  function openBook() {
    if (reducedMotion) { setBookOpen(true); return; }
    transition.stopAnimation();
    transition.setValue(1);
    Animated.timing(transition, { toValue: 1.05, duration: 130, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      transition.setValue(0.95);
      setBookOpen(true);
      Animated.timing(transition, { toValue: 1, duration: 190, useNativeDriver: true }).start();
    });
  }

  const closeBook = useCallback(() => {
    transition.stopAnimation();
    transition.setValue(1);
    resetCurlState();
    setMenuOpen(false);
    setSettingsOpen(false);
    setConfirmId(undefined);
    setBookOpen(false);
  }, [resetCurlState, transition]);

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

  const cancelCurlToRest = useCallback((mode: "next" | "prev") => {
    if (reducedMotion) {
      resetCurlState();
      return;
    }
    isAnimatingTurnRef.current = true;
    const angle = liveAngleRef.current;
    const uMax = uMaxForAngle(stageWidth, stageHeight, angle);
    const restP = mode === "next" ? 0 : 1;
    const restU = mode === "next" ? uMax + 4 : -uMax - 4;
    const dist = Math.abs(restP - liveProgressRef.current);
    const duration = Math.round(Math.max(130, Math.min(240, dist * 290)));

    Animated.parallel([
      Animated.timing(uFold, {
        toValue: restU,
        duration,
        easing: PAPER_EASING,
        useNativeDriver: true,
      }),
      Animated.timing(curlProgress, {
        toValue: restP,
        duration,
        easing: PAPER_EASING,
        useNativeDriver: true,
      }),
    ]).start(() => {
      resetCurlState();
    });
  }, [curlProgress, reducedMotion, resetCurlState, stageHeight, stageWidth, uFold]);

  const completePageCurl = useCallback((
    direction: "next" | "prev",
    releaseVx = 0,
    presetAngleDeg?: number,
  ) => {
    const target = direction === "next" ? nextEntry : prevEntry;
    if (!entry || !target) {
      if (direction === "next") requestOlderPage();
      cancelCurlToRest(direction);
      return;
    }
    if (reducedMotion) {
      resetCurlState(target.id);
      return;
    }
    isAnimatingTurnRef.current = true;
    const startAngle = presetAngleDeg !== undefined ? presetAngleDeg : liveAngleRef.current;
    if (turnModeRef.current !== direction) {
      turnModeRef.current = direction;
      const startP = direction === "next" ? 0 : 1;
      const startUMax = uMaxForAngle(stageWidth, stageHeight, startAngle);
      const startU = direction === "next" ? startUMax : -startUMax;
      liveAngleRef.current = startAngle;
      liveProgressRef.current = startP;
      curlAngle.setValue(startAngle);
      uFold.setValue(startU);
      curlProgress.setValue(startP);
      setPage(previous => ({ ...previous, curl: { fromId: entry.id, direction } }));
    }

    // Gently straighten as the page sweeps past the bound spine
    const endAngle = direction === "next" ? startAngle * 0.42 : startAngle * 0.35;
    const safeUMax = Math.max(
      uMaxForAngle(stageWidth, stageHeight, startAngle),
      uMaxForAngle(stageWidth, stageHeight, endAngle),
    );
    const destP = direction === "next" ? 1 : 0;
    const destU = direction === "next" ? -safeUMax - 12 : safeUMax + 12;
    const remaining = Math.max(0.14, Math.abs(destP - liveProgressRef.current));
    const speedFactor = Math.max(1, Math.min(2.2, Math.abs(releaseVx) * 1.35));
    const duration = Math.round(Math.max(160, Math.min(310, (remaining * 320) / speedFactor)));

    Animated.parallel([
      Animated.timing(uFold, {
        toValue: destU,
        duration,
        easing: PAPER_EASING,
        useNativeDriver: true,
      }),
      Animated.timing(curlAngle, {
        toValue: endAngle,
        duration,
        easing: PAPER_EASING,
        useNativeDriver: true,
      }),
      Animated.timing(curlProgress, {
        toValue: destP,
        duration,
        easing: PAPER_EASING,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      resetCurlState(finished ? target.id : undefined);
    });
  }, [
    cancelCurlToRest,
    curlAngle,
    curlProgress,
    entry,
    nextEntry,
    prevEntry,
    reducedMotion,
    requestOlderPage,
    resetCurlState,
    stageHeight,
    stageWidth,
    uFold,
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

        liveAngleRef.current = angle;
        liveProgressRef.current = p;
        curlAngle.setValue(angle);
        uFold.setValue(nextU);
        curlProgress.setValue(p);
        if (entering) {
          turnModeRef.current = "next";
          setPage(previous => ({ ...previous, curl: { fromId: entry.id, direction: "next" } }));
        }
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

        liveAngleRef.current = angle;
        liveProgressRef.current = p;
        curlAngle.setValue(angle);
        uFold.setValue(nextU);
        curlProgress.setValue(p);
        if (entering) {
          turnModeRef.current = "prev";
          setPage(previous => ({ ...previous, curl: { fromId: entry.id, direction: "prev" } }));
        }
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
        if (mode !== "idle") cancelCurlToRest(mode);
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
          cancelCurlToRest("next");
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
          cancelCurlToRest("prev");
        }
      }
    },
    onPanResponderTerminate: () => {
      nativeTouchStart.current = undefined;
      gestureAxisRef.current = "none";
      const mode = turnModeRef.current;
      if (mode !== "idle" && !isAnimatingTurnRef.current) cancelCurlToRest(mode);
    },
  }), [
    cancelCurlToRest,
    claimHorizontalGesture,
    closeBook,
    completePageCurl,
    curlAngle,
    curlProgress,
    cursor,
    entry,
    nextEntry,
    prevEntry,
    reducedMotion,
    stageHeight,
    stageWidth,
    uFold,
  ]);

  useEffect(() => () => {
    transition.stopAnimation();
    curlAngle.stopAnimation();
    uFold.stopAnimation();
    curlProgress.stopAnimation();
  }, [curlAngle, curlProgress, transition, uFold]);

  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    if (width > 120 && height > 200) {
      setStageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
    measureViewportTop();
  }, [measureViewportTop]);

  // Pure GPU linear interpolations (100% useNativeDriver: true, 0px error across any angle)
  const rotPos = useMemo(() => curlAngle.interpolate({
    inputRange: [-45, 45],
    outputRange: ["-45deg", "45deg"],
  }), [curlAngle]);

  const rotNeg = useMemo(() => curlAngle.interpolate({
    inputRange: [-45, 45],
    outputRange: ["45deg", "-45deg"],
  }), [curlAngle]);

  const halfClip = clipSize / 2;

  const clipShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [-INTERP_RANGE - halfClip, INTERP_RANGE - halfClip],
  }), [halfClip, uFold]);

  const negClipShift = useMemo(() => uFold.interpolate({
    inputRange: [-INTERP_RANGE, INTERP_RANGE],
    outputRange: [INTERP_RANGE + halfClip, -INTERP_RANGE + halfClip],
  }), [halfClip, uFold]);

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

  const outerClipTransformStyle = useMemo(() => ({
    transform: [{ rotate: rotPos }, { translateX: clipShift }],
  }), [clipShift, rotPos]);

  const frontInnerTransformStyle = useMemo(() => ({
    transform: [{ translateX: negClipShift }, { rotate: rotNeg }],
  }), [negClipShift, rotNeg]);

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

  // Commit the new paper and hide the old fold layers in the same render.
  const turnMode = curl && curl.fromId === entry?.id ? curl.direction : "idle";
  const isCurling = turnMode !== "idle";
  const topEntry = turnMode === "prev" && prevEntry ? prevEntry : entry;
  const topPageNumber = turnMode === "prev" && prevEntry ? pageIndex : pageIndex + 1;
  const bottomEntry = turnMode === "prev" && prevEntry ? entry : nextEntry;
  const bottomPageNumber = turnMode === "prev" && prevEntry ? pageIndex + 1 : pageIndex + 2;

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
        <DiaryAtmosphere mode="shelf" />
        <View style={ds.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回上一页"
            disabled={!onBack}
            onPress={onBack}
            hitSlop={8}
            style={({ pressed }) => [ds.circleButtonHit, pressed && onBack ? ds.pressed : null]}
          >
            <LiquidGlassSurface glass tint={glassTint} borderRadius={20} style={ds.circleButton}>
              <Ionicons name="chevron-back" size={20} color={headerInk} />
            </LiquidGlassSurface>
          </Pressable>
          <Text accessibilityRole="header" style={ds.topTitle}>日记</Text>
          <View style={ds.circleSpacer} />
        </View>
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
      <DiaryAtmosphere mode="reader" />
      <View style={ds.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回日记书架"
          onPress={closeBook}
          hitSlop={8}
          style={({ pressed }) => [ds.circleButtonHit, pressed ? ds.pressed : null]}
        >
          <View style={ds.matteCircleButton}>
            <Ionicons name="chevron-back" size={20} color={headerInk} />
          </View>
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={ds.topTitle}>{companionName}的日记</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="更多日记操作"
          onPress={() => { setConfirmId(undefined); setMenuOpen(true); }}
          hitSlop={8}
          style={({ pressed }) => [ds.circleButtonHit, pressed ? ds.pressed : null]}
        >
          <View style={ds.matteCircleButton}>
            <Ionicons name="ellipsis-horizontal" size={19} color={headerInk} />
          </View>
        </Pressable>
      </View>

      <View style={ds.readerViewport}>
        <View
          style={[ds.readerGestureStage, WEB_VERTICAL_TOUCH]}
          {...pageGesture.panHandlers}
          ref={webBackSwipeRef}
        >
          {(writing || notice !== "" || (sharedNotice && entry && sharedNotice.id === entry.id)) && (
            <View style={ds.statusStack}>
              {writing && <Text accessibilityLiveRegion="polite" style={ds.statusText}>TA 正在写日记…</Text>}
              {notice !== "" && <Text accessibilityLiveRegion="polite" style={ds.statusText}>{notice}</Text>}
              {sharedNotice && entry && sharedNotice.id === entry.id && (
                <Text accessibilityLiveRegion="polite" style={ds.statusText}>{sharedNotice.message}</Text>
              )}
            </View>
          )}

          {loading && items.length === 0 && (
            <View style={ds.centerState}>
              <ActivityIndicator accessibilityLabel="正在读取日记" color={ui.accent} />
            </View>
          )}

          {readError && (
            <View style={[s.card, ds.errorCard]}>
              <Text accessibilityRole="alert" style={s.body}>{readError.title}</Text>
              <CommunityButton label="重新加载" onPress={() => void read(readError.cursor)} />
            </View>
          )}

          {!loading && !writing && !readError && items.length === 0 && (
            <View style={ds.centerState}>
              <Text style={ds.emptyText}>这里还没有日记。</Text>
            </View>
          )}

          {seeking && !canSeek && !loading && !loadingOlder && !readError && (
            <Text accessibilityLiveRegion="polite" style={ds.statusText}>暂未找到该篇日记，可继续阅读已有日记。</Text>
          )}

          {entry && topEntry && (
            <Animated.View style={[ds.bookStage, { transform: [{ scale: transition }] }]}>
              <View pointerEvents="none" style={ds.stackedEdgeBack} />
              <View pointerEvents="none" style={ds.stackedEdgeMid} />

              <View style={ds.paperShadowWrap}>
                {/* paperViewport has borderWidth: 0 so layout width === exact inner content width (zero text reflow!) */}
                <View
                  ref={viewportRef}
                  onLayout={onViewportLayout}
                  style={ds.paperViewport}
                >
                  {/* Layer 1: Stationary 1:1 underlying page revealed smoothly as top page curls away */}
                  <View
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[ds.underlaySheetLayer, (!isCurling || !bottomEntry) && staticStyles.hiddenLayer]}
                  >
                    <DiaryPaperFace
                      entry={bottomEntry ?? topEntry}
                      pageNumber={bottomPageNumber}
                      totalPages={items.length}
                      selectable={false}
                      ds={ds}
                    />
                  </View>

                  {/* Shadow cast across the diagonal fold crease onto the stationary underlying page */}
                  <Animated.View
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
                  </Animated.View>

                  {/* Layer 2: PERMANENTLY mounted active front page — NEVER unmounted on curl start/end */}
                  <Animated.View
                    style={[
                      ds.rotatedClipOuter,
                      hasMeasuredStage ? clipBoxGeometry : staticStyles.fillLayer,
                      ds.frontClipLayer,
                      isCurling && hasMeasuredStage ? outerClipTransformStyle : null,
                    ]}
                  >
                    <Animated.View
                      style={[
                        staticStyles.fillLayer,
                        isCurling && hasMeasuredStage ? frontInnerTransformStyle : null,
                      ]}
                    >
                      <View
                        style={[
                          ds.centeredPageBox,
                          hasMeasuredStage ? centeredPageInClipGeometry : staticStyles.fillLayer,
                        ]}
                      >
                        <DiaryPaperFace
                          entry={topEntry}
                          pageNumber={topPageNumber}
                          totalPages={items.length}
                          loadingOlder={!isCurling ? loadingOlder : false}
                          selectable={false}
                          bodyScrollEnabled={!isCurling && bodyCanScroll}
                          onBodyScrollStateChange={handleBodyScrollStateChange}
                          ds={ds}
                        />
                      </View>
                    </Animated.View>
                  </Animated.View>

                  {/* Layer 3: Angled matte curled paper underside + shaped drop shadow + soft paper lighting */}
                  <Animated.View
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
                  </Animated.View>

                  {/* Crisp outer hairline border rendered as overlay so viewport content-box never shrinks by 2px */}
                  <View pointerEvents="none" style={ds.paperBorderOverlay} />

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
          {entry && (
            <View style={ds.sheetActions}>
              <CommunityButton label="复制日记" accessibilityLabel="复制这篇日记" onPress={() => { void shareEntry(entry, true); setMenuOpen(false); }} />
              {canShare && (
                <CommunityButton label="分享日记" accessibilityLabel="分享这篇日记" onPress={() => { void shareEntry(entry, false); setMenuOpen(false); }} />
              )}
              <CommunityButton
                label={refreshing ? "正在刷新…" : "刷新日记"}
                disabled={loading || loadingOlder || refreshing}
                onPress={() => { refreshDiary(); setMenuOpen(false); }}
              />
              {confirmId === entry.id ? (
                <View style={ds.confirmBox}>
                  <Text style={ds.confirmText}>删除后无法恢复。</Text>
                  <View style={ds.confirmRow}>
                    <CommunityButton label="确认删除" disabled={deleting} onPress={() => void remove(entry.id)} />
                    <CommunityButton label="取消" disabled={deleting} onPress={() => setConfirmId(undefined)} />
                  </View>
                </View>
              ) : (
                <CommunityButton label="删除这篇日记" disabled={deleting} onPress={() => setConfirmId(entry.id)} />
              )}
            </View>
          )}
          {!entry && (
            <View style={ds.sheetActions}>
              <CommunityButton
                label={refreshing ? "正在刷新…" : "刷新日记"}
                disabled={loading || loadingOlder || refreshing}
                onPress={() => { refreshDiary(); setMenuOpen(false); }}
              />
            </View>
          )}
          <View style={ds.sheetDivider} />
          <CommunityButton
            label={settingsOpen ? "收起日记设置" : "日记设置"}
            selected={settingsOpen}
            onPress={() => setSettingsOpen(open => !open)}
          />
          {settingsOpen && <DiaryFrequency client={client} companionId={companionId} />}
        </View>
      </BottomSheet>
    </View>
  );
}

const staticStyles = StyleSheet.create({
  hiddenLayer: { opacity: 0 },
  fillLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
});

const createStyles = (ui: UiPalette, dark: boolean) => {
  const ink = dark ? ui.ink : "#2B2927";
  const mutedInk = dark ? ui.muted : "#78746F";
  const gpuLayerWeb = Platform.OS === "web" ? ({ willChange: "transform" } as object) : null;

  return {
    ...StyleSheet.create({
      screen: {
        flex: 1,
        position: "relative",
        overflow: "hidden",
        ...(Platform.OS === "web"
          ? ({
              overscrollBehaviorY: "none",
            } as object)
          : null),
      },
      topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 18,
        paddingTop: 10,
        paddingBottom: 12,
        zIndex: 2,
      },
      circleButtonHit: {
        width: 40,
        height: 40,
        borderRadius: 20,
      },
      circleButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: dark ? "rgba(35, 39, 49, 0.72)" : "rgba(255, 255, 255, 0.56)",
        shadowColor: "#1F2633",
        shadowOpacity: dark ? 0.24 : 0.08,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      },
      matteCircleButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: dark ? "rgba(32, 36, 46, 0.88)" : "rgba(250, 248, 244, 0.88)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: dark ? "rgba(255, 255, 255, 0.1)" : "rgba(45, 40, 35, 0.08)",
      },
      circleSpacer: {
        width: 40,
        height: 40,
      },
      pressed: {
        opacity: 0.78,
        transform: [{ scale: 0.96 }],
      },
      topTitle: {
        flex: 1,
        textAlign: "center",
        fontSize: 17,
        fontWeight: "600",
        letterSpacing: 0.4,
        color: ink,
        paddingHorizontal: 12,
      },
      shelfBody: {
        flex: 1,
        width: "100%",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 24,
        ...(Platform.OS === "web"
          ? ({
              overscrollBehavior: "none",
              touchAction: "pan-x",
              userSelect: "none",
              WebkitUserSelect: "none",
            } as object)
          : null),
      },
      readerViewport: { flex: 1, position: "relative" },
      nativeBackGutter: {
        position: "absolute",
        left: SYSTEM_EDGE_WIDTH,
        top: 0,
        bottom: 0,
        width: NATIVE_BACK_GUTTER_WIDTH - SYSTEM_EDGE_WIDTH,
      },
      readerGestureStage: {
        flex: 1,
        overflow: "hidden",
        paddingLeft: Platform.OS === "web" ? 12 : NATIVE_BACK_GUTTER_WIDTH,
        paddingRight: 22,
        paddingTop: 4,
        paddingBottom: 26,
        ...(Platform.OS === "web"
          ? ({
              userSelect: "none",
              WebkitUserSelect: "none",
              overscrollBehaviorY: "none",
            } as object)
          : null),
      },
      statusStack: {
        gap: 4,
        marginBottom: 8,
      },
      statusText: {
        fontSize: 12,
        color: mutedInk,
        textAlign: "center",
      },
      centerState: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
      },
      emptyText: {
        fontSize: 14,
        color: mutedInk,
      },
      errorCard: {
        marginVertical: 12,
      },
      bookStage: {
        flex: 1,
        position: "relative",
        marginRight: 8,
      },
      stackedEdgeBack: {
        position: "absolute",
        top: 10,
        bottom: 8,
        left: 16,
        right: -10,
        borderTopRightRadius: 16,
        borderBottomRightRadius: 16,
        borderTopLeftRadius: 4,
        borderBottomLeftRadius: 4,
        backgroundColor: dark ? "#14171F" : "#EAE5DC",
        borderWidth: 1,
        borderColor: dark ? "rgba(255,255,255,0.06)" : "rgba(212, 206, 196, 0.9)",
      },
      stackedEdgeMid: {
        position: "absolute",
        top: 5,
        bottom: 4,
        left: 10,
        right: -5,
        borderTopRightRadius: 17,
        borderBottomRightRadius: 17,
        borderTopLeftRadius: 5,
        borderBottomLeftRadius: 5,
        backgroundColor: dark ? "#181C25" : "#F3EFE7",
        borderWidth: 1,
        borderColor: dark ? "rgba(255,255,255,0.08)" : "rgba(224, 219, 210, 0.95)",
      },
      paperShadowWrap: {
        flex: 1,
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderTopRightRadius: 18,
        borderBottomRightRadius: 18,
        shadowColor: "#1F2633",
        shadowOpacity: dark ? 0.34 : 0.08,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 8 },
        elevation: 4,
      },
      paperViewport: {
        flex: 1,
        position: "relative",
        overflow: "hidden",
        backgroundColor: dark ? "#1C2029" : "#FAF7F1",
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderTopRightRadius: 18,
        borderBottomRightRadius: 18,
      },
      paperBorderOverlay: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderTopRightRadius: 18,
        borderBottomRightRadius: 18,
        borderWidth: 1,
        borderColor: dark ? ui.line : "rgba(230, 224, 214, 0.95)",
        zIndex: 6,
      },
      underlaySheetLayer: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 1,
      },
      rightFoldShadow: {
        position: "absolute",
        zIndex: 2,
        ...gpuLayerWeb,
      },
      rotatedClipOuter: {
        position: "absolute",
        overflow: "hidden",
        ...gpuLayerWeb,
      },
      frontClipLayer: {
        zIndex: 3,
      },
      curlBackLayer: {
        zIndex: 4,
      },
      centeredPageBox: {
        position: "absolute",
        overflow: "hidden",
      },
      flapDropShadow: {
        position: "absolute",
        backgroundColor: dark ? "#06080D" : "#241D16",
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderTopRightRadius: 18,
        borderBottomRightRadius: 18,
        ...gpuLayerWeb,
      },
      curlBackSheet: {
        position: "absolute",
        overflow: "hidden",
        backgroundColor: dark ? "#222733" : "#F5F1E8",
        borderTopLeftRadius: 6,
        borderBottomLeftRadius: 6,
        borderTopRightRadius: 18,
        borderBottomRightRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: dark ? "rgba(255,255,255,0.14)" : "rgba(182, 173, 159, 0.55)",
        ...gpuLayerWeb,
      },
      mirroredBleedWrap: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        opacity: dark ? 0.16 : 0.2,
      },
      cylinderShadeBand: {
        position: "absolute",
        ...gpuLayerWeb,
      },
      paperFace: {
        flex: 1,
        position: "relative",
        backgroundColor: dark ? "#1C2029" : "#FAF7F1",
      },
      spineGutter: {
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 0,
        width: 24,
        zIndex: 1,
      },
      paperInner: {
        flex: 1,
        paddingLeft: 34,
        paddingRight: 28,
        paddingTop: 28,
        paddingBottom: 22,
      },
      paperHeader: {
        marginBottom: 20,
      },
      dateLabel: {
        fontSize: 13.5,
        fontWeight: "500",
        color: dark ? ui.muted : "#888076",
        letterSpacing: 0.9,
      },
      paperRule: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: dark ? ui.line : "#E7E1D6",
        marginTop: 12,
      },
      paperBodyScroll: {
        flex: 1,
      },
      paperBodyScrollContent: {
        paddingBottom: 12,
      },
      paperBody: {
        fontSize: 16,
        lineHeight: 31,
        color: ink,
        letterSpacing: 0.25,
      },
      pageFooter: {
        paddingTop: 16,
        alignItems: "center",
        gap: 4,
      },
      pageNumber: {
        fontSize: 12,
        fontWeight: "500",
        color: dark ? ui.muted : "#938C82",
        letterSpacing: 0.9,
      },
      loadingMoreText: {
        fontSize: 11,
        color: mutedInk,
      },
      cornerBottomNextTapZone: {
        position: "absolute",
        right: 0,
        bottom: 0,
        width: 56,
        height: 56,
        zIndex: 7,
      },
      cornerTopNextTapZone: {
        position: "absolute",
        right: 0,
        top: 0,
        width: 56,
        height: 56,
        zIndex: 7,
      },
      sheetSection: {
        gap: 12,
      },
      sheetActions: {
        gap: 8,
      },
      sheetDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: ui.line,
        marginVertical: 2,
      },
      confirmBox: {
        gap: 8,
        padding: 12,
        borderRadius: RADIUS.bubble,
        backgroundColor: ui.accentWash,
      },
      confirmText: {
        fontSize: 13,
        color: ui.danger,
      },
      confirmRow: {
        flexDirection: "row",
        gap: 8,
      },
    }),
    gutterColors: dark
      ? (["rgba(0, 0, 0, 0.32)", "rgba(0, 0, 0, 0.09)", "transparent"] as const)
      : (["rgba(48, 41, 34, 0.085)", "rgba(48, 41, 34, 0.022)", "transparent"] as const),
    rightFoldShadowColors: dark
      ? (["rgba(0, 0, 0, 0.48)", "rgba(0, 0, 0, 0.18)", "transparent"] as const)
      : (["rgba(36, 28, 20, 0.21)", "rgba(36, 28, 20, 0.065)", "transparent"] as const),
    // Soft matte cotton paper sheen along the fold crease (no harsh glossy plastic glare)
    cylinderShadeColors: dark
      ? (["rgba(0, 0, 0, 0.34)", "rgba(255, 255, 255, 0.1)", "rgba(255, 255, 255, 0.03)", "rgba(0, 0, 0, 0.14)", "transparent"] as const)
      : (["rgba(54, 44, 34, 0.14)", "rgba(255, 252, 245, 0.56)", "rgba(255, 252, 245, 0.24)", "rgba(54, 44, 34, 0.05)", "transparent"] as const),
  };
};
