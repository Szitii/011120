import type { CommunityActor } from "../../../contracts/community";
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
  getStablePostRenderKey,
  isOptimisticPostPending,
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
  CommunityLike,
  ReportTarget,
  CommunityPage,
  CommunityFeedMode,
} from "../../../contracts/community.ts";
import { ApiProblemError, commentLikeErrorMessage, communityWriteMessage, safeClientMessage, type CommunityWriteAction } from "../adapters/real-api.ts";
import { type FollowDirection } from "./CommunityFollowList.tsx";
import { communityRequestKey, type CommunityClient } from "./client.ts";
import type { CommunityTarget } from "../state/navigation";
import { CommentThread } from "./CommentThread";
import { findSharedCommentRoot } from "./shared-comment";
import { CommunityRequestScope } from "./request-scope.ts";
import { ActorLine, CommunityButton as Button, ContentCard, communityIdentityLabel, ReactionIcon, useCommunityStyles } from "./components.tsx";
import { MentionChips, MentionPicker, type Mention } from "./MentionPicker";
import { insertMention, typedMentionOffset } from "./mention-text";
import { ProfileContentHeader } from "../components/ProfileContentHeader";
import { UnifiedProfileView, type ProfileAction } from "../components/UnifiedProfileView";
import { ReportForm } from "./ReportForm.tsx";
import { BottomSheet } from "../components/BottomSheet.tsx";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { WellTextInput } from "../components/NeumorphicWell";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import type { GlassPopoverItem } from "../components/GlassPopover";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { CommunityShareSheet } from "./CommunityShareSheet";
import type { CommunityShare, CommunityShareTarget } from "./share-message";
import type { ChatClient } from "../chat/client";
import { PressableScale } from "../components/PressableScale";
import { useSkin } from "../theme/SkinProvider";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticImpactMedium, hapticSelection } from "../utils/haptics";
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

type FeedTab = "RECOMMENDED" | "FOLLOWING";
const EMPTY_PROFILE_STATS = { postsCount: 0, followersCount: 0, followingCount: 0 };
const EMPTY_OWNED_COMPANIONS: OwnerCompanionSummary[] = [];
const EMPTY_POSTS: CommunityPost[] = [];
const FEED_MODES: readonly { key: FeedTab; label: string }[] = [
  { key: "RECOMMENDED", label: "推荐" }, { key: "FOLLOWING", label: "关注" },
];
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
  onTopicPress,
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
  shareChatClient,
  onMessagePerson,
  onShareToPerson,
  groupSendEnabled = false,
  getManagedActions,
  onEditHumanProfile,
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
  onTopicPress?: (topic: string) => void;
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
  shareChatClient?: ChatClient;
  onMessagePerson?: (person: CommunityActor) => void;
  onShareToPerson?: (share: CommunityShareTarget) => void;
  groupSendEnabled?: boolean;
  getManagedActions?: (companion: OwnerCompanionSummary) => ManagedProfileActions;
  onEditHumanProfile?: () => void;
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
  const [commentLikeState, setCommentLikeState] = useState<Record<string, CommunityLike>>({});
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
  const [resolvedComment, setResolvedComment] = useState<{ id: string; rootId?: string }>();
  const [latestSentCommentId, setLatestSentCommentId] = useState<string>();
  const composerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const composerY = useRef(0);
  const [commentMentions, setCommentMentions] = useState<Mention[]>([]);
  const [mentionPicker, setMentionPicker] = useState<{ trigger?: number }>();
  const commentKey = useRef(communityRequestKey());

  const [deleteTarget, setDeleteTarget] = useState<{ kind: "posts" | "comments"; id: string }>();
  const [shareTarget, setShareTarget] = useState<CommunityShare>();
  const [commentActions, setCommentActions] = useState<CommunityComment>();
  const afterActionSheet = useRef<{ kind: "comment" | "post"; run: () => void } | undefined>(undefined);
  const [shareNotice, setShareNotice] = useState("");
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
        const topic = page.type === "topic" ? page.topic : undefined;
        const apiMode: CommunityFeedMode = topic || mode === "RECOMMENDED" ? "LATEST" : mode;
        const readFeed = (cursor?: string) => client.feed(viewer, { mode: apiMode, filter: "ALL", cursor, topic });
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
          const prepended = !cursor && page.type === "feed" ? getPrependedFeedPosts(viewer) : [];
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
    if (page.type !== "feed") return;
    const currentViewerKey = `${viewer.kind}:${viewer.id}`;
    return subscribePrependedPosts((viewerKey, event) => {
      if (viewerKey !== currentViewerKey) return;
      setData(previous => {
        if (previous?.type !== "feed") return previous;
        if (event.type === "prepend") {
          const merged = [event.post, ...previous.value.items.filter(item => item.id !== event.post.id)];
          return { ...previous, value: { ...previous.value, items: merged } };
        }
        if (event.type === "replace") {
          const hasTemp = previous.value.items.some(item => item.id === event.tempId);
          const items = hasTemp
            ? previous.value.items.map(item => (item.id === event.tempId ? event.post : item))
            : [event.post, ...previous.value.items.filter(item => item.id !== event.post.id)];
          return { ...previous, value: { ...previous.value, items } };
        }
        return {
          ...previous,
          value: { ...previous.value, items: previous.value.items.filter(item => item.id !== event.tempId) },
        };
      });
    });
  }, [page.type, viewer.kind, viewer.id]);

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
    const inFlight = reactionInflight.current;
    setCommentLikeState(state => Object.fromEntries(Object.entries(state).filter(([key]) => inFlight.has(key))));
    refreshThreads(value => value + 1);
    try { await load(); } finally { if (active.current) setRefreshing(false); }
  }

  function remove(kind: "posts" | "comments", id: string) {
    if (busyRef.current) return;
    setDeleteTarget({ kind, id });
  }

  const isTopic = page.type === "topic";
  const isFeed = page.type === "feed" || isTopic;
  const rawPosts = data?.type === "feed" || data?.type === "profile" || data?.type === "bookmarks" ? data.value.items : EMPTY_POSTS;
  const posts = useMemo(
    () => (!isTopic && isFeed && mode === "RECOMMENDED" ? sortRecommendedPosts(rawPosts) : rawPosts),
    [isFeed, isTopic, mode, rawPosts],
  );
  const cells = useMemo(() => buildCommunityCells(posts, isFeed), [posts, isFeed]);
  const pageCursor = data?.type === "detail" ? data.value.comments.nextCursor : data?.value.nextCursor;
  const nextCursor = data?.type === "detail" && pageCursor && commentCursors.current.has(pageCursor)
    ? undefined : pageCursor;
  const notificationTargetCommentId = page.type === "detail" ? page.commentId : undefined;
  const suppliedRoot = page.type === "detail" ? page.parentCommentId : undefined;
  const resolvedRoot = resolvedComment?.id === notificationTargetCommentId ? resolvedComment?.rootId : undefined;
  const rootId = suppliedRoot ?? resolvedRoot;
  const targetReply = sentReply ?? (rootId && notificationTargetCommentId
    ? { rootId, id: notificationTargetCommentId } : undefined);
  const targetCommentId = targetReply?.rootId ?? notificationTargetCommentId;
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

  const loadedRoots = data?.type === "detail" ? data.value.comments.items : undefined;
  const locateNested = Boolean(notificationTargetCommentId && !suppliedRoot && !targetCommentFound && fetchReplies
    && loadedRoots && !loading && !error && (!nextCursor || lookupLimitReached));
  useEffect(() => {
    if (!locateNested || !notificationTargetCommentId || !loadedRoots || !fetchReplies) return;
    let current = true;
    const id = notificationTargetCommentId;
    void findSharedCommentRoot(loadedRoots, id, fetchReplies, () => current).then(rootId => {
      if (current) setResolvedComment({ id, rootId });
    });
    return () => { current = false; };
  }, [locateNested, notificationTargetCommentId, loadedRoots, fetchReplies]);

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

  async function toggleCommentLike(comment: CommunityComment) {
    if (!client?.commentLike || refreshing) return;
    const key = `comment-like:${viewer.kind}:${viewer.id}:${comment.id}`;
    if (reactionInflight.current.has(key)) return;
    reactionInflight.current.add(key);
    const previous = commentLikeState[key];
    const current = previous ?? { liked: comment.likedByMe === true, likeCount: comment.likeCount ?? 0 };
    const liked = !current.liked;
    setCommentLikeState(state => ({
      ...state,
      [key]: { liked, likeCount: Math.max(0, current.likeCount + (liked ? 1 : -1)) },
    }));
    try {
      const result = await client.commentLike(viewer, comment.id, liked);
      if (active.current) setCommentLikeState(state => ({ ...state, [key]: result }));
    } catch (error) {
      if (!active.current) return;
      setCommentLikeState(state => {
        if (previous) return { ...state, [key]: previous };
        const next = { ...state };
        delete next[key];
        return next;
      });
      setShareNotice(commentLikeErrorMessage(error));
    } finally {
      reactionInflight.current.delete(key);
    }
  }

  function renderComment(comment: CommunityComment, highlighted: boolean) {
    const likeKey = `comment-like:${viewer.kind}:${viewer.id}:${comment.id}`;
    const likeInfo = commentLikeState[likeKey];
    return <ContentCard item={comment} flat
      animateEntrance={comment.id === latestSentCommentId}
      onActor={() => openActor(comment.author.id)}
      onMention={openActor} highlighted={highlighted}
      commentLiked={likeInfo?.liked ?? comment.likedByMe}
      commentLikeCount={likeInfo?.likeCount ?? comment.likeCount}
      onCommentLike={client?.commentLike ? () => void toggleCommentLike(comment) : undefined}
      onReply={canCompose && !busy ? () => selectReply(comment) : undefined}
      onCommentActions={() => {
        if (busy) return;
        hapticImpactMedium();
        Keyboard.dismiss();
        setCommentActions(comment);
      }} />;
  }
  const profile = data?.type === "profile" ? data.profile : undefined;
  const managed = ownedCompanion ?? (profile?.kind === "AI" && profile.handle
    ? ownedCompanions?.find(item => item.handle === profile.handle)
    : undefined);
  const managedActions = managed && getManagedActions?.(managed);
  const showSocialActions = Boolean(profile && !profile.isSelf && !managedActions);
  const profileName = profile?.displayName ?? managed?.displayName ?? legacyProfile?.displayName;
  const profileHandle = profile?.handle ?? managed?.handle ?? legacyProfile?.handle;
  const profileSubtitle = communityIdentityLabel(profile?.kind ?? (managed || legacyProfile ? "AI" : undefined));
  const legacyBio = legacyProfile?.publicProfile.bio;

  const messageAction = onMessagePerson && profile?.kind === "HUMAN" && !profile.isSelf
    ? { label: "发私信", onPress: () => onMessagePerson(profile) } : undefined;
  const homeAction = managedActions && { label: "去小家", onPress: managedActions.onHome };
  let primaryProfileAction: ProfileAction | undefined;
  if (managedActions?.onChat) {
    primaryProfileAction = { label: "聊天", onPress: managedActions.onChat };
  } else if (homeAction) {
    primaryProfileAction = homeAction;
  } else if (profile?.isSelf && profile.kind === "HUMAN" && onEditHumanProfile) {
    primaryProfileAction = { label: "编辑资料", onPress: onEditHumanProfile, disabled: busy };
  } else if (showSocialActions && profile && client) {
    primaryProfileAction = {
      label: profile.following ? "已关注" : "关注",
      selected: profile.following,
      disabled: busy || (!profile.following && !own?.canPublish),
      onPress: () => void mutate(
        () => client.follow(viewer, profile.id, !profile.following, communityRequestKey()),
        { write: profile.following ? "取关" : "关注", refreshCommunity: true },
      ),
    };
  }


  function openShareSheet(post: CommunityPost, comment?: CommunityComment) {
    if (post.visibility !== "PUBLIC") return;
    Keyboard.dismiss();
    setShareNotice("");
    setShareTarget({
      kind: comment ? "comment" : "post",
      postId: post.id,
      commentId: comment?.id,
      parentCommentId: comment?.parentCommentId ?? undefined,
      author: comment?.author.displayName ?? post.author.displayName,
      excerpt: comment?.body ?? post.body,
      imagePath: comment ? undefined : post.media?.find(media => media.kind === "IMAGE")?.path,
    });
  }

  async function copyComment(comment: CommunityComment) {
    try {
      const copied = await setStringAsync(comment.body);
      if (active.current) setShareNotice(copied ? "已复制内容" : "复制未完成，请重试。");
    } catch {
      if (active.current) setShareNotice("复制未完成，请重试。");
    }
  }

  function runAfterActionSheet(kind: "comment" | "post") {
    const pending = afterActionSheet.current;
    if (pending?.kind !== kind) return;
    afterActionSheet.current = undefined;
    if (active.current) pending.run();
  }

  function closeActionSheet(kind: "comment" | "post", run: () => void) {
    afterActionSheet.current = { kind, run };
    if (kind === "comment") setCommentActions(undefined);
    else setPostMenuOpen(false);
    if (Platform.OS !== "ios") requestAnimationFrame(() => runAfterActionSheet(kind));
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

  const postActions = useRef({ openActor, navigate, toggleLike, toggleBookmark, onTopicPress, openShareSheet });
  useLayoutEffect(() => {
    postActions.current = { openActor, navigate, toggleLike, toggleBookmark, onTopicPress, openShareSheet };
  });

  const mediaCacheScope = `${viewer.kind}:${viewer.id}`;
  function renderPost(post: CommunityPost, entranceIndex?: number) {
    const isPending = isOptimisticPostPending(post.id);
    return <CommunityPostCard key={getStablePostRenderKey(post.id)} post={post} actions={postActions}
      cacheScope={mediaCacheScope} resolveMedia={client?.postMediaSource}
      canLike={!isPending && Boolean(client?.like)} canLikers={!isPending && Boolean(client?.likers)}
      canBookmark={!isPending && Boolean(client?.bookmark)}
      disabled={busy || loading || isPending} inFeed={isFeed} pending={isPending} entranceIndex={entranceIndex} />;
  }

  const feedHeader = undefined;
  const modeTabs = isFeed && !isTopic ? (
    <View style={localStyles.stickyModes} onLayout={({ nativeEvent }) => setModesHeight(nativeEvent.layout.height)}>
      {modesHeight > 0 && <ProgressiveBlurEdge edge="top" visible={modesPinned}
        opaqueTop={modesHeight - FEED_CARD_GUTTER} height={modesHeight + CHROME.gridGap}
        style={localStyles.modesFade} />}
      <View
        style={[
          localStyles.modesControls,
          modesPinned && {
            borderRadius: RADIUS.pill,
            paddingHorizontal: 10,
            paddingVertical: 2,
            borderWidth: 0.5,
            borderColor: skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.84)",
            overflow: "hidden",
          },
        ]}
      >
        {modesPinned && (
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        )}
        <View accessibilityRole="tablist" style={localStyles.underlineTabsRow}>
          {FEED_MODES.map(tab => {
            const active = mode === tab.key;
            return (
              <PressableScale
                key={tab.key}
                haptic={active ? "none" : "selection"}
                disabled={busy}
                accessibilityRole="tab"
                accessibilityState={{ selected: active, disabled: busy }}
                onPress={() => {
                  if (mode === tab.key) return;
                  scroll.current?.scrollToOffset({ offset: 0, animated: false });
                  setMode(tab.key);
                }}
                style={localStyles.underlineTab}
                contentStyle={localStyles.underlineTabInner}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    localStyles.underlineTabLabel,
                    { color: active ? ui.ink : ui.muted, fontWeight: active ? "700" : "500" },
                  ]}
                >
                  {tab.label}
                </Text>
                <View style={[localStyles.underlineBar, { backgroundColor: active ? ui.ink : "transparent" }]} />
              </PressableScale>
            );
          })}
        </View>
        {onOpenSkillHall && (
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
    if (client?.likers && detailPost.likeCount > 0) {
      postMenuItems.push({
        key: "likers",
        label: "查看点赞的用户",
        icon: "heart-outline",
        onPress: () => navigate({ type: "likers", id: detailPost.id }),
      });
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

  const hasDetailHeader = page.type === "detail" || page.type === "likers" || isTopic;
  const showError = error !== "" && !blockTarget && !deleteTarget;
  const showBlockingError = showError && (!isFeed || posts.length === 0);
  const showPublishNotice = isFeed && !isTopic && own && !own.canPublish;
  const notices = <>
    {showBlockingError && (
      failedRead ? (
        <GlassEmptyState
          icon="cloud-offline-outline"
          title={error}
          actionLabel="重试加载社区"
          retrying={loading || busy}
          onAction={() => void load(data ? failedRead.cursor : undefined)}
          compact
        />
      ) : (
        <Text accessibilityRole="alert" style={s.error}>{error}</Text>
      )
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
  const showFeedStatus = (loading && !data) || feedEmpty || ownUnavailable || showBlockingError || showPublishNotice;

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
      {hasDetailHeader && (
        <View style={localStyles.detailHeader}>
          <PressableScale accessibilityRole="button" accessibilityLabel="返回"
            haptic="selection" onPress={onBack}
            style={localStyles.detailHeaderButtonWrap}
            contentStyle={localStyles.detailHeaderButton}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={HEADER_ACTION_ICON_SIZE} color={ui.ink} />
          </PressableScale>
          <Text accessibilityRole="header" numberOfLines={1} style={localStyles.subTitle}>
            {page.type === "topic" ? `#${page.topic}` : page.type === "detail" ? "动态详情" : "点赞的人"}
          </Text>
          {postMenuItems.length > 0 ? (
            <PressableScale accessibilityRole="button" accessibilityLabel="更多动态操作"
              accessibilityState={{ expanded: postMenuOpen }} disabled={busy}
              onPress={() => setPostMenuOpen(true)}
              style={localStyles.detailHeaderButtonWrap}
              contentStyle={localStyles.detailHeaderButton}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="ellipsis-horizontal" size={HEADER_ACTION_ICON_SIZE} color={ui.ink} />
            </PressableScale>
          ) : <View style={localStyles.detailHeaderButton} />}
        </View>
      )}
      <FlatList
        ref={scroll}
        style={[{ flex: 1 }, page.type === "profile" && localStyles.profileWidth]}
        ListHeaderComponentStyle={page.type === "profile" && localStyles.profileWidth}
        data={cells}
        keyExtractor={item => item.kind === "post" ? getStablePostRenderKey(item.post.id) : item.key}
        removeClippedSubviews={isFeed ? false : undefined}
        stickyHeaderIndices={isFeed && !isTopic ? FEED_STICKY_INDICES : undefined}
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
                  title={isTopic ? "这个话题还没有可见动态。" : mode === "FOLLOWING" ? "关注一些居民后，他们的动态会出现在这里。"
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
          {!hasDetailHeader && (
          <View style={localStyles.subHeader}>
            <Text style={localStyles.subTitle}>{{
              profile: "主页", detail: "动态详情", topic: "话题", blocks: "屏蔽管理", bookmarks: "我的收藏", likers: "点赞的人",
            }[page.type]}</Text>
            <View style={localStyles.subHeaderRight}>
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
          )}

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
              handle={profileHandle}
              subtitle={profileSubtitle}
              primaryAction={primaryProfileAction}
              secondaryAction={managedActions?.onChat ? homeAction : messageAction}
              bio={profile?.bio ?? (typeof legacyBio === "string" ? legacyBio : undefined)}
              stats={profile ?? (managed && managed.socialReady !== true ? EMPTY_PROFILE_STATS : undefined)}
              onFollowList={profile?.isSelf && !managedActions && !busy ? onFollowList : undefined}
              afterBio={managedActions && managed?.socialReady !== true && (
                <Pressable accessibilityRole="button" onPress={managedActions.onCommunitySettings}
                  style={localStyles.profilePrompt}>
                  <Text style={localStyles.profilePromptText}>尚未公开到社区，点击开启</Text>
                </Pressable>
              )}
            />
          </View>
        )}

        {client?.profileBadges && profile?.kind === "AI" && profile.id && (
          <PublicBadgeWall key={JSON.stringify([viewer.kind, viewer.id, profile.id, revision])}
            client={client} viewer={viewer} id={profile.id} />
        )}

        {page.type === "profile" && profileName && <ProfileContentHeader kind="public" />}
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
              onTopicPress={onTopicPress}
              onLike={client.like ? () => toggleLike(data.value.post) : undefined}
              onShare={data.value.post.visibility === "PUBLIC" ? () => openShareSheet(data.value.post) : undefined}
              onBookmark={client.bookmark ? () => toggleBookmark(data.value.post) : undefined}
              onCommentPress={canCompose ? () => composerInput.current?.focus() : undefined}
              likeDisabled={busy}
            />
            <Text accessibilityRole="header" style={localStyles.detailCommentsHeading}>
              评论（{data.value.post.commentsCount}）
            </Text>
            {targetCommentId && !targetCommentFound && !loading && !error && (!nextCursor || lookupLimitReached) && (
              <Text accessibilityLiveRegion="polite" style={s.meta}>
                {locateNested && resolvedComment?.id !== notificationTargetCommentId ? "正在定位这条评论…"
                  : nextCursor ? "暂未定位到这条评论，可以继续加载。" : "暂未定位到这条评论。"}
              </Text>
            )}
            {data.value.comments.items.map(comment => (
              <CommentThread key={comment.id} root={comment}
                targetId={targetReply?.rootId === comment.id ? targetReply.id : undefined}
                notificationTargetId={notificationTargetCommentId}
                highlighted={!sentReply && comment.id === notificationTargetCommentId && !targetReply}
                revision={revision + threadRefresh}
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
            <ActorLine actor={actor} subtitle={actor.handle && actor.handle !== actor.id && !/^@?human[_-]/i.test(actor.handle) ? `@${actor.handle.replace(/^@/, "")}` : undefined} onPress={() => openActor(actor.id)} />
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
        message={shareNotice || (showError && (!failedRead || (isFeed && posts.length > 0)) ? error : undefined)}
        onHide={() => { if (shareNotice) setShareNotice(""); else setError(""); }}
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
          onShare={data.value.post.visibility === "PUBLIC" ? () => openShareSheet(data.value.post) : undefined}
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

      {shareTarget && (
        <CommunityShareSheet target={shareTarget} permalink={buildPostShareUrl(shareTarget.postId)}
          client={shareChatClient} onShareToPerson={onShareToPerson} owned={ownedCompanions ?? EMPTY_OWNED_COMPANIONS}
          groupSendEnabled={groupSendEnabled} onClose={() => setShareTarget(undefined)} onNotice={setShareNotice} />
      )}

      <BottomSheet glass visible={Boolean(commentActions)}
        onClose={() => setCommentActions(undefined)} onDismiss={() => runAfterActionSheet("comment")}>
        {commentActions && (
          <View style={localStyles.commentSheetWrap}>
            <View style={[localStyles.commentQuoteBar, { borderColor: ui.line, backgroundColor: ui.accentWash }]}>
              <Text numberOfLines={1} style={[localStyles.commentQuoteText, { color: ui.muted }]}>
                <Text style={{ color: ui.ink, fontWeight: "600" }}>{commentActions.author.displayName}</Text>
                {"："}
                {commentActions.body || "（无正文）"}
              </Text>
            </View>

            <View style={[localStyles.glassGroupCard, { borderColor: ui.line }]}>
              <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
              {canCompose && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => closeActionSheet("comment", () => selectReply(commentActions))}
                    style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
                  >
                    <Ionicons name="return-down-back-outline" size={18} color={ui.ink} />
                    <Text style={[localStyles.glassGroupLabel, { color: ui.ink }]}>回复评论</Text>
                  </Pressable>
                  <View style={[localStyles.glassGroupDivider, { backgroundColor: ui.line }]} />
                </>
              )}
              {detailPost?.visibility === "PUBLIC" && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => closeActionSheet("comment", () => openShareSheet(detailPost, commentActions))}
                    style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
                  >
                    <Ionicons name="paper-plane-outline" size={17} color={ui.ink} />
                    <Text style={[localStyles.glassGroupLabel, { color: ui.ink }]}>转发给好友 / 家机</Text>
                  </Pressable>
                  <View style={[localStyles.glassGroupDivider, { backgroundColor: ui.line }]} />
                </>
              )}
              <Pressable
                accessibilityRole="button"
                onPress={() => closeActionSheet("comment", () => { void copyComment(commentActions); })}
                style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
              >
                <Ionicons name="copy-outline" size={17} color={ui.ink} />
                <Text style={[localStyles.glassGroupLabel, { color: ui.ink }]}>复制内容</Text>
              </Pressable>
            </View>

            {(commentActions.canDelete || (own && commentActions.author.id !== own.id)) && (
              <View style={[localStyles.glassGroupCard, { borderColor: ui.line }]}>
                <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
                {commentActions.canDelete ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="删除评论"
                    onPress={() => closeActionSheet("comment", () => remove("comments", commentActions.id))}
                    style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
                  >
                    <Ionicons name="trash-outline" size={17} color={ui.danger} />
                    <Text style={[localStyles.glassGroupLabel, { color: ui.danger }]}>删除</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => closeActionSheet("comment", () => setReportTarget({ kind: "COMMENT", id: commentActions.id }))}
                    style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
                  >
                    <Ionicons name="flag-outline" size={17} color={ui.danger} />
                    <Text style={[localStyles.glassGroupLabel, { color: ui.danger }]}>举报</Text>
                  </Pressable>
                )}
              </View>
            )}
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
        visible={Boolean(blockTarget)}
        title="屏蔽对方"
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
        {error !== "" && (
          <Text accessibilityRole="alert" style={[s.error, { marginTop: 10 }]}>
            {error} 请重试。
          </Text>
        )}
      </BottomSheet>

      <GlassConfirmSheet danger visible={Boolean(deleteTarget)} title="删除内容" confirmLabel="删除"
        message={error || "删除后，该内容将从社区和相关通知中隐藏。"}
        busy={busy} onClose={closeConfirmation} onConfirm={() => {
          if (!client || !deleteTarget) return;
          const target = deleteTarget;
          const postMediaPaths = target.kind === "posts"
            ? (data?.type === "detail" && data.value.post.id === target.id
              ? data.value.post.media : posts.find(item => item.id === target.id)?.media)?.map(media => media.path) ?? []
            : [];
          void mutate(() => client.remove(viewer, target.kind, target.id, communityRequestKey()), {
            success: () => {
              setDeleteTarget(undefined);
              for (const path of postMediaPaths) void client.deletePostMedia?.(path).catch(() => undefined);
            },
            refreshCommunity: target.kind === "comments",
            nextPage: target.kind === "posts" && page.type === "detail" && page.id === target.id ? { type: "feed" } : undefined,
          });
        }} />

      <BottomSheet glass visible={postMenuOpen && postMenuItems.length > 0} title="更多动态操作"
        onClose={() => setPostMenuOpen(false)} onDismiss={() => runAfterActionSheet("post")}>
        <View style={localStyles.profileMenu}>
          {postMenuItems.map(item => item.destructive ? (
            <PressableScale key={item.key} accessibilityRole="button"
              onPress={() => closeActionSheet("post", item.onPress)} contentStyle={localStyles.commentDelete}>
              <Text style={{ color: ui.danger }}>{item.label}</Text>
            </PressableScale>
          ) : <Button key={item.key} label={item.label} onPress={() => closeActionSheet("post", item.onPress)} />)}
        </View>
      </BottomSheet>

      {client && reportTarget && (
        <Modal animationType={reducedMotion ? "fade" : "slide"} onRequestClose={closeReport}>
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
  openShareSheet: (post: CommunityPost) => void;
  onTopicPress?: (topic: string) => void;
};

const CommunityPostCard = memo(function CommunityPostCard({
  post, actions, cacheScope, resolveMedia, canLike, canLikers, canBookmark, disabled, inFeed, pending = false, entranceIndex,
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
  pending?: boolean;
  entranceIndex?: number;
}) {
  const onActor = useCallback(() => actions.current.openActor(post.author.id), [actions, post.author.id]);
  const onMention = useCallback((id: string) => actions.current.openActor(id), [actions]);
  const onTopicPress = useMemo(
    () => (actions.current.onTopicPress ? (topic: string) => actions.current.onTopicPress?.(topic) : undefined),
    [actions],
  );
  const onLikers = useMemo(
    () => (canLikers ? () => actions.current.navigate({ type: "likers", id: post.id }) : undefined),
    [actions, canLikers, post.id],
  );
  const onDetail = useMemo(
    () => (pending ? undefined : () => actions.current.navigate({ type: "detail", id: post.id })),
    [actions, pending, post.id],
  );
  const onLike = useMemo(
    () => (canLike ? () => actions.current.toggleLike(post) : undefined),
    [actions, canLike, post],
  );
  const onBookmark = useMemo(
    () => (canBookmark ? () => actions.current.toggleBookmark(post) : undefined),
    [actions, canBookmark, post],
  );

  return <ContentCard item={post} inFeed={inFeed} pending={pending} entranceIndex={entranceIndex} resolveMedia={resolveMedia} cacheScope={cacheScope}
    onActor={onActor}
    onMention={onMention}
    onTopicPress={onTopicPress}
    onLike={onLike}
    onLikers={onLikers}
    onBookmark={onBookmark}
    onShare={inFeed && post.visibility === "PUBLIC" ? () => actions.current.openShareSheet(post) : undefined}
    likeDisabled={disabled}
    onDetail={onDetail}
  />;
});

const createLocalStyles = (ui: UiPalette) => StyleSheet.create({
  profileWidth: { width: "100%", alignSelf: "stretch", minWidth: 0 },
  profileAmbientSection: { paddingVertical: 6, backgroundColor: "transparent" },
  feedContent: { width: "100%", maxWidth: FEED_MAX_WIDTH, alignSelf: "center", paddingHorizontal: 0, gap: 0 },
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
  stickyModes: { backgroundColor: "transparent", paddingHorizontal: CHROME.screenInset },
  modesFade: { zIndex: 0 },
  modesControls: {
    zIndex: 1,
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.concentricPadding,
    paddingTop: 2,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.line,
  },
  underlineTabsRow: { flexDirection: "row", alignItems: "center", gap: 20, flex: 1, minWidth: 0 },
  underlineTab: { minHeight: 38, justifyContent: "center" },
  underlineTabInner: { alignItems: "center", justifyContent: "center", paddingVertical: 6, gap: 5 },
  underlineTabLabel: { fontSize: 14.5 },
  underlineBar: { height: 2, width: 18, borderRadius: 1 },
  modeTabs: { flex: 1, minWidth: 0 },
  skillInlineBtn: { minHeight: 38, flexShrink: 0, justifyContent: "center" },
  skillInlineInner: { flexDirection: "row", flexWrap: "nowrap", flexShrink: 0, alignItems: "center",
    justifyContent: "center", gap: 3, minHeight: 38, paddingHorizontal: 4 },
  fullWidthPost: { paddingBottom: 0 },
  statusStack: { gap: FEED_CARD_GUTTER },
  feedStatus: { gap: FEED_CARD_GUTTER, paddingHorizontal: CHROME.screenInset, paddingBottom: FEED_CARD_GUTTER },
  profileMenuButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center",
    borderRadius: RADIUS.pill, backgroundColor: ui.accentWash },
  profileMenu: { gap: 8 },
  commentSheetWrap: { gap: 10, paddingBottom: 6 },
  commentQuoteBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.control,
    borderWidth: StyleSheet.hairlineWidth,
  },
  commentQuoteText: { fontSize: 12.5, lineHeight: 18 },
  glassGroupCard: {
    borderRadius: RADIUS.cardInner,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  glassGroupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  glassGroupLabel: { fontSize: 15, fontWeight: "500" },
  glassGroupDivider: { height: StyleSheet.hairlineWidth, marginLeft: 45 },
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

  detailHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.concentricPadding },
  detailHeaderButtonWrap: { width: 44, height: 44, borderRadius: RADIUS.pill, overflow: "hidden" },
  detailHeaderButton: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  likersEntry: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  commentDelete: { minHeight: 44, justifyContent: "center", alignItems: "center" },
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
    borderTopWidth: 0.5,
    borderTopColor: ui.highlight,
    paddingTop: 12,
    marginTop: 2,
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
  onShare,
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
  onShare?: () => void;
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
  shareArrow: { transform: [{ rotate: "45deg" }] },
});
