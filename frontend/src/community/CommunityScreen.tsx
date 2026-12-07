import { useThemedStyles } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo, type ComponentRef, type RefObject } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  FlatList,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { TopGlassToast } from "../components/TopGlassToast";
import type { Chat } from "../../../contracts/chat.ts";
import {
  applyPostReactionOverlay,
  getPostSnapshot,
  getPrependedFeedPosts,
  rememberPostSnapshots,
  setPostReaction,
  subscribePostReactions,
  subscribePrependedPosts,
} from "./postReactionStore";
import { setStringAsync } from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import type {
  ActorContext,
  CommunityDetail,
  CommunityComment,
  CommunityProfile,
  CommunityPost,
  CommunityBlock,
  CommunityLiker,
  ReportTarget,
  CommunityPage,
  CommunityFeedMode,
} from "../../../contracts/community.ts";
import { ApiProblemError, communityWriteMessage, safeClientMessage, type CommunityWriteAction } from "../adapters/real-api.ts";
import { type FollowDirection } from "./CommunityFollowList.tsx";
import { communityRequestKey, type CommunityClient } from "./client.ts";
import type { CommunityTarget } from "../state/navigation";
import { CommentThread } from "./CommentThread";
import { CommunityRequestScope } from "./request-scope.ts";
import { ActorLine, CommunityButton as Button, ContentCard, communityIdentityLabel, ReactionIcon, useCommunityStyles } from "./components.tsx";
import { MentionChips, MentionPicker, type Mention } from "./MentionPicker";
import { insertMention, typedMentionOffset } from "./mention-text";
import { UnifiedProfileView } from "../components/UnifiedProfileView";
import { ReportForm } from "./ReportForm.tsx";
import { HumanProfileEditor } from "./HumanProfileEditor.tsx";
import { BottomSheet } from "../components/BottomSheet.tsx";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { WellTextInput } from "../components/NeumorphicWell";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import { GlassPopover, type GlassPopoverItem } from "../components/GlassPopover";
import { PressableScale } from "../components/PressableScale";
import { useSkin } from "../theme/SkinProvider";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticSelection } from "../utils/haptics";
import type { CompanionProfile, OwnerCompanionSummary } from "../contracts";

import { PublicBadgeWall } from "./BadgeWall";
import { buildCommunityCells, sortRecommendedPosts, type CommunityCell } from "./feed-layout";

type Page = { type: "feed" } | CommunityTarget;
function buildPostShareUrl(postId: string): string | undefined {
  const base = process.env.EXPO_PUBLIC_COMMUNITY_SHARE_BASE_URL?.trim();
  if (!base) return;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return;
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/${encodeURIComponent(postId)}`;
    return url.href;
  } catch {
    return undefined;
  }
}

function mergeRows<T extends { id: string }>(previous: T[], incoming: T[]): T[] {
  return [...new Map([...previous, ...incoming].map(item => [item.id, item])).values()];
}

type Data =
  | { type: "feed" | "bookmarks"; value: CommunityPage<CommunityPost> }
  | { type: "likers"; value: CommunityPage<CommunityLiker> }
  | { type: "profile"; profile: CommunityProfile; value: CommunityPage<CommunityPost> }
  | { type: "detail"; value: CommunityDetail }
  | { type: "blocks"; value: CommunityPage<CommunityBlock> };

export interface ManagedProfileActions {
  onChat?: () => void;
  onHome: () => void;
  onCommunitySettings: () => void;
  menu: { label: string; onPress: () => void }[];
}

type FeedTab = "RECOMMENDED" | CommunityFeedMode;
const EMPTY_PROFILE_STATS = { postsCount: 0, followersCount: 0, followingCount: 0 };
const EMPTY_POSTS: CommunityPost[] = [];
const FEED_MODES = [
  { key: "RECOMMENDED", label: "推荐" }, { key: "FOLLOWING", label: "关注" }, { key: "LATEST", label: "最新" },
] as const;
const FEED_STICKY_INDICES = [1]; // The title is the list header.
const INITIAL_FEED_CELLS = 6; // Tabs, status and the first four posts.
const HEADER_ACTION_ICON_SIZE = 18;
const FEED_CARD_GUTTER = SPACING.gridGap;
const FEED_MAX_WIDTH = 640;
const MAX_COMMENT_LOOKUP_PAGES = 10;

export function CommunityScreen({
  client,
  viewer,
  initialScrollY = 0,
  visible = true,
  onPublish,
  onOwnProfileChange,
  onSearch,
  onOpenSkillHall,
  onNavigate,
  onFollowList,
  onBack,
  revision = 0,
  onChanged,
  onScroll,
  initialTarget,
  ownedCompanion,
  ownedCompanions,
  listChats,
  getManagedActions,
  legacyProfile,
  legacyProfileError,
  onRetryLegacyProfile,
  onInitialFeedReady,
}: {
  client?: CommunityClient;
  viewer: ActorContext;
  initialScrollY?: number;
  visible?: boolean;
  onPublish?: () => void;
  onOwnProfileChange?: (profile?: CommunityProfile) => void;
  onSearch?: () => void;
  onOpenSkillHall?: () => void;
  onNavigate: (target: CommunityTarget) => void;
  onFollowList: (direction: FollowDirection) => void;
  onBack: () => void;
  revision?: number;
  onChanged: () => void;
  onScroll: (y: number) => void;
  initialTarget?: CommunityTarget;
  ownedCompanion?: OwnerCompanionSummary;
  ownedCompanions?: OwnerCompanionSummary[];
  listChats?: () => Promise<{ items: Chat[] }>;
  getManagedActions?: (companion: OwnerCompanionSummary) => ManagedProfileActions;
  legacyProfile?: CompanionProfile;
  legacyProfileError?: string;
  onRetryLegacyProfile?: () => void;
  onInitialFeedReady?: () => void;
}) {
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const reactionInflight = useRef(new Set<string>());
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(Platform.OS === "ios" ? 96 : 0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const [blockTarget, setBlockTarget] = useState<CommunityProfile>();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [postMenuOpen, setPostMenuOpen] = useState(false);
  const page = useMemo<Page>(() => initialTarget ?? { type: "feed" }, [initialTarget]);
  const [mode, setMode] = useState<FeedTab>("RECOMMENDED");
  const initialDetailSnapshot = page.type === "detail" ? getPostSnapshot(viewer, page.id) : undefined;
  const [data, setData] = useState<Data | undefined>(() => (
    initialDetailSnapshot && page.type === "detail"
      ? { type: "detail", value: { post: initialDetailSnapshot, comments: { items: [], nextCursor: null } } }
      : undefined
  ));
  const [detailCommentsReady, setDetailCommentsReady] = useState(() => !initialDetailSnapshot);
  const [own, setOwn] = useState<CommunityProfile>();
  const [ownUnavailable, setOwnUnavailable] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [threadRefresh, refreshThreads] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [failedRead, setFailedRead] = useState<{ cursor?: string }>();
  const [commentDraft, setCommentDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<CommunityComment>();
  const [sentReply, setSentReply] = useState<{ rootId: string; id: string }>();
  const [latestSentCommentId, setLatestSentCommentId] = useState<string>();
  const composerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const composerY = useRef(0);
  const [commentMentions, setCommentMentions] = useState<Mention[]>([]);
  const [mentionPicker, setMentionPicker] = useState<{ trigger?: number }>();
  const commentKey = useRef(communityRequestKey());

  const [editingProfile, setEditingProfile] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "posts" | "comments"; id: string }>();
  const [sharePostTarget, setSharePostTarget] = useState<CommunityPost>();
  const shareLink = sharePostTarget ? buildPostShareUrl(sharePostTarget.id) : undefined;
  const [shareBusy, setShareBusy] = useState(false);
  const [shareNotice, setShareNotice] = useState("");
  const sharePending = useRef(false);
  const initialFeedNotified = useRef(false);
  const scope = useMemo(() => new CommunityRequestScope(), []);
  const scroll = useRef<FlatList<CommunityCell>>(null);
  const commentCursors = useRef(new Set<string>());
  const positionedComment = useRef<string | undefined>(undefined);
  const feedY = useRef(initialScrollY);
  const currentFeedOffset = useRef(initialScrollY);
  const lastFeedSave = useRef(0);
  const [feedTitleHeight, setFeedTitleHeight] = useState(0);
  const [modesHeight, setModesHeight] = useState(0);
  const [modesPinned, setModesPinned] = useState(false);
  const modesPinnedRef = useRef(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const headerCompactAnim = useRef(new Animated.Value(0)).current;

  function updateModesPinned(offset: number, titleHeight: number) {
    const pinned = titleHeight > 0 && offset > 16 && offset >= titleHeight - 1;
    if (pinned === modesPinnedRef.current) return;
    modesPinnedRef.current = pinned;
    setModesPinned(pinned);
    if (reducedMotion) {
      headerCompactAnim.setValue(pinned ? 1 : 0);
      return;
    }
    Animated.timing(headerCompactAnim, {
      toValue: pinned ? 1 : 0,
      duration: 200,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }
  const restoreFeed = useRef(true);
  const feedPages = useRef(0);
  const wasHidden = useRef(false);
  useLayoutEffect(() => {
    if (!visible) {
      wasHidden.current = true;
      return;
    }
    if (!wasHidden.current) return;
    const frame = requestAnimationFrame(() => {
      scroll.current?.scrollToOffset({ offset: feedY.current, animated: false });
      wasHidden.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [visible]);
  const active = useRef(true);
  const visibleProfile = useRef<CommunityProfile | undefined>(undefined);
  const managedId = ownedCompanion?.companionId;
  const managedReady = ownedCompanion?.socialReady === true;

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      scope.invalidate();
    };
  }, [scope]);

  const load = useCallback(async (cursor?: string, retainFeedDepth = false) => {
    const current = scope.begin();
    setFailedRead(undefined);
    if (!client || (page.type === "profile" && page.companionId && !managedReady)) {
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    if (!cursor) commentCursors.current.clear();
    const ownRequest = cursor || page.type === "likers" ? undefined : client.profile(viewer);
    void ownRequest?.then(
      (profile) => {
        if (current()) {
          setOwn(profile);
          setOwnUnavailable(false);
        }
      },
      () => {
        if (current()) {
          setOwn(undefined);
          setOwnUnavailable(true);
        }
      },
    );
    try {
      let next: Data;
      if (page.type === "profile") {
        const profile = cursor
          ? visibleProfile.current
          : await (managedId ? client.profile({ kind: "COMPANION", id: managedId })
            : page.id ? client.profile(viewer, page.id) : ownRequest);
        if (!profile || !current()) return;
        const value = await client.feed(viewer, { authorId: profile.id, ...(cursor ? { cursor } : {}) })
          .catch(error => {
            // A managed account can have a projection that's private to its own identity.
            if (managedId && error instanceof ApiProblemError && (error.status === 403 || error.status === 404)) {
              return { items: [], nextCursor: null };
            }
            throw error;
          });
        next = {
          type: "profile",
          profile,
          value,
        };
      } else if (page.type === "detail") {
        next = { type: "detail", value: await client.detail(viewer, page.id, cursor) };
      } else if (page.type === "bookmarks") {
        if (!client.bookmarks) throw new Error("Bookmarks unavailable.");
        const value = await client.bookmarks(viewer, cursor);
        next = { type: "bookmarks", value: { ...value, nextCursor: value.nextCursor === cursor ? null : value.nextCursor } };
      } else if (page.type === "likers") {
        if (!client.likers) throw new Error("Likers unavailable.");
        const value = await client.likers(viewer, page.id, cursor);
        next = { type: "likers", value: { ...value, nextCursor: value.nextCursor === cursor ? null : value.nextCursor } };
      } else if (page.type === "blocks") {
        next = { type: "blocks", value: await client.blocks(viewer, cursor) };
      } else {
        const apiMode: CommunityFeedMode = mode === "RECOMMENDED" ? "LATEST" : mode;
        const readFeed = (cursor?: string) => client.feed(viewer, { mode: apiMode, filter: "ALL", cursor });
        let value = await readFeed(cursor);
        let pages = cursor ? feedPages.current + 1 : 1;
        const cursors = new Set(cursor ? [cursor] : []);
        const depth = retainFeedDepth && !cursor ? feedPages.current : pages;
        while (current() && pages < depth && value.nextCursor && !cursors.has(value.nextCursor)) {
          cursors.add(value.nextCursor);
          const following = await readFeed(value.nextCursor);
          value = { ...following, items: mergeRows(value.items, following.items) };
          pages++;
        }
        if (!current()) return;
        feedPages.current = pages;
        next = { type: "feed", value: cursors.has(value.nextCursor ?? "") ? { ...value, nextCursor: null } : value };
      }
      if (!current()) return;
      if (cursor && next.type === "detail") commentCursors.current.add(cursor);
      if (next.type === "profile") visibleProfile.current = next.profile;
      const withOverlay = (nextData: Data): Data => {
        if (nextData.type === "detail") {
          rememberPostSnapshots(viewer, [nextData.value.post]);
          return { ...nextData, value: { ...nextData.value, post: applyPostReactionOverlay(viewer, nextData.value.post) } };
        }
        if (nextData.type === "feed") {
          const prepended = !cursor ? getPrependedFeedPosts(viewer) : [];
          const merged = prepended.length > 0
            ? mergeRows(prepended, nextData.value.items)
            : nextData.value.items;
          rememberPostSnapshots(viewer, merged);
          return {
            ...nextData,
            value: {
              ...nextData.value,
              items: merged.map(item => applyPostReactionOverlay(viewer, item)),
            },
          };
        }
        if (nextData.type === "profile" || nextData.type === "bookmarks") {
          rememberPostSnapshots(viewer, nextData.value.items);
          return {
            ...nextData,
            value: {
              ...nextData.value,
              items: nextData.value.items.map(item => applyPostReactionOverlay(viewer, item)),
            },
          };
        }
        return nextData;
      };
      if (next.type === "detail") setDetailCommentsReady(true);
      const overlaidNext = withOverlay(next);
      setData((previous) => {
        if (!cursor || !previous || previous.type !== overlaidNext.type) return overlaidNext;
        if (overlaidNext.type === "detail" && previous.type === "detail") {
          return {
            ...overlaidNext,
            value: {
              ...overlaidNext.value,
              comments: {
                ...overlaidNext.value.comments,
                items: mergeRows(previous.value.comments.items, overlaidNext.value.comments.items),
              },
            },
          };
        }
        if ((overlaidNext.type === "feed" && previous.type === "feed") || (overlaidNext.type === "bookmarks" && previous.type === "bookmarks")) {
          return { ...overlaidNext, value: { ...overlaidNext.value, items: mergeRows(previous.value.items, overlaidNext.value.items) } };
        }
        if (overlaidNext.type === "likers" && previous.type === "likers") {
          return { ...overlaidNext, value: { ...overlaidNext.value, items: mergeRows(previous.value.items, overlaidNext.value.items) } };
        }
        if (overlaidNext.type === "profile" && previous.type === "profile") {
          return { ...overlaidNext, value: { ...overlaidNext.value, items: mergeRows(previous.value.items, overlaidNext.value.items) } };
        }
        if (overlaidNext.type === "blocks" && previous.type === "blocks") {
          return { ...overlaidNext, value: { ...overlaidNext.value, items: mergeRows(previous.value.items, overlaidNext.value.items) } };
        }
        return overlaidNext;
      });
    } catch (e) {
      if (current()) {
        if (e instanceof ApiProblemError && (e.status === 401 || e.status === 403 || e.status === 404)) setData(undefined);
        setFailedRead({ cursor });
        setError(safeClientMessage(e).title);
      }
    } finally {
      if (current()) {
        setLoading(false);
        if (!cursor && !initialFeedNotified.current) {
          initialFeedNotified.current = true;
          onInitialFeedReady?.();
        }
      }
    }
  }, [client, viewer.kind, viewer.id, page, mode, scope, managedId, managedReady, onInitialFeedReady]);

  useEffect(() => {
    feedPages.current = 0;
    const snapshot = page.type === "detail" ? getPostSnapshot(viewer, page.id) : undefined;
    if (snapshot && page.type === "detail") {
      setDetailCommentsReady(false);
      setData({ type: "detail", value: { post: snapshot, comments: { items: [], nextCursor: null } } });
    } else {
      setDetailCommentsReady(true);
      setData(undefined);
    }
    void load();
    return () => scope.invalidate();
  }, [load, page, scope, viewer.kind, viewer.id]);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    const currentViewerKey = `${viewer.kind}:${viewer.id}`;
    return subscribePrependedPosts((viewerKey, post) => {
      if (viewerKey !== currentViewerKey) return;
      setData(previous => {
        if (previous?.type !== "feed") return previous;
        const merged = [post, ...previous.value.items.filter(item => item.id !== post.id)];
        return { ...previous, value: { ...previous.value, items: merged } };
      });
    });
  }, [viewer.kind, viewer.id]);

  const seenRevision = useRef(revision);
  useEffect(() => {
    if (seenRevision.current === revision) return;
    seenRevision.current = revision;
    void load(undefined, true);
  }, [load, revision]);

  async function mutate<T>(action: () => Promise<T>, options: {
    success?: (result: T) => void;
    write?: CommunityWriteAction;
    nextPage?: Page;
    refreshCommunity?: boolean;
  } = {}) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setFailedRead(undefined);
    setBusy(true);
    setError("");
    try {
      const result = await action();
      if (!active.current) return false;
      options.success?.(result);
      if (options.nextPage || options.refreshCommunity) onChanged();
      if (options.nextPage) navigate(options.nextPage, true);
      else if (!options.refreshCommunity) await load();
      return true;
    } catch (e) {
      if (active.current) setError(communityWriteMessage(e, viewer.kind, options.write));
      return false;
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }

  useEffect(() => {
    const currentViewerKey = `${viewer.kind}:${viewer.id}`;
    return subscribePostReactions((viewerKey, postId, changes) => {
      if (viewerKey !== currentViewerKey) return;
      const update = (item: CommunityPost) => item.id === postId ? { ...item, ...changes } : item;
      setData(previous => {
        if (previous?.type === "detail" && previous.value.post.id === postId) {
          return { ...previous, value: { ...previous.value, post: update(previous.value.post) } };
        }
        if (previous?.type === "feed" || previous?.type === "profile" || previous?.type === "bookmarks") {
          const hasPost = previous.value.items.some(item => item.id === postId);
          if (!hasPost) return previous;
          const items = previous.type === "bookmarks" && changes.bookmarkedByMe === false
            ? previous.value.items.filter(item => item.id !== postId) : previous.value.items.map(update);
          return { ...previous, value: { ...previous.value, items } };
        }
        return previous;
      });
    });
  }, [viewer.kind, viewer.id]);

  function toggleBookmark(post: CommunityPost) {
    if (!client?.bookmark || loading) return;
    const inflightKey = `bookmark:${post.id}`;
    if (reactionInflight.current.has(inflightKey)) return;
    reactionInflight.current.add(inflightKey);
    const prev = { likedByMe: post.likedByMe, likeCount: post.likeCount, bookmarkedByMe: post.bookmarkedByMe };
    const nextBookmarked = !post.bookmarkedByMe;
    setError("");
    setPostReaction(viewer, post.id, { ...prev, bookmarkedByMe: nextBookmarked });
    void client.bookmark(viewer, post.id, nextBookmarked).then(result => {
      if (!active.current) return;
      setPostReaction(viewer, post.id, { ...prev, bookmarkedByMe: result.bookmarked });
    }).catch(e => {
      setPostReaction(viewer, post.id, prev);
      if (active.current) setError(communityWriteMessage(e, viewer.kind));
    }).finally(() => {
      reactionInflight.current.delete(inflightKey);
    });
  }

  function toggleLike(post: CommunityPost) {
    if (!client?.like || loading) return;
    const inflightKey = `like:${post.id}`;
    if (reactionInflight.current.has(inflightKey)) return;
    reactionInflight.current.add(inflightKey);
    const prev = { likedByMe: post.likedByMe, likeCount: post.likeCount, bookmarkedByMe: post.bookmarkedByMe };
    const nextLiked = !post.likedByMe;
    const nextCount = Math.max(0, post.likeCount + (nextLiked ? 1 : -1));
    setError("");
    setPostReaction(viewer, post.id, { ...prev, likedByMe: nextLiked, likeCount: nextCount });
    void client.like(viewer, post.id, nextLiked).then(result => {
      if (!active.current) return;
      setPostReaction(viewer, post.id, { ...prev, likedByMe: result.liked, likeCount: result.likeCount });
    }).catch(e => {
      setPostReaction(viewer, post.id, prev);
      if (active.current) setError(communityWriteMessage(e, viewer.kind));
    }).finally(() => {
      reactionInflight.current.delete(inflightKey);
    });
  }

  function navigate(next: Page, afterWrite = false) {
    if (busyRef.current && !afterWrite) return;
    if (next.type === "feed") onBack();
    else if (next.type === "blocks") onNavigate(next);
    else onNavigate(next);
  }

  async function refresh() {
    if (busyRef.current || loading || refreshing) return;
    setRefreshing(true);
    refreshThreads(value => value + 1);
    try { await load(); } finally { if (active.current) setRefreshing(false); }
  }

  function remove(kind: "posts" | "comments", id: string) {
    if (busyRef.current) return;
    setDeleteTarget({ kind, id });
  }

  const isFeed = page.type === "feed";
  const rawPosts = data?.type === "feed" || data?.type === "profile" || data?.type === "bookmarks" ? data.value.items : EMPTY_POSTS;
  const posts = useMemo(
    () => (isFeed && mode === "RECOMMENDED" ? sortRecommendedPosts(rawPosts) : rawPosts),
    [isFeed, mode, rawPosts],
  );
  const cells = useMemo(() => buildCommunityCells(posts, isFeed), [posts, isFeed]);
  const pageCursor = data?.type === "detail" ? data.value.comments.nextCursor : data?.value.nextCursor;
  const nextCursor = data?.type === "detail" && pageCursor && commentCursors.current.has(pageCursor)
    ? undefined : pageCursor;
  const targetReply = sentReply ?? (page.type === "detail" && page.parentCommentId && page.commentId
    ? { rootId: page.parentCommentId, id: page.commentId } : undefined);
  const targetCommentId = targetReply?.rootId ?? (page.type === "detail" ? page.commentId : undefined);
  const fetchReplies = useMemo(() => {
    const replies = client?.replies;
    return replies ? (id: string, cursor?: string) => replies(viewer, id, cursor) : undefined;
  }, [client, viewer.kind, viewer.id]);
  const targetCommentFound = Boolean(targetCommentId && data?.type === "detail"
    && data.value.comments.items.some(comment => comment.id === targetCommentId));
  const lookupLimitReached = commentCursors.current.size >= MAX_COMMENT_LOOKUP_PAGES;
  useEffect(() => {
    if (!targetCommentId || targetCommentFound || !nextCursor || loading || busy || error || lookupLimitReached) return;
    void load(nextCursor);
  }, [targetCommentId, targetCommentFound, nextCursor, loading, busy, error, lookupLimitReached, load]);

  function positionComment(id: string, offset: number) {
    if (positionedComment.current === id) return;
    requestAnimationFrame(() => {
      if (!active.current || positionedComment.current === id || !scroll.current) return;
      positionedComment.current = id;
      scroll.current.scrollToOffset({ offset: Math.max(0, offset - CHROME.screenInset), animated: false });
    });
  }

  const draftLimit = 2000;
  const draftLength = Array.from(commentDraft.trim()).length;
  const canSubmit = draftLength > 0 && draftLength <= draftLimit;
  const canCompose = own?.canPublish === true;
  useEffect(() => {
    onOwnProfileChange?.(own);
  }, [onOwnProfileChange, own]);
  const openActor = (id: string) => navigate({ type: "profile", id });
  function selectReply(comment?: CommunityComment) {
    setReplyTarget(comment);
    commentKey.current = communityRequestKey();
    if (comment) {
      setError("");
      composerInput.current?.focus();
    }
  }

  function renderComment(comment: CommunityComment, highlighted: boolean) {
    return <ContentCard item={comment} flat
      animateEntrance={comment.id === latestSentCommentId}
      onActor={() => openActor(comment.author.id)}
      onMention={openActor} highlighted={highlighted}
      onDelete={() => remove("comments", comment.id)}
      onReply={canCompose && fetchReplies && !busy ? () => selectReply(comment) : undefined}
      onReport={own && comment.author.id !== own.id
        ? () => setReportTarget({ kind: "COMMENT", id: comment.id }) : undefined} />;
  }
  const profile = data?.type === "profile" ? data.profile : undefined;
  const managed = ownedCompanion ?? (profile?.kind === "AI" && profile.handle
    ? ownedCompanions?.find(item => item.handle === profile.handle)
    : undefined);
  const managedActions = managed && getManagedActions?.(managed);
  const showSocialActions = Boolean(profile && !profile.isSelf && !managedActions);
  const profileName = profile?.displayName ?? managed?.displayName ?? legacyProfile?.displayName;
  const profileHandle = profile?.handle ?? managed?.handle ?? legacyProfile?.handle;
  const profileSubtitle = [profileHandle ? `@${profileHandle}` : undefined, communityIdentityLabel(profile?.kind ?? (managed || legacyProfile ? "AI" : undefined))].filter(Boolean).join(" · ");
  const legacyBio = legacyProfile?.publicProfile.bio;

  function openShareSheet(post: CommunityPost) {
    if (sharePending.current || post.visibility !== "PUBLIC") return;
    setShareNotice("");
    setSharePostTarget(post);
  }

  async function copyPost(post: CommunityPost, linkOnly: boolean) {
    if (sharePending.current || post.visibility !== "PUBLIC") return;
    const url = buildPostShareUrl(post.id);
    const text = linkOnly ? url : [post.body.trim(), url].filter(Boolean).join("\n");
    if (!text) return;
    sharePending.current = true;
    setShareBusy(true);
    try {
      const copied = await setStringAsync(text);
      if (!active.current) return;
      if (copied) {
        setSharePostTarget(undefined);
        setShareNotice(linkOnly ? "动态链接已复制。" : "分享内容已复制。");
      } else {
        setShareNotice("复制未完成，请稍后重试。");
      }
    } catch {
      if (active.current) setShareNotice("复制未完成，请稍后重试。");
    } finally {
      sharePending.current = false;
      if (active.current) setShareBusy(false);
    }
  }

  async function sharePost(post: CommunityPost) {
    if (post.visibility !== "PUBLIC") return;
    if (Platform.OS === "web") {
      await copyPost(post, false);
      return;
    }
    if (sharePending.current) return;
    const message = [post.body.trim(), buildPostShareUrl(post.id)].filter(Boolean).join("\n");
    if (!message) return;
    sharePending.current = true;
    setShareBusy(true);
    try {
      setSharePostTarget(undefined);
      await Share.share({ message });
    } catch {
      if (active.current) setShareNotice("未能调起系统分享，请稍后重试。");
    } finally {
      sharePending.current = false;
      if (active.current) setShareBusy(false);
    }
  }

  function editCommentMentions(mentions: Mention[]) {
    setCommentMentions(mentions);
    commentKey.current = communityRequestKey();
  }

  function closeConfirmation() {
    if (busyRef.current) return;
    setBlockTarget(undefined);
    setDeleteTarget(undefined);
    setError("");
  }

  function closeReport() {
    setReportTarget(undefined);
  }

  const postActions = useRef({ openActor, navigate, toggleLike, toggleBookmark });
  useLayoutEffect(() => {
    postActions.current = { openActor, navigate, toggleLike, toggleBookmark };
  });

  if (editingProfile && client) {
    return (
      <HumanProfileEditor
        client={client}
        viewer={viewer}
        avatar={own?.avatar}
        onClose={(saved) => {
          setEditingProfile(false);
          if (saved) void load();
        }}
      />
    );
  }

  const mediaCacheScope = `${viewer.kind}:${viewer.id}`;
  function renderPost(post: CommunityPost, entranceIndex?: number) {
    return <CommunityPostCard key={post.id} post={post} actions={postActions}
      cacheScope={mediaCacheScope} resolveMedia={client?.postMediaSource}
      canLike={Boolean(client?.like)} canLikers={Boolean(client?.likers)} canBookmark={Boolean(client?.bookmark)}
      disabled={busy || loading} inFeed={isFeed} entranceIndex={entranceIndex} />;
  }

  const titleOpacity = headerCompactAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const titleTranslateY = headerCompactAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -10] });

  const feedHeader = isFeed ? (
    <Animated.View style={[localStyles.feedHeader, { opacity: titleOpacity, transform: [{ translateY: titleTranslateY }] }]} onLayout={({ nativeEvent }) => {
      setFeedTitleHeight(nativeEvent.layout.height);
      updateModesPinned(currentFeedOffset.current, nativeEvent.layout.height);
    }}>
      <View style={localStyles.feedHeaderRow}>
        <Text accessibilityRole="header" style={localStyles.feedTitle}>社区</Text>
        <View style={localStyles.headerActions}>
          {onSearch && (
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="搜索社区"
              onPress={onSearch}
              style={localStyles.searchButton}
              contentStyle={localStyles.searchButtonInner}
            >
              <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
              <Ionicons name="search-outline" size={HEADER_ACTION_ICON_SIZE} color={ui.accentInk} />
            </PressableScale>
          )}
          {canCompose && onPublish && (
            <PressableScale
              variant="capsule"
              haptic="impactLight"
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="发布动态"
              onPress={onPublish}
              style={[localStyles.composePill, {
                borderWidth: 0.5,
                borderColor: skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)",
              }]}
              contentStyle={[localStyles.composePillInner, opticalCapsulePadding("leadingIcon", 14)]}
            >
              {skin.isDark && (
                <LiquidGlassSurface glass tint="dark" variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              )}
              <Ionicons name="create-outline" size={HEADER_ACTION_ICON_SIZE} color={ui.primaryInk} />
              <Text style={localStyles.composePillText}>发动态</Text>
            </PressableScale>
          )}
        </View>
      </View>
    </Animated.View>
  ) : undefined;
  const modeTabs = isFeed ? (
    <View style={localStyles.stickyModes} onLayout={({ nativeEvent }) => setModesHeight(nativeEvent.layout.height)}>
      {modesHeight > 0 && <ProgressiveBlurEdge edge="top" visible={modesPinned}
        opaqueTop={modesHeight - FEED_CARD_GUTTER} height={modesHeight + CHROME.gridGap}
        style={localStyles.modesFade} />}
      <View
        style={[
          localStyles.modesControls,
          modesPinned && {
            borderRadius: RADIUS.pill,
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderWidth: 0.5,
            borderColor: skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.84)",
            overflow: "hidden",
          },
        ]}
      >
        {modesPinned && (
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        )}
        <LiquidSegmentedControl items={FEED_MODES} selected={mode} style={localStyles.modeTabs} disabled={busy}
          onSelect={key => {
            if (mode === key) return;
            scroll.current?.scrollToOffset({ offset: 0, animated: false });
            setMode(key);
          }} />
        {modesPinned && canCompose && onPublish ? (
          <PressableScale
            variant="capsule"
            haptic="impactLight"
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="发布动态"
            onPress={onPublish}
            style={[localStyles.compactComposePill, {
              backgroundColor: ui.primaryFill,
              borderColor: skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.72)",
            }]}
            contentStyle={[localStyles.composePillInner, opticalCapsulePadding("leadingIcon", 10)]}
          >
            <Ionicons name="create-outline" size={15} color={ui.primaryInk} />
            <Text style={[localStyles.composePillText, { fontSize: 12 }]}>发动态</Text>
          </PressableScale>
        ) : onOpenSkillHall && (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="技能广场"
            onPress={onOpenSkillHall} style={localStyles.skillInlineBtn} contentStyle={localStyles.skillInlineInner}>
            <Text numberOfLines={1} style={localStyles.skillTitle}>技能广场</Text>
            <Ionicons name="chevron-forward" size={14} color={ui.secondaryIcon} />
          </PressableScale>
        )}
      </View>
    </View>
  ) : undefined;
  const detailPost = data?.type === "detail" ? data.value.post : undefined;
  const showInlineDetailReactions = !canCompose && Boolean(own || ownUnavailable);
  const postMenuItems: GlassPopoverItem[] = [];
  if (detailPost) {
    if (canCompose && client?.likers && detailPost.likeCount > 0) {
      postMenuItems.push({ key: "likers", label: "查看点赞的用户", icon: "heart-outline",
        onPress: () => navigate({ type: "likers", id: detailPost.id }) });
    }
    if (detailPost.visibility === "PUBLIC") {
      postMenuItems.push({ key: "share", label: "分享动态", icon: "share-outline", disabled: shareBusy,
        onPress: () => openShareSheet(detailPost) });
    }
    if (own && detailPost.author.id !== own.id) {
      postMenuItems.push({ key: "report", label: "举报", icon: "flag-outline",
        onPress: () => setReportTarget({ kind: "POST", id: detailPost.id }) });
    }
    if (detailPost.canDelete) {
      postMenuItems.push({ key: "delete", label: "删除动态", icon: "trash-outline", destructive: true,
        onPress: () => remove("posts", detailPost.id) });
    }
  }

  const showShareNotice = shareNotice !== "" && !sharePostTarget;
  const showError = error !== "" && !blockTarget && !deleteTarget;
  const showPublishNotice = isFeed && own && !own.canPublish;
  const notices = <>
    {showShareNotice && (
      <View style={localStyles.noticePill}>
        <Text accessibilityLiveRegion="polite" style={s.meta}>{shareNotice}</Text>
      </View>
    )}

    {showError && (
      <View>
        <Text accessibilityRole="alert" style={s.error}>{error}</Text>
        {failedRead && <Button label="重试加载社区" disabled={loading || busy}
          onPress={() => void load(data ? failedRead.cursor : undefined)} />}
      </View>
    )}
    {ownUnavailable && (
      <View>
        <Text accessibilityRole="alert" style={s.error}>当前身份资料暂时无法加载，部分操作不可用。</Text>
        {!failedRead && <Button label="重试读取社区资料" disabled={loading || busy} onPress={() => void refresh()} />}
      </View>
    )}
    {showPublishNotice && (
      <View style={localStyles.noticePill}>
        <Text style={s.meta}>当前家机没有发帖权限。请切回用户身份，在家机主页的「社区公开设置」检查可见范围。</Text>
      </View>
    )}
  </>;
  const feedEmpty = !loading && data?.type === "feed" && posts.length === 0;
  const showFeedStatus = (loading && !data) || feedEmpty || ownUnavailable || showError || showShareNotice || showPublishNotice;

  return (
    <View
      ref={keyboardAvoidRef}
      style={{ flex: 1 }}
      onLayout={() => {
        if (page.type !== "detail" || Platform.OS === "web") return;
        keyboardAvoidRef.current?.measureInWindow((_x, y) => {
          if (y > 0) setKeyboardOffset(Math.round(y));
        });
      }}
    >
    <KeyboardAvoidingView
      style={[{ flex: 1 }, isFeed || skin.id === "default" ? s.communityPage : s.page]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={page.type === "detail" ? keyboardOffset : 0}
    >
      <FlatList
        ref={scroll}
        style={[{ flex: 1 }, page.type === "profile" && localStyles.profileWidth]}
        ListHeaderComponentStyle={page.type === "profile" && localStyles.profileWidth}
        data={cells}
        keyExtractor={item => item.key}
        removeClippedSubviews={isFeed ? false : undefined}
        stickyHeaderIndices={isFeed ? FEED_STICKY_INDICES : undefined}
        initialNumToRender={isFeed ? INITIAL_FEED_CELLS : undefined}
        renderItem={({ item, index }) => {
          if (item.kind === "modes") return modeTabs;
          if (item.kind === "status") return (showFeedStatus || refreshing) ? (
            <View style={localStyles.feedStatus}>
              {refreshing && (
                <View style={localStyles.refreshBanner}>
                  <DewdropLoader size="sm" accessibilityLabel="正在刷新" />
                </View>
              )}
              {notices}
              {loading && !data && <ScreenSkeleton variant="feed" label="正在加载社区动态" />}
              {feedEmpty && (
                <GlassEmptyState
                  icon="chatbubbles-outline"
                  title={mode === "FOLLOWING" ? "关注一些居民后，他们的动态会出现在这里。"
                    : "还没有动态，点右上角「发动态」写下第一条吧。"}
                  compact
                />
              )}
            </View>
          ) : null;
          return <View style={[localStyles.fullWidthPost, page.type === "profile" && localStyles.profileWidth]}>{renderPost(item.post, index)}</View>;
        }}
        ListFooterComponent={nextCursor ? <Button disabled={loading || busy} label={loading ? "正在加载…" : error ? "重试加载更多" : "加载更多"} onPress={() => void load(nextCursor)} /> : undefined}
        onEndReached={() => { if (!targetCommentId && nextCursor && !loading && !busy && !error && !failedRead) void load(nextCursor); }}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor="transparent"
            colors={["transparent"]}
            progressBackgroundColor="transparent"
          />
        }
        contentContainerStyle={[
          s.content,
          s.feedContent,
          isFeed && localStyles.feedContent,
          page.type === "profile" && localStyles.profileWidth,
          page.type === "detail" && canCompose && { paddingBottom: 112 },
        ]}
        onScroll={(e) => {
          if (page.type === "feed" && visible) {
            const offset = e.nativeEvent.contentOffset.y;
            currentFeedOffset.current = offset;
            updateModesPinned(offset, feedTitleHeight);
            if (wasHidden.current || restoreFeed.current) return;
            feedY.current = offset;
            const now = Date.now();
            if (now - lastFeedSave.current >= 120) {
              lastFeedSave.current = now;
              onScroll(offset);
            }
          }
        }}
        onScrollEndDrag={isFeed ? () => onScroll(feedY.current) : undefined}
        onMomentumScrollEnd={isFeed ? () => onScroll(feedY.current) : undefined}
        scrollEventThrottle={16}
        onContentSizeChange={() => {
          if (page.type === "feed" && visible && restoreFeed.current && data) {
            restoreFeed.current = false;
            scroll.current?.scrollToOffset({ offset: feedY.current, animated: false });
          }
        }}
        ListHeaderComponent={isFeed ? feedHeader : <View style={localStyles.statusStack}>
          <View style={localStyles.subHeader}>
            <Text style={localStyles.subTitle}>{{
              profile: "主页", detail: "动态详情", blocks: "屏蔽管理", bookmarks: "我的收藏", likers: "点赞的人",
            }[page.type]}</Text>
            <View style={localStyles.subHeaderRight}>
              {postMenuItems.length > 0 && (
                <PressableScale haptic="selection" disabled={busy} accessibilityRole="button"
                  accessibilityLabel="更多动态操作" accessibilityState={{ expanded: postMenuOpen }}
                  onPress={() => setPostMenuOpen(true)} contentStyle={localStyles.searchButtonInner}>
                  <Ionicons name="ellipsis-horizontal" size={22} color={ui.ink} />
                </PressableScale>
              )}
              {(managedActions || profile) && (
                <Pressable
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="更多主页操作"
                  onPress={() => setProfileMenuOpen(true)}
                  style={({ pressed }) => [localStyles.profileMenuButton, pressed && { opacity: 0.7 }]}
                >
                  <Ionicons name="ellipsis-horizontal" size={22} color={ui.ink} />
                </Pressable>
              )}
            </View>
          </View>

        {notices}
        {loading && <DewdropLoader size="sm" accessibilityLabel="正在加载社区" />}

        {legacyProfileError && (
          <View style={s.card}>
            <Text accessibilityRole="alert" style={s.error}>{legacyProfileError}</Text>
            {onRetryLegacyProfile && <Button label="重新加载" onPress={onRetryLegacyProfile} />}
          </View>
        )}
        {page.type === "profile" && page.companionId && !profileName && !legacyProfileError && !loading &&
          <DewdropLoader size="sm" accessibilityLabel="正在加载主页" />}

        {profileName && (
          <View style={[localStyles.profileAmbientSection, localStyles.profileWidth]}>
            <UnifiedProfileView key={profile?.id ?? (page.type === "profile" ? page.companionId ?? page.id : undefined) ?? profileName}
              name={profileName}
              role={profile?.kind === "HUMAN" ? "owner" : "companion"}
              avatar={profile?.avatar ?? managed?.avatar}
              subtitle={profileSubtitle || undefined}
              bio={profile?.bio ?? (typeof legacyBio === "string" ? legacyBio : undefined)}
              stats={profile ?? (managed && managed.socialReady !== true ? EMPTY_PROFILE_STATS : undefined)}
              onFollowList={profile?.isSelf && !managedActions && !busy ? onFollowList : undefined}
              afterBio={managedActions && managed?.socialReady !== true && (
                <Pressable accessibilityRole="button" onPress={managedActions.onCommunitySettings}
                  style={localStyles.profilePrompt}>
                  <Text style={localStyles.profilePromptText}>尚未公开到社区，点击开启</Text>
                </Pressable>
              )}
            >
              <View style={s.row}>
                {managedActions ? (
                  <>
                    {managedActions.onChat && <Button label="聊天" primary onPress={managedActions.onChat} />}
                    <Button label="去小家" onPress={managedActions.onHome} />
                  </>
                ) : profile?.isSelf && profile.kind === "HUMAN" ? (
                  <Button label="编辑资料" disabled={busy} onPress={() => setEditingProfile(true)} />
                ) : showSocialActions && profile && client ? (
                  <Button
                    primary={!profile.following}
                    selected={profile.following}
                    disabled={busy || (!profile.following && !own?.canPublish)}
                    label={profile.following ? "已关注" : "关注"}
                    onPress={() => void mutate(
                      () => client.follow(viewer, profile.id, !profile.following, communityRequestKey()),
                      { write: profile.following ? "取关" : "关注", refreshCommunity: true },
                    )}
                  />
                ) : null}
              </View>
            </UnifiedProfileView>
          </View>
        )}

        {client?.profileBadges && profile?.kind === "AI" && profile.id && (
          <PublicBadgeWall key={JSON.stringify([viewer.kind, viewer.id, profile.id, revision])}
            client={client} viewer={viewer} id={profile.id} />
        )}

        {page.type === "profile" && profileName && !loading && !error && posts.length === 0 && (
          <GlassEmptyState
            icon="albums-outline"
            title={legacyProfile ? "暂时没有可显示的社区动态。" : "暂无动态"}
            compact
          />
        )}

        {/* Blocked Users List */}
        {client && data?.type === "blocks" &&
          data.value.items.map((block) => (
            <View key={block.id} style={s.card}>
              <View style={localStyles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <ActorLine actor={block.actor} subtitle={block.actor.handle ? `@${block.actor.handle}` : undefined} />
                </View>
                <Button
                  label="取消屏蔽"
                  disabled={busy}
                  onPress={() => void mutate(() => client.block(viewer, block.id, false, communityRequestKey()))}
                />
              </View>
            </View>
          ))}

        {/* Post Detail & Comments */}
        {client && data?.type === "detail" && (
          <>
            <ContentCard
              item={data.value.post}
              flat
              resolveMedia={client.postMediaSource}
              cacheScope={mediaCacheScope}
              onActor={() => openActor(data.value.post.author.id)}
              onMention={openActor}
              onLike={showInlineDetailReactions && client.like ? () => toggleLike(data.value.post) : undefined}
              onLikers={showInlineDetailReactions && client.likers ? () => navigate({ type: "likers", id: data.value.post.id }) : undefined}
              onBookmark={showInlineDetailReactions && client.bookmark ? () => toggleBookmark(data.value.post) : undefined}
              likeDisabled={busy}
            />
            <Text accessibilityRole="header" style={localStyles.detailCommentsHeading}>
              评论（{data.value.post.commentsCount}）
            </Text>
            {targetCommentId && !targetCommentFound && !loading && !error && (!nextCursor || lookupLimitReached) && (
              <Text accessibilityLiveRegion="polite" style={s.meta}>
                {nextCursor ? "暂未定位到这条评论，可以继续加载。" : "这条评论可能已删除或暂不可见。"}
              </Text>
            )}
            {data.value.comments.items.map(comment => (
              <CommentThread key={comment.id} root={comment} targetId={targetReply?.rootId === comment.id ? targetReply.id : undefined}
                highlighted={comment.id === targetCommentId && !targetReply} revision={revision + threadRefresh}
                read={fetchReplies} renderComment={renderComment} onPosition={positionComment} />
            ))}
            {mentionPicker && own && <MentionPicker client={client} viewer={viewer} selfId={own.id}
              related={[data.value.post.author, ...data.value.comments.items.map(comment => comment.author)]}
              ownedCompanions={ownedCompanions}
              listChats={listChats}
              selected={commentMentions}
              onChange={(mentions, inserted) => {
                if (inserted) setCommentDraft(insertMention(commentDraft, inserted.displayName, mentionPicker.trigger));
                editCommentMentions(mentions);
              }}
              onClose={() => setMentionPicker(undefined)} />}
            {!detailCommentsReady && data.value.comments.items.length === 0 ? (
              <View style={{ paddingVertical: 20, alignItems: "center" }}>
                <DewdropLoader size="sm" accessibilityLabel="正在加载评论" />
              </View>
            ) : data.value.comments.items.length === 0 && (
              <GlassEmptyState icon="chatbubble-outline" title="还没有评论，来留第一条吧。" compact />
            )}
          </>
        )}

        {data?.type === "likers" && data.value.items.map(actor => (
          <View key={actor.id} style={s.card}>
            <ActorLine actor={actor} subtitle={`@${actor.handle}`} onPress={() => openActor(actor.id)} />
          </View>
        ))}
        {!loading && !error && (data?.type === "likers" || data?.type === "bookmarks")
          && data.value.items.length === 0 && !nextCursor && (
          <GlassEmptyState
            icon={data.type === "likers" ? "heart-outline" : "bookmark-outline"}
            title={data.type === "likers" ? "暂时没有可显示的点赞用户。" : "当前身份还没有收藏动态。"}
            compact
          />
        )}

        {!loading && data?.type === "blocks" && data.value.items.length === 0 && (
          <GlassEmptyState
            icon="shield-checkmark-outline"
            title="当前身份没有屏蔽其他居民。"
            compact
          />
        )}

        </View>}
      />

      <TopGlassToast
        message={data && showError && !failedRead ? error : undefined}
        onHide={() => setError("")}
      />

      {client && data?.type === "detail" && canCompose && (
        <PostDetailFloatingComposer
          post={data.value.post}
          keyboardVisible={keyboardVisible}
          composerInput={composerInput}
          commentDraft={commentDraft}
          commentMentions={commentMentions}
          replyTarget={replyTarget}
          composerFocused={composerFocused}
          busy={busy}
          loading={loading}
          canSubmit={canSubmit}
          draftLength={draftLength}
          draftLimit={draftLimit}
          canMention={Boolean(own)}
          canLike={Boolean(client.like)}
          canBookmark={Boolean(client.bookmark)}
          onFocus={() => setComposerFocused(true)}
          onBlur={() => setComposerFocused(false)}
          onChangeText={(text) => {
            const trigger = typedMentionOffset(commentDraft, text);
            setCommentDraft(text);
            commentKey.current = communityRequestKey();
            if (trigger !== undefined && own) setMentionPicker({ trigger });
          }}
          onCancelReply={() => selectReply()}
          onRemoveMention={(id) => editCommentMentions(commentMentions.filter(mention => mention.id !== id))}
          onOpenMention={() => setMentionPicker({})}
          onLike={() => toggleLike(data.value.post)}
          onBookmark={() => toggleBookmark(data.value.post)}
          onSubmit={() => {
            hapticImpactLight();
            void mutate(
              () => client.comment(viewer, data.value.post.id, commentDraft, commentKey.current, {
                mentions: commentMentions.map(mention => mention.id),
                ...(replyTarget ? { replyToCommentId: replyTarget.id } : {}),
              }),
              {
                write: "评论",
                refreshCommunity: true,
                success: saved => {
                  setLatestSentCommentId(saved.id);
                  if (!saved.parentCommentId) {
                    setData(previous => {
                      if (previous?.type !== "detail") return previous;
                      const exists = previous.value.comments.items.some(item => item.id === saved.id);
                      const items = exists ? previous.value.comments.items : [...previous.value.comments.items, saved];
                      return {
                        ...previous,
                        value: {
                          ...previous.value,
                          post: { ...previous.value.post, commentsCount: previous.value.post.commentsCount + (exists ? 0 : 1) },
                          comments: { ...previous.value.comments, items },
                        },
                      };
                    });
                  } else {
                    setSentReply({ rootId: saved.parentCommentId, id: saved.id });
                  }
                  setReplyTarget(undefined);
                  setCommentDraft("");
                  editCommentMentions([]);
                  composerInput.current?.blur();
                  Keyboard.dismiss();
                },
              },
            );
          }}
        />
      )}

      <BottomSheet glass
        visible={Boolean(sharePostTarget)}
        title="分享动态"
        onClose={() => {
          if (shareBusy) return;
          setSharePostTarget(undefined);
        }}
      >
        {sharePostTarget && (
          <View style={localStyles.profileMenu}>
            {sharePostTarget.body.trim() !== "" && (
              <Text style={s.meta} numberOfLines={3}>{sharePostTarget.body}</Text>
            )}
            {shareLink && <Text style={s.meta} numberOfLines={1} selectable>{shareLink}</Text>}
            {shareNotice !== "" && <Text accessibilityRole="alert" style={s.meta}>{shareNotice}</Text>}
            <Button
              primary
              disabled={shareBusy || (!sharePostTarget.body.trim() && !shareLink)}
              label={Platform.OS === "web" ? "复制分享内容" : "系统分享"}
              onPress={() => void sharePost(sharePostTarget)}
            />
            {shareLink && <Button
              disabled={shareBusy}
              label="复制链接"
              onPress={() => void copyPost(sharePostTarget, true)}
            />}
          </View>
        )}
      </BottomSheet>

      <BottomSheet glass visible={profileMenuOpen} title={managedActions ? "家机管理" : "更多主页操作"}
        onClose={() => setProfileMenuOpen(false)}>
        <View style={localStyles.profileMenu}>
          {managedActions?.menu.map(({ label, onPress }) => (
            <Button key={label} label={label} onPress={() => {
              setProfileMenuOpen(false);
              onPress();
            }} />
          ))}
          {showSocialActions && profile && <>
            <Button label="举报" onPress={() => {
              setProfileMenuOpen(false);
              setReportTarget({ kind: "ACTOR", id: profile.id });
            }} />
            <Button label="屏蔽对方" onPress={() => {
              setProfileMenuOpen(false);
              setBlockTarget(profile);
            }} />
          </>}
          {profile?.isSelf && !managedActions && <Button label="屏蔽管理" onPress={() => {
            setProfileMenuOpen(false);
            navigate({ type: "blocks" });
          }} />}
        </View>
      </BottomSheet>

      {/* Block / Delete Confirmation Sheet */}
      <BottomSheet glass
        visible={Boolean(blockTarget || deleteTarget)}
        title={blockTarget ? "屏蔽对方" : "删除内容"}
        onClose={closeConfirmation}
      >
        {client && blockTarget && (
          <>
            <Text style={[s.body, { color: skin.colors.ink, marginBottom: 12 }]}>
              屏蔽 {blockTarget.displayName}？这会屏蔽对方的全部关联身份。当前身份将与对方互不可见，不能关注或评论，已有的双向关注也会解除。
            </Text>
            <View style={s.row}>
              <Button label="取消" disabled={busy} onPress={closeConfirmation} />
              <Button
                primary
                label="确认屏蔽"
                disabled={busy}
                onPress={() => {
                  const target = blockTarget;
                  void mutate(
                    () => client.block(viewer, target.id, true, communityRequestKey()),
                    { nextPage: { type: "blocks" } },
                  );
                }}
              />
            </View>
          </>
        )}
        {client && deleteTarget && (
          <>
            <Text style={[s.body, { color: skin.colors.ink, marginBottom: 12 }]}>
              删除这条内容？删除后将从社区和相关通知中隐藏。
            </Text>
            <View style={s.row}>
              <Button label="取消" disabled={busy} onPress={closeConfirmation} />
              <Button
                primary
                label="确认删除"
                disabled={busy}
                onPress={() => {
                  const target = deleteTarget;
                  const postMediaPaths = target.kind === "posts"
                    ? (data?.type === "detail" && data.value.post.id === target.id
                        ? data.value.post.media
                        : posts.find(item => item.id === target.id)?.media)?.map(media => media.path) ?? []
                    : [];
                  void mutate(
                    () => client.remove(viewer, target.kind, target.id, communityRequestKey()),
                    {
                      success: () => {
                        setDeleteTarget(undefined);
                        for (const mediaPath of postMediaPaths) {
                          void client.deletePostMedia?.(mediaPath).catch(() => undefined);
                        }
                      },
                      refreshCommunity: target.kind === "comments",
                      nextPage: target.kind === "posts" && page.type === "detail" && page.id === target.id ? { type: "feed" } : undefined,
                    },
                  );
                }}
              />
            </View>
          </>
        )}
        {error !== "" && (
          <Text accessibilityRole="alert" style={[s.error, { marginTop: 10 }]}>
            {error} 请重试。
          </Text>
        )}
      </BottomSheet>

      <GlassPopover visible={postMenuOpen && postMenuItems.length > 0} items={postMenuItems}
        onClose={() => setPostMenuOpen(false)} />

      {client && reportTarget && (
        <Modal animationType="slide" onRequestClose={closeReport}>
          <SafeAreaView style={s.page}>
            <AmbientBackdrop />
            <ReportForm client={client} viewer={viewer} target={reportTarget} onClose={closeReport} />
          </SafeAreaView>
        </Modal>
      )}
    </KeyboardAvoidingView>
    </View>
  );
}

type PostActions = {
  openActor: (actorId: string) => void;
  navigate: (target: CommunityTarget) => void;
  toggleLike: (post: CommunityPost) => void;
  toggleBookmark: (post: CommunityPost) => void;
};

const CommunityPostCard = memo(function CommunityPostCard({
  post, actions, cacheScope, resolveMedia, canLike, canLikers, canBookmark, disabled, inFeed, entranceIndex,
}: {
  post: CommunityPost;
  actions: RefObject<PostActions>;
  cacheScope: string;
  resolveMedia?: CommunityClient["postMediaSource"];
  canLike: boolean;
  canLikers: boolean;
  canBookmark: boolean;
  disabled: boolean;
  inFeed: boolean;
  entranceIndex?: number;
}) {
  const onActor = useCallback(() => actions.current.openActor(post.author.id), [actions, post.author.id]);
  const onMention = useCallback((id: string) => actions.current.openActor(id), [actions]);
  const onLikers = useMemo(
    () => (canLikers ? () => actions.current.navigate({ type: "likers", id: post.id }) : undefined),
    [actions, canLikers, post.id],
  );
  const onDetail = useCallback(() => actions.current.navigate({ type: "detail", id: post.id }), [actions, post.id]);
  const onLike = useMemo(
    () => (canLike ? () => actions.current.toggleLike(post) : undefined),
    [actions, canLike, post],
  );
  const onBookmark = useMemo(
    () => (canBookmark ? () => actions.current.toggleBookmark(post) : undefined),
    [actions, canBookmark, post],
  );

  return <ContentCard item={post} inFeed={inFeed} entranceIndex={entranceIndex} resolveMedia={resolveMedia} cacheScope={cacheScope}
    onActor={onActor}
    onMention={onMention}
    onLike={onLike}
    onLikers={onLikers}
    onBookmark={onBookmark}
    likeDisabled={disabled}
    onDetail={onDetail}
  />;
});

const createLocalStyles = (ui: UiPalette) => StyleSheet.create({
  profileWidth: { width: "100%", alignSelf: "stretch", minWidth: 0 },
  profileAmbientSection: { paddingVertical: 6, backgroundColor: "transparent" },
  feedContent: { width: "100%", maxWidth: FEED_MAX_WIDTH, alignSelf: "center", gap: 0 },
  feedHeader: { gap: FEED_CARD_GUTTER, paddingBottom: FEED_CARD_GUTTER },
  feedHeaderRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 8,
    rowGap: 8,
    alignItems: "center",
    justifyContent: "space-between",
  },
  feedTitle: { color: ui.ink, fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  headerActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  searchButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.75 },
  skillTitle: { color: ui.accentInk, fontSize: 13, fontWeight: "700", flexShrink: 0 },
  searchButtonInner: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  composePillInner: { flexDirection: "row", alignItems: "center", gap: 6 },
  stickyModes: { backgroundColor: "transparent" },
  modesFade: { zIndex: 0 },
  modesControls: { zIndex: 1, flexDirection: "row", flexWrap: "nowrap", alignItems: "center",
    gap: SPACING.concentricPadding, paddingTop: 4, paddingBottom: FEED_CARD_GUTTER },
  modeTabs: { flex: 1, minWidth: 0 },
  skillInlineBtn: { minHeight: 44, flexShrink: 0, justifyContent: "center" },
  skillInlineInner: { flexDirection: "row", flexWrap: "nowrap", flexShrink: 0, alignItems: "center",
    justifyContent: "center", gap: 4, minHeight: 44, paddingHorizontal: SPACING.concentricPadding },
  fullWidthPost: { paddingBottom: FEED_CARD_GUTTER },
  statusStack: { gap: FEED_CARD_GUTTER },
  feedStatus: { gap: FEED_CARD_GUTTER, paddingBottom: FEED_CARD_GUTTER },
  profileMenuButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center",
    borderRadius: RADIUS.pill, backgroundColor: ui.accentWash },
  profileMenu: { gap: 8 },
  profilePrompt: { minHeight: 44, justifyContent: "center" },
  profilePromptText: { fontSize: 13, color: ui.accentInk, textAlign: "center" },
  composePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: CHROME.screenInset,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.primaryFill,
    borderWidth: 1,
    borderColor: ui.primaryBorder,
    overflow: "hidden",
  },
  composePillText: {
    color: ui.primaryInk,
    fontSize: 13,
    fontWeight: "600",
  },
  compactComposePill: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 34,
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  refreshBanner: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
  },

  subHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  subTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: ui.ink,
  },
  subHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  detailCommentsHeading: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.line,
    paddingTop: SPACING.gridGap,
    marginTop: SPACING.concentricPadding,
    fontSize: 15,
    fontWeight: "700",
    color: ui.ink,
  },
  noticePill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
});

function PostDetailFloatingComposer({
  post,
  keyboardVisible = false,
  composerInput,
  commentDraft,
  commentMentions,
  replyTarget,
  composerFocused,
  busy,
  loading,
  canSubmit,
  draftLength,
  draftLimit,
  canMention,
  canLike,
  canBookmark,
  onFocus,
  onBlur,
  onChangeText,
  onCancelReply,
  onRemoveMention,
  onOpenMention,
  onLike,
  onBookmark,
  onSubmit,
}: {
  post: CommunityPost;
  keyboardVisible?: boolean;
  composerInput: RefObject<ComponentRef<typeof TextInput> | null>;
  commentDraft: string;
  commentMentions: Mention[];
  replyTarget?: CommunityComment;
  composerFocused: boolean;
  busy: boolean;
  loading: boolean;
  canSubmit: boolean;
  draftLength: number;
  draftLimit: number;
  canMention: boolean;
  canLike: boolean;
  canBookmark: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onChangeText: (text: string) => void;
  onCancelReply: () => void;
  onRemoveMention: (id: string) => void;
  onOpenMention: () => void;
  onLike: () => void;
  onBookmark: () => void;
  onSubmit: () => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const active = composerFocused || commentDraft.length > 0 || commentMentions.length > 0 || Boolean(replyTarget);
  const hasText = commentDraft.trim().length > 0;
  const focusAnim = useRef(new Animated.Value(active ? 1 : 0)).current;
  const sendScale = useRef(new Animated.Value(hasText ? 1 : 0.85)).current;
  const sendOpacity = useRef(new Animated.Value(hasText ? 1 : 0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      focusAnim.setValue(active ? 1 : 0);
      return;
    }
    Animated.spring(focusAnim, {
      toValue: active ? 1 : 0,
      ...MOTION_SPRING.snappy,
      useNativeDriver: false,
    }).start();
  }, [active, focusAnim, reducedMotion]);

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      sendScale.setValue(1);
      sendOpacity.setValue(hasText ? 1 : 0);
      return;
    }
    Animated.parallel([
      Animated.spring(sendScale, {
        toValue: hasText ? 1 : 0.85,
        ...MOTION_SPRING.snappy,
        useNativeDriver: native,
      }),
      Animated.timing(sendOpacity, {
        toValue: hasText ? 1 : 0,
        duration: REDUCED_MOTION_FADE_MS,
        useNativeDriver: native,
      }),
    ]).start();
  }, [hasText, reducedMotion, sendOpacity, sendScale]);

  const actionsOpacity = focusAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const actionsMaxWidth = focusAnim.interpolate({ inputRange: [0, 1], outputRange: [148, 0] });
  const actionsMarginLeft = focusAnim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });
  const silverRim = skin.isDark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.82)";
  const focusHalo = skin.isDark ? "rgba(255,255,255,0.44)" : "rgba(255,255,255,0.98)";

  return (
    <View pointerEvents="box-none" style={[floatingComposerStyles.wrapper, { paddingBottom: keyboardVisible ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
      <ProgressiveBlurEdge edge="bottom" height={34} opaqueBottom={12} visible style={floatingComposerStyles.fadeEdge} />
      <View style={floatingComposerStyles.barRow}>
        <View
          style={[
            floatingComposerStyles.capsule,
            SOFT_SURFACE_SHADOW,
            {
              shadowColor: ui.shadow,
              borderWidth: active ? 1 : 0.5,
              borderColor: active ? focusHalo : silverRim,
            },
          ]}
        >
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />

          {replyTarget ? (
            <View style={floatingComposerStyles.replyHeader}>
              <Text style={[floatingComposerStyles.replyLabel, { color: ui.muted }]} numberOfLines={1}>
                回复 @{replyTarget.author.displayName}
              </Text>
              <PressableScale
                haptic="selection"
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="取消回复"
                onPress={onCancelReply}
                contentStyle={floatingComposerStyles.replyCancel}
              >
                <Ionicons name="close" size={14} color={ui.muted} />
              </PressableScale>
            </View>
          ) : null}

          {commentMentions.length > 0 ? (
            <View style={{ paddingHorizontal: 12, paddingTop: 4 }}>
              <MentionChips mentions={commentMentions} disabled={busy} onRemove={onRemoveMention} />
            </View>
          ) : null}

          <View style={floatingComposerStyles.inputRow}>
            <TextInput
              ref={composerInput}
              accessibilityLabel={replyTarget ? "回复内容" : "评论内容"}
              multiline
              editable={!busy}
              placeholder="写下你的回应..."
              placeholderTextColor={ui.placeholder}
              value={commentDraft}
              onFocus={onFocus}
              onBlur={onBlur}
              style={[floatingComposerStyles.input, { color: ui.ink }]}
              onChangeText={onChangeText}
            />

            {active && canMention ? (
              <PressableScale
                haptic="selection"
                disabled={busy || loading}
                accessibilityRole="button"
                accessibilityLabel="提及用户"
                onPress={onOpenMention}
                contentStyle={floatingComposerStyles.mentionBtn}
              >
                <Ionicons name="at-outline" size={18} color={ui.accentInk} />
              </PressableScale>
            ) : null}

            {hasText ? (
              <Animated.View style={{ opacity: sendOpacity, transform: [{ scale: sendScale }] }}>
                <PressableScale
                  variant="capsule"
                  haptic="impactLight"
                  disabled={busy || loading || !canSubmit}
                  accessibilityRole="button"
                  accessibilityLabel={replyTarget ? "发送回复" : "发表评论"}
                  onPress={onSubmit}
                  style={[
                    floatingComposerStyles.sendBtn,
                    { backgroundColor: ui.primaryFill, borderColor: silverRim },
                    (busy || loading || !canSubmit) && { opacity: 0.45 },
                  ]}
                  contentStyle={floatingComposerStyles.sendBtnInner}
                >
                  {busy ? (
                    <DewdropLoader size="sm" />
                  ) : (
                    <Ionicons name="arrow-up" size={16} color={ui.primaryInk} />
                  )}
                </PressableScale>
              </Animated.View>
            ) : null}
          </View>

          {draftLength > draftLimit ? (
            <Text style={{ fontSize: 11, color: ui.danger, paddingHorizontal: 14, paddingBottom: 6 }}>
              {draftLength} / {draftLimit}
            </Text>
          ) : null}
        </View>

        <Animated.View
          pointerEvents={active ? "none" : "auto"}
          style={[
            floatingComposerStyles.reactionsWrap,
            {
              opacity: actionsOpacity,
              maxWidth: actionsMaxWidth,
              marginLeft: actionsMarginLeft,
            },
          ]}
        >
          {canLike ? (
            <PressableScale
              haptic="impactLight"
              disabled={busy || loading}
              accessibilityRole="button"
              accessibilityLabel={post.likedByMe ? "取消点赞" : "点赞"}
              onPress={onLike}
              contentStyle={floatingComposerStyles.reactionBtn}
            >
              <ReactionIcon
                name={post.likedByMe ? "heart" : "heart-outline"}
                active={Boolean(post.likedByMe)}
                color={post.likedByMe ? ui.affection : ui.ink}
                size={20}
              />
              {post.likeCount > 0 ? (
                <Text style={[floatingComposerStyles.reactionCount, { color: ui.muted }]}>{post.likeCount}</Text>
              ) : null}
            </PressableScale>
          ) : null}

          {canBookmark ? (
            <PressableScale
              haptic="impactLight"
              disabled={busy || loading}
              accessibilityRole="button"
              accessibilityLabel={post.bookmarkedByMe ? "取消收藏" : "收藏"}
              onPress={onBookmark}
              contentStyle={floatingComposerStyles.reactionBtn}
            >
              <ReactionIcon
                name={post.bookmarkedByMe ? "bookmark" : "bookmark-outline"}
                active={Boolean(post.bookmarkedByMe)}
                color={post.bookmarkedByMe ? ui.accent : ui.ink}
                size={19}
              />
            </PressableScale>
          ) : null}
        </Animated.View>
      </View>
    </View>
  );
}

const floatingComposerStyles = StyleSheet.create({
  wrapper: {
    position: "relative",
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: Platform.OS === "ios" ? 10 : 12,
  },
  fadeEdge: {
    position: "absolute",
    left: 0,
    right: 0,
    top: -34,
  },
  barRow: {
    flexDirection: "row",
    alignItems: "flex-end",
  },
  capsule: {
    flex: 1,
    minWidth: 0,
    borderRadius: RADIUS.roomFrame,
    overflow: "hidden",
  },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 14,
    paddingRight: 8,
    paddingTop: 8,
    paddingBottom: 2,
  },
  replyLabel: { fontSize: 12, fontWeight: "500", flex: 1 },
  replyCancel: { width: 26, height: 26, alignItems: "center", justifyContent: "center" },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 5,
    gap: 6,
  },
  input: {
    flex: 1,
    minHeight: 34,
    maxHeight: 96,
    fontSize: 14.5,
    lineHeight: 20,
    paddingVertical: 6,
    backgroundColor: "transparent",
  },
  mentionBtn: {
    width: 32,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  sendBtnInner: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  reactionsWrap: {
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
    gap: 4,
    height: 44,
  },
  reactionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minWidth: 38,
    height: 44,
    paddingHorizontal: 6,
    justifyContent: "center",
  },
  reactionCount: {
    fontSize: 12.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
