import { useConnectionIssue } from "../state/ConnectionBanner";
import { FollowActorRow, useListFollows } from "./useListFollows";
import { ActionCapsule } from "./FollowCapsule";
import { isOtherHuman } from "../dms/permission";
import { opticalIcon } from "../components/optical-icon";
import { relationships, type FollowTarget } from "./detailSnapshot";
import { COMMUNITY_SUSPENDED, commentPlaceholder, communitySuspended, followLabel, ownCompanion, publicHandle } from "./social-display";
import type { CommunityActor } from "../../../contracts/community";
import { useThemedStyles } from "../theme/SkinProvider";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import type { UiPalette } from "../theme/skinTokens";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo, type ComponentRef, type RefObject } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "../components/SafeArea";
import { Modal } from "../components/AppModal";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { TopGlassToast } from "../components/TopGlassToast";
import type { PostStore } from "./postReactionStore";
import { mergeRows, readPages } from "./read-pages";
import { useAppIsActive } from "../state/useAppIsActive";
import { useWhenShown } from "../state/useWhenShown";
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
import { ApiProblemError, commentLikeErrorMessage, communityWriteMessage, reactionErrorMessage, safeClientMessage, type CommunityWriteAction } from "../adapters/real-api.ts";
import { type FollowDirection } from "./CommunityFollowList.tsx";
import { communityRequestKey, type CommunityClient } from "./client.ts";
import type { CommunityTarget } from "../state/navigation";
import { CommentThread } from "./CommentThread";
import { findSharedCommentRoot } from "./shared-comment";
import { CommunityRequestScope, IdentityRequestGuard, formatIdentityKey } from "./request-scope.ts";
import {
  createFeedBucketStore,
  feedOnReturn,
  markFeedStale,
  recordBucketScrollOffset,
  shouldFetchFeedBucket,
  syncFeedBucketIdentity,
  updateFeedBucket,
  type FeedBucket,
  type FeedBucketStore,
} from "./feed-scroll.ts";
import { StableAvatar } from "../components/StableAvatar";
import { clearPostMedia, ActorLine, CommunityButton as Button, ContentCard, communityIdentityLabel, useCommunityStyles } from "./components.tsx";
import { MentionChips, MentionPicker, type Mention } from "./MentionPicker";
import { useInlineComposer } from "./InlineComposerSuggestions";
import { ProfileContentHeader } from "../components/ProfileContentHeader";
import { UnifiedProfileView, type ProfileAction } from "../components/UnifiedProfileView";
import { ReportForm } from "./ReportForm.tsx";
import { BottomSheet } from "../components/BottomSheet.tsx";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { growingField } from "../components/web-field";
import { GlassActionGroups, type GlassAction } from "../components/GlassActionGroups";
import { commentDangerActions, postMenuActions, type CommentDangerAction, type PostMenuAction } from "./post-menu";
import { File, Paths } from "expo-file-system";
import { exportImageToLibrary } from "../album/mediaFiles";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { CommunityShareSheet } from "./CommunityShareSheet";
import type { CommunityShare } from "./share-message";
import type { DmClient } from "../dms/client";
import type { ChatClient } from "../chat/client";
import { PressableScale } from "../components/PressableScale";
import { useSkin } from "../theme/SkinProvider";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactMedium } from "../utils/haptics";
import type { CompanionProfile, OwnerCompanionSummary } from "../contracts";

import { PublicBadgeWall } from "./BadgeWall";
import { compactModes, FEED_STICKY_INDICES, buildCommunityCells, sortRecommendedPosts, type CommunityCell } from "./feed-layout";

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
  menu: Pick<GlassAction, "icon" | "label" | "onPress">[];
}

/** `by`: the user's companion who wrote it, and as whom it is deleted. `under`: somebody's comment under the viewer's post. */
type DeleteTarget = { kind: "posts" | "comments"; id: string; by?: OwnerCompanionSummary; under?: boolean };
type FeedTab = "RECOMMENDED" | "FOLLOWING";
const EMPTY_PROFILE_STATS = { postsCount: 0, followersCount: 0, followingCount: 0 };
const EMPTY_OWNED_COMPANIONS: OwnerCompanionSummary[] = [];
const EMPTY_POSTS: CommunityPost[] = [];
const FEED_MODES: readonly { key: FeedTab; label: string }[] = [
  { key: "RECOMMENDED", label: "推荐" }, { key: "FOLLOWING", label: "关注" },
];
const INITIAL_FEED_CELLS = 6; // Tabs, status and the first four posts.
const HEADER_ACTION_ICON_SIZE = 18;
const FEED_CARD_GUTTER = SPACING.gridGap;
const FEED_MAX_WIDTH = 640;
const MAX_COMMENT_LOOKUP_PAGES = 10;
const DELETE_AS_COMPANION = "删除（以 TA 的身份）";

export function CommunityScreen({
  store,
  client,
  viewer,
  initialScrollY = 0,
  feedBottomClearance,
  visible = true,
  onOwnProfileChange,
  onTopicPress,
  renderFeedHeader,
  onOpenCreationPlaza,
  onBringCompanion,
  onNavigate,
  onFollowList,
  onBack,
  revision = 0,
  followRevision = 0,
  onChanged,
  onFollowsChanged,
  onScroll,
  initialTarget,
  ownedCompanion,
  ownedCompanions,
  shareChatClient,
  onMessagePerson,
  shareDmClient, onBlocked,
  groupSendEnabled = false,
  getManagedActions,
  onEditHumanProfile,
  legacyProfile,
  legacyProfileError,
  onRetryLegacyProfile,
}: {
  store: PostStore;
  client?: CommunityClient;
  viewer: ActorContext;
  initialScrollY?: number;
  feedBottomClearance?: number;
  visible?: boolean;
  onOwnProfileChange?: (profile?: CommunityProfile) => void;
  onTopicPress?: (topic: string) => void;
  onOpenCreationPlaza?: () => void;
  /** Only while the user has no companion. */
  onBringCompanion?: () => void;
  renderFeedHeader?: (tabs: React.ReactNode) => React.ReactNode;
  onNavigate: (target: CommunityTarget) => void;
  onFollowList: (direction: FollowDirection) => void;
  onBack: () => void;
  /** Posts came or went, or how somebody is shown changed. */
  revision?: number;
  /** The viewer followed somebody or stopped: the posts that were read stay as they are. */
  followRevision?: number;
  onChanged: () => void;
  onFollowsChanged: () => void;
  onScroll: (y: number) => void;
  initialTarget?: CommunityTarget;
  ownedCompanion?: OwnerCompanionSummary;
  ownedCompanions?: OwnerCompanionSummary[];
  shareChatClient?: ChatClient;
  onMessagePerson?: (person: CommunityActor) => void;
  shareDmClient?: DmClient;
  /** Left out: a Companion was blocked, and with it whoever it belongs to. */
  onBlocked?: (personId?: string) => Promise<void>;
  groupSendEnabled?: boolean;
  getManagedActions?: (companion: OwnerCompanionSummary) => ManagedProfileActions;
  onEditHumanProfile?: () => void;
  legacyProfile?: CompanionProfile;
  legacyProfileError?: string;
  onRetryLegacyProfile?: () => void;
}) {
  const localStyles = useThemedStyles(createLocalStyles);
  const s = useCommunityStyles();
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const { subscribePostReactions, subscribePrependedPosts, getStablePostRenderKey, isOptimisticPostPending } = store;
  const reactionInflight = useRef(new Set<string>());
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(Platform.OS === "ios" ? 96 : 0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const [blockTarget, setBlockTarget] = useState<CommunityProfile>();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [postMenuOpen, setPostMenuOpen] = useState(false);
  const [unfollow, setUnfollow] = useState<FollowTarget>();
  const [commentLikeState, setCommentLikeState] = useState<Record<string, CommunityLike>>({});
  const page = useMemo<Page>(() => initialTarget ?? { type: "feed" }, [initialTarget]);
  // Kept behind another page, this one asks for nothing. The main feed is read ahead while its tab is not open.
  const shownRevision = useWhenShown(revision, visible || page.type === "feed");
  const shownFollows = useWhenShown(followRevision, visible || page.type === "feed");
  const [opened, open] = useState(visible || page.type === "feed");
  if (visible && !opened) open(true);
  const [mode, setMode] = useState<FeedTab>("RECOMMENDED");
  const initialDetailSnapshot = page.type === "detail" ? store.snapshot(page.id) : undefined;
  const social = useMemo(() => relationships(client, viewer), [client, viewer.kind, viewer.id]);
  const [authorReadFailed, setAuthorReadFailed] = useState(false);
  const [authorProfile, setAuthorProfile] = useState(() => social.author(initialDetailSnapshot?.author));
  const [mutualId, setMutualId] = useState(() => authorProfile && social.followers.has(authorProfile.id) ? authorProfile.id : undefined);
  const [data, setData] = useState<Data | undefined>(() => (
    initialDetailSnapshot && page.type === "detail"
      ? { type: "detail", value: { post: initialDetailSnapshot, comments: { items: [], nextCursor: null } } }
      : undefined
  ));
  const [detailCommentsReady, setDetailCommentsReady] = useState(() => !initialDetailSnapshot);
  const [own, setOwn] = useState(() => social.own);
  const [ownUnavailable, setOwnUnavailable] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [threadRefresh, refreshThreads] = useState(0);
  const [repliesChanged, refreshReplies] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [failedRead, setFailedRead] = useState<{ cursor?: string }>();
  const draftPostId = page.type === "detail" ? page.id : undefined;
  const [keptDraft] = useState(() => draftPostId ? store.commentDraft(draftPostId) : undefined);
  const [commentDraft, setCommentDraft] = useState(keptDraft?.text ?? "");
  const [replyTarget, setReplyTarget] = useState(keptDraft?.replyTarget);
  const [sentReply, setSentReply] = useState<{ rootId: string; id: string }>();
  const [resolvedComment, setResolvedComment] = useState<{ id: string; rootId?: string }>();
  const [latestSentCommentId, setLatestSentCommentId] = useState<string>();
  const composerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [commentMentions, setCommentMentions] = useState<Mention[]>(keptDraft?.mentions ?? []);
  const commentComposer = useInlineComposer(composerInput, commentDraft, text => {
    setCommentDraft(text);
    commentKey.current = communityRequestKey();
  });
  const commentKey = useRef(keptDraft?.key ?? communityRequestKey());
  useEffect(() => {
    if (draftPostId) store.keepCommentDraft(draftPostId, commentDraft || commentMentions.length || replyTarget
      ? { text: commentDraft, mentions: commentMentions, replyTarget, key: commentKey.current } : undefined);
  }, [store, draftPostId, commentDraft, commentMentions, replyTarget]);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [shareTarget, setShareTarget] = useState<CommunityShare & { inAppOnly: boolean }>();
  const [commentActions, setCommentActions] = useState<CommunityComment>();
  const afterActionSheet = useRef<{ kind: "comment" | "post" | "profile"; run: () => void } | undefined>(undefined);
  const [shareNotice, setShareNotice] = useState("");
  const scope = useMemo(() => new CommunityRequestScope(), []);
  const identityGuard = useMemo(() => new IdentityRequestGuard(viewer), []);
  const feedScopes = useRef<Record<FeedTab, CommunityRequestScope>>({
    RECOMMENDED: new CommunityRequestScope(),
    FOLLOWING: new CommunityRequestScope(),
  });
  const scroll = useRef<FlatList<CommunityCell>>(null);
  const recommendedScroll = useRef<FlatList<CommunityCell>>(null);
  const followingScroll = useRef<FlatList<CommunityCell>>(null);
  const getFeedScrollRef = useCallback((tab: FeedTab) => (
    tab === "RECOMMENDED" ? recommendedScroll : followingScroll
  ), []);
  const commentCursors = useRef(new Set<string>());
  const positionedComment = useRef<string | undefined>(undefined);
  const [feedBuckets, setFeedBuckets] = useState<FeedBucketStore<CommunityPage<CommunityPost>>>(() =>
    createFeedBucketStore<CommunityPage<CommunityPost>>(formatIdentityKey(viewer), initialScrollY),
  );
  const feedBucketsRef = useRef(feedBuckets);
  const updateFeedBuckets = useCallback((
    updater: (prev: FeedBucketStore<CommunityPage<CommunityPost>>) => FeedBucketStore<CommunityPage<CommunityPost>>,
  ) => {
    const next = updater(feedBucketsRef.current);
    if (next === feedBucketsRef.current) return;
    feedBucketsRef.current = next;
    setFeedBuckets(next);
  }, []);
  const feedY = useRef(initialScrollY);
  const lastFeedSave = useRef(0);
  const [modesPinned, setModesPinned] = useState(() => compactModes(initialScrollY, false));
  const modesPinnedRef = useRef(modesPinned);
  const [composerFocused, setComposerFocused] = useState(false);

  function updateModesPinned(offset: number) {
    const pinned = compactModes(offset, modesPinnedRef.current);
    if (pinned === modesPinnedRef.current) return;
    modesPinnedRef.current = pinned;
    setModesPinned(pinned);
  }
  const restoreFeed = useRef(true);
  /** How many pages of this list were read (the main feed counts its own, for each tab). */
  const listPages = useRef(0);
  /** How many comments the post had when they were last read here. */
  const commentsRead = useRef<number>(undefined);
  const wasHidden = useRef(false);
  useLayoutEffect(() => {
    if (!visible) {
      wasHidden.current = true;
      // The page stays drawn, and the sheet it was left from would lie on top of the next one.
      setBlockTarget(undefined);
      return;
    }
    if (!wasHidden.current) return;
    const frame = requestAnimationFrame(() => {
      const targetOffset = page.type === "feed"
        ? feedBucketsRef.current.buckets[mode].scrollOffset
        : feedY.current;
      const targetScroll = page.type === "feed" ? getFeedScrollRef(mode).current : scroll.current;
      targetScroll?.scrollToOffset({ offset: targetOffset, animated: false });
      wasHidden.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, page.type, mode, getFeedScrollRef]);
  useLayoutEffect(() => {
    if (!draftPostId) return;
    if (!visible) composerInput.current?.blur();
    if (!visible || !wasHidden.current) return;
    // The same post may have been open further on, and the comment finished or sent there.
    const kept = store.commentDraft(draftPostId);
    setCommentDraft(kept?.text ?? "");
    setCommentMentions(kept?.mentions ?? []);
    setReplyTarget(kept?.replyTarget);
    commentKey.current = kept?.key ?? communityRequestKey();
  }, [visible, store, draftPostId]);
  const active = useRef(true);
  const profileScope = useRef<{ client: typeof client; key: string } | undefined>(undefined);
  const visibleProfile = useRef<CommunityProfile | undefined>(undefined);
  const managedId = ownedCompanion?.companionId;
  const managedReady = ownedCompanion?.socialReady === true;

  useEffect(() => {
    active.current = true;
    const scopes = feedScopes.current;
    return () => {
      active.current = false;
      scope.invalidate();
      scopes.RECOMMENDED.invalidate();
      scopes.FOLLOWING.invalidate();
      identityGuard.invalidate();
    };
  }, [scope, identityGuard]);

  useEffect(() => {
    if (identityGuard.syncIdentity(viewer)) {
      scope.invalidate();
      feedScopes.current.RECOMMENDED.invalidate();
      feedScopes.current.FOLLOWING.invalidate();
      updateFeedBuckets(prev => syncFeedBucketIdentity(prev, formatIdentityKey(viewer)));
      feedY.current = 0;
    }
  }, [identityGuard, scope, updateFeedBuckets, viewer.kind, viewer.id]);

  const load = useCallback(async (cursor?: string, retainDepth = false) => {
    let started = store.version();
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
          social.setOwn(profile);
          setOwn(profile);
          setOwnUnavailable(false);
        }
      },
      () => {
        if (current()) {
          social.setOwn();
          setOwn(undefined);
          setOwnUnavailable(true);
        }
      },
    );
    let profileReady = false;
    const depth = retainDepth && !cursor ? listPages.current : 1;
    // Pages read again with the first one; a page further down adds to them.
    const readList = async <T extends { id: string }>(read: (cursor?: string) => Promise<CommunityPage<T>>) => {
      const { pages, ...value } = await readPages(read, { cursor, depth, current });
      if (current()) listPages.current = cursor ? listPages.current + 1 : pages;
      return value;
    };
    try {
      let next: Data;
      if (page.type === "profile") {
        const profile = cursor
          ? visibleProfile.current
          : await (managedId ? client.profile({ kind: "COMPANION", id: managedId })
            : page.id ? client.profile(viewer, page.id) : ownRequest);
        if (!profile || !current()) return;
        profileReady = true;
        if (!cursor) {
          visibleProfile.current = profile;
          setData(previous => ({
            type: "profile", profile,
            value: previous?.type === "profile" && previous.profile.id === profile.id
              ? previous.value : { items: [], nextCursor: null },
          }));
        }
        const value = await readList(cursor => client.feed(viewer, { authorId: profile.id, ...(cursor ? { cursor } : {}) }))
          .catch(error => {
            // A managed account can have a projection that's private to its own identity.
            if (current() && managedId && error instanceof ApiProblemError && (error.status === 403 || error.status === 404)) {
              store.revokeAuthor(profile.id);
              started = store.version();
              clearPostMedia();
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
        let post!: CommunityPost;
        const comments = await readList(async cursor => {
          const detail = await client.detail(viewer, page.id, cursor);
          if (cursor && current()) commentCursors.current.add(cursor);
          post = detail.post;
          return detail.comments;
        });
        next = { type: "detail", value: { post, comments } };
      } else if (page.type === "bookmarks") {
        const { bookmarks } = client;
        if (!bookmarks) throw new Error("Bookmarks unavailable.");
        next = { type: "bookmarks", value: await readList(cursor => bookmarks(viewer, cursor)) };
      } else if (page.type === "likers") {
        const { likers } = client;
        if (!likers) throw new Error("Likers unavailable.");
        const value = await readList(cursor => likers(viewer, page.id, cursor));
        for (const liker of value.items) social.heard(liker);
        next = { type: "likers", value };
      } else if (page.type === "blocks") {
        next = { type: "blocks", value: await readList(cursor => client.blocks(viewer, cursor)) };
      } else {
        const topic = page.type === "topic" ? page.topic : undefined;
        next = { type: "feed", value: await readList(cursor => client.feed(viewer, { mode: "LATEST", filter: "ALL", cursor, topic })) };
      }
      if (!current()) return;
      if (next.type === "profile") {
        visibleProfile.current = next.profile;
        if (!managedId) social.heard(next.profile);
      }
      if (!store.validRead(started)) return;
      const withOverlay = (nextData: Data): Data => {
        if (nextData.type === "detail") {
          const [post] = store.remember([nextData.value.post], started);
          return { ...nextData, value: { ...nextData.value, post } };
        }
        if (nextData.type === "feed" || nextData.type === "profile" || nextData.type === "bookmarks") {
          return { ...nextData, value: { ...nextData.value, items: store.remember(nextData.value.items, started) } };
        }
        return nextData;
      };
      if (next.type === "detail") setDetailCommentsReady(true);
      const overlaidNext = withOverlay(next);
      if (overlaidNext.type === "detail") {
        commentsRead.current = overlaidNext.value.post.commentsCount;
        store.setCommentsCount(overlaidNext.value.post.id, commentsRead.current);
      }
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
        if (!store.validRead(started)) return;
        if (e instanceof ApiProblemError && (e.status === 401 || e.status === 403 || e.status === 404)) {
          if (page.type === "detail" && e.status !== 401) {
            store.forget(page.id);
            clearPostMedia(page.id);
          } else if (page.type === "profile" && page.id && e.status !== 401) {
            store.revokeAuthor(page.id);
            clearPostMedia();
          } else {
            store.reset();
            clearPostMedia();
          }
          visibleProfile.current = undefined;
          setData(previous => profileReady && e.status !== 401 && previous?.type === "profile"
            ? { ...previous, value: { items: [], nextCursor: null } } : undefined);
        }
        setFailedRead({ cursor });
        setError(safeClientMessage(e).title);
      }
    } finally {
      if (current()) {
        setLoading(false);
      }
    }
  }, [client, store, viewer.kind, viewer.id, page, scope, managedId, managedReady]);

  useEffect(() => {
    const comments = visible && draftPostId ? store.snapshot(draftPostId)?.commentsCount : undefined;
    // Back on a post that was open further on as well: a comment came or went there.
    if (comments === undefined || commentsRead.current === undefined || comments === commentsRead.current) return;
    refreshReplies(value => value + 1);
    void load(undefined, true);
  }, [visible, draftPostId, load, store]);

  const loadFeedBucket = useCallback(async (targetMode: FeedTab, cursor?: string,
    { retainDepth = false, quiet = false }: { retainDepth?: boolean; quiet?: boolean } = {}) => {
    if (!client) return;
    const started = store.version();
    const current = feedScopes.current[targetMode].begin();
    const isCurrentIdentity = identityGuard.capture();
    updateFeedBuckets(prev => updateFeedBucket(prev, targetMode, bucket => ({
      ...bucket,
      loading: true,
      error: "",
      failedCursor: undefined,
      // Taken off now, not when the rows arrive: a change in between marks the tab again.
      stale: cursor ? bucket.stale : undefined,
    })));
    if (!cursor) {
      void client.profile(viewer).then(
        profile => {
          if (isCurrentIdentity() && active.current) {
            social.setOwn(profile);
            social.warm(client, viewer);
            setOwn(profile);
            setOwnUnavailable(false);
          }
        },
        () => {
          if (isCurrentIdentity() && active.current) {
            social.setOwn();
            setOwn(undefined);
            setOwnUnavailable(true);
          }
        },
      );
    }
    try {
      const apiMode: CommunityFeedMode = targetMode === "RECOMMENDED" ? "LATEST" : targetMode;
      const read = feedBucketsRef.current.buckets[targetMode].pages;
      const { items: rows, nextCursor, pages } = await readPages(next => client.feed(viewer, { mode: apiMode, filter: "ALL", cursor: next }), {
        cursor, depth: retainDepth && !cursor ? read : 1, current: () => current() && isCurrentIdentity(),
        arrange: page => {
          const posts = store.remember(page, started);
          return targetMode === "RECOMMENDED" ? sortRecommendedPosts(posts) : posts;
        },
      });
      if (!current() || !isCurrentIdentity() || !store.validRead(started)) return;
      const items = targetMode === "RECOMMENDED" && !cursor ? mergeRows(store.prepended(), rows) : rows;
      updateFeedBuckets(prev => updateFeedBucket(prev, targetMode, bucket => ({
        ...bucket,
        data: {
          items: cursor && bucket.data ? mergeRows(bucket.data.items, items) : items,
          nextCursor,
        },
        loaded: true,
        loading: false,
        error: "",
        failedCursor: undefined,
        pages: cursor ? read + 1 : pages,
        loadedAt: cursor ? bucket.loadedAt : Date.now(),
      })));
    } catch (e) {
      if (!current() || !isCurrentIdentity() || !store.validRead(started)) return;
      if (e instanceof ApiProblemError && (e.status === 401 || e.status === 403 || e.status === 404)) {
        store.reset();
        clearPostMedia();
      }
      const message = safeClientMessage(e).title;
      updateFeedBuckets(prev => updateFeedBucket(prev, targetMode, bucket => ({
        ...bucket,
        loading: false,
        error: quiet ? "" : message,
        failedCursor: cursor,
        // The old rows are still there, and still old.
        stale: cursor ? bucket.stale : true,
      })));
    } finally {
      if (current() && isCurrentIdentity()) {
        updateFeedBuckets(prev => updateFeedBucket(prev, targetMode, bucket => (
          // Still loading here: the answer was dropped, a post in it was taken away meanwhile.
          bucket.loading ? { ...bucket, loading: false, stale: cursor ? bucket.stale : true } : bucket
        )));
      }
    }
  }, [client, identityGuard, social, store, updateFeedBuckets, viewer.kind, viewer.id]);

  const seen = useRef({ revision: shownRevision, follows: shownFollows });
  useEffect(() => {
    if (page.type === "feed") {
      setLoading(false);
      if (shouldFetchFeedBucket(feedBucketsRef.current, mode)) void loadFeedBucket(mode, undefined, { retainDepth: true });
      return;
    }
    if (!opened) return;
    seen.current = { revision: shownRevision, follows: shownFollows };
    listPages.current = 0;
    const profileKey = page.type === "profile" ? JSON.stringify([viewer.kind, viewer.id,
      page.id, page.companionId, managedId, managedReady]) : undefined;
    const retainProfile = profileKey && profileScope.current?.client === client && profileScope.current?.key === profileKey;
    profileScope.current = profileKey ? { key: profileKey, client } : undefined;
    if (!retainProfile) visibleProfile.current = undefined;
    const snapshot = page.type === "detail" ? store.snapshot(page.id) : undefined;
    if (snapshot && page.type === "detail") {
      setDetailCommentsReady(false);
      setData({ type: "detail", value: { post: snapshot, comments: { items: [], nextCursor: null } } });
    } else {
      setDetailCommentsReady(true);
      if (!retainProfile) setData(undefined);
    }
    void load();
    return () => scope.invalidate();
  }, [load, loadFeedBucket, mode, opened, page, scope, viewer.kind, viewer.id]);

  const appActive = useAppIsActive();
  const inFront = visible && appActive;
  /** The tab that was offered to be read again, by when it was read: read since, the offer is gone. */
  const [offered, offer] = useState<number>();
  useEffect(() => {
    if (page.type !== "feed" || !inFront) return;
    if (shouldFetchFeedBucket(feedBucketsRef.current, mode)) {
      void loadFeedBucket(mode, undefined, { retainDepth: true });
      return;
    }
    const bucket = feedBucketsRef.current.buckets[mode];
    const next = feedOnReturn(bucket);
    if (next === "reload") void loadFeedBucket(mode, undefined, { quiet: true });
    offer(next === "offer" ? bucket.loadedAt : undefined);
  }, [inFront, loadFeedBucket, mode, page.type]);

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
    return subscribePrependedPosts((viewerKey, event) => {
      if (viewerKey !== currentViewerKey) return;
      if (page.type === "feed") {
        updateFeedBuckets(prev => {
          let next = prev;
          for (const tabKey of ["RECOMMENDED", "FOLLOWING"] as const) {
            if (tabKey === "FOLLOWING" && event.type !== "remove") continue;
            next = updateFeedBucket(next, tabKey, bucket => {
              if (!bucket.data) return bucket;
              const currentItems = bucket.data.items;
              let items: CommunityPost[];
              if (event.type === "prepend") {
                items = [event.post, ...currentItems.filter(item => item.id !== event.post.id)];
              } else if (event.type === "replace") {
                const hasTemp = currentItems.some(item => item.id === event.tempId);
                items = hasTemp
                  ? currentItems.filter(item => item.id !== event.post.id).map(item => (item.id === event.tempId ? event.post : item))
                  : [event.post, ...currentItems.filter(item => item.id !== event.post.id)];
              } else {
                items = currentItems.filter(item => item.id !== event.tempId);
              }
              return { ...bucket, data: { ...bucket.data, items } };
            });
          }
          return next;
        });
        return;
      }
      setData(previous => {
        if (event.type === "remove" && (previous?.type === "feed" || previous?.type === "profile" || previous?.type === "bookmarks")) {
          return { ...previous, value: { ...previous.value, items: previous.value.items.filter(item => item.id !== event.tempId) } };
        }
        return previous;
      });
    });
  }, [store, page.type, updateFeedBuckets, viewer.kind, viewer.id]);

  useEffect(() => {
    const postsChanged = seen.current.revision !== shownRevision;
    if (!postsChanged && seen.current.follows === shownFollows) return;
    seen.current = { revision: shownRevision, follows: shownFollows };
    if (page.type === "feed") {
      // The other tab is read when somebody goes there. A follow only changes who is in 关注.
      for (const tab of postsChanged ? ["RECOMMENDED", "FOLLOWING"] as const : ["FOLLOWING"] as const) {
        feedScopes.current[tab].invalidate();
        updateFeedBuckets(prev => markFeedStale(prev, tab));
      }
      if (shouldFetchFeedBucket(feedBucketsRef.current, mode)) void loadFeedBucket(mode, undefined, { retainDepth: true });
    } else if (postsChanged) {
      void load(undefined, true);
    } else if (page.type === "profile" && client && visibleProfile.current) {
      const { id } = visibleProfile.current, { writes } = social;
      void (managedId ? client.profile({ kind: "COMPANION", id: managedId }) : client.profile({ kind: viewer.kind, id: viewer.id }, page.id)).then(profile => {
        // Asked before the last follow: what it says is over, and that follow asked again.
        if (!active.current || writes !== social.writes || visibleProfile.current?.id !== id || profile.id !== id) return;
        visibleProfile.current = profile;
        setData(previous => previous?.type === "profile" && previous.profile.id === id ? { ...previous, profile } : previous);
      }).catch(() => undefined);
    } else {
      const latest = <T extends { id: string; following?: boolean }>(row: T): T => {
        const following = social.following.get(row.id);
        return row.following === undefined || following === undefined || following === row.following ? row : { ...row, following };
      };
      setAuthorProfile(previous => previous && latest(previous));
      setData(previous => previous?.type === "likers" ? { ...previous, value: { ...previous.value, items: previous.value.items.map(latest) } } : previous);
    }
  }, [client, load, loadFeedBucket, managedId, mode, page, shownFollows, shownRevision, social, updateFeedBuckets, viewer.kind, viewer.id]);

  async function mutate<T>(action: () => Promise<T>, options: {
    success?: (result: T) => void;
    write?: CommunityWriteAction;
    nextPage?: Page;
    /** What the write changed on this page. Without it the page is read again before anything else can be done on it. */
    after?: () => void;
  } = {}) {
    if (busyRef.current) return false;
    busyRef.current = true;
    const isCurrentIdentity = identityGuard.capture();
    setFailedRead(undefined);
    setBusy(true);
    setError("");
    try {
      const result = await action();
      if (!active.current || !isCurrentIdentity()) return false;
      options.success?.(result);
      if (options.nextPage) {
        onChanged();
        navigate(options.nextPage, true);
      } else if (options.after) options.after();
      else await load(undefined, true);
      return true;
    } catch (e) {
      if (active.current && isCurrentIdentity()) setError(communityWriteMessage(e, viewer.kind, options.write));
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
      if (page.type === "feed") {
        updateFeedBuckets(prev => {
          let next = prev;
          for (const tabKey of ["RECOMMENDED", "FOLLOWING"] as const) {
            next = updateFeedBucket(next, tabKey, bucket => {
              if (!bucket.data || !bucket.data.items.some(item => item.id === postId)) return bucket;
              return { ...bucket, data: { ...bucket.data, items: bucket.data.items.map(update) } };
            });
          }
          return next;
        });
      }
      setData(previous => {
        if (previous?.type === "detail" && previous.value.post.id === postId) {
          return { ...previous, value: { ...previous.value, post: update(previous.value.post) } };
        }
        if (previous?.type === "feed" || previous?.type === "profile" || previous?.type === "bookmarks") {
          const hasPost = previous.value.items.some(item => item.id === postId);
          if (!hasPost) return previous;
          return { ...previous, value: { ...previous.value, items: previous.value.items.map(update) } };
        }
        return previous;
      });
    });
  }, [store, page.type, updateFeedBuckets, viewer.kind, viewer.id]);

  function reactionFailed(error: unknown, id: string, action: Parameters<typeof reactionErrorMessage>[2]) {
    if (error instanceof ApiProblemError && (error.status === 404 || error.status === 401)) {
      if (error.status === 401) store.reset();
      else store.forget(id);
      clearPostMedia(error.status === 401 ? undefined : id);
      if (active.current && page.type === "detail") setData(undefined);
    }
    if (active.current) setError(reactionErrorMessage(error, viewer.kind, action));
  }

  function toggleBookmark(post: CommunityPost) {
    if (!client?.bookmark || loading) return;
    const tx = store.begin(post, "pendingBookmark");
    if (!tx) return;
    const isCurrentIdentity = identityGuard.capture();
    setError("");
    void client.bookmark(viewer, post.id, tx.value).then(result => {
      if (!isCurrentIdentity()) return;
      if (tx.settle(result) && !result.bookmarked && active.current) {
        setData(previous => previous?.type === "bookmarks"
          ? { ...previous, value: { ...previous.value, items: previous.value.items.filter(item => item.id !== post.id) } }
          : previous);
      }
    }).catch(e => {
      if (!isCurrentIdentity()) return;
      if (tx.settle()) reactionFailed(e, post.id, tx.value ? "收藏" : "取消收藏");
    });
  }

  function toggleLike(post: CommunityPost) {
    if (!client?.like || loading) return;
    const tx = store.begin(post, "pendingLike");
    if (!tx) return;
    const isCurrentIdentity = identityGuard.capture();
    setError("");
    void client.like(viewer, post.id, tx.value).then(result => {
      if (isCurrentIdentity()) tx.settle(result);
    }).catch(e => {
      if (!isCurrentIdentity()) return;
      if (tx.settle()) reactionFailed(e, post.id, tx.value ? "点赞" : "取消点赞");
    });
  }

  function navigate(next: Page, afterWrite = false) {
    if (busyRef.current && !afterWrite) return;
    if (next.type === "feed") onBack();
    else onNavigate(next);
  }

  async function refresh() {
    const isCurrentLoading = page.type === "feed" ? feedBucketsRef.current.buckets[mode].loading : loading;
    if (busyRef.current || isCurrentLoading || refreshing) return;
    setRefreshing(true);
    const inFlight = reactionInflight.current;
    setCommentLikeState(state => Object.fromEntries(Object.entries(state).filter(([key]) => inFlight.has(key))));
    refreshThreads(value => value + 1);
    if (page.type !== "feed") social.forget();
    try {
      if (page.type === "feed") await loadFeedBucket(mode);
      else await load();
    } finally {
      if (active.current) setRefreshing(false);
    }
  }

  function remove(target: DeleteTarget) {
    if (busyRef.current) return;
    setDeleteTarget(target);
  }

  const isTopic = page.type === "topic";
  const isMainFeed = page.type === "feed";
  const isFeed = isMainFeed || isTopic;
  const connectionIssue = useConnectionIssue();
  const activeFeedBucket = feedBuckets.buckets[mode];
  const rawPosts = isMainFeed
    ? (activeFeedBucket.data?.items ?? EMPTY_POSTS)
    : (data?.type === "feed" || data?.type === "profile" || data?.type === "bookmarks" ? data.value.items : EMPTY_POSTS);
  const posts = rawPosts;
  const recommendedCells = useMemo(
    () => buildCommunityCells(feedBuckets.buckets.RECOMMENDED.data?.items ?? EMPTY_POSTS, true),
    [feedBuckets.buckets.RECOMMENDED.data?.items],
  );
  const followingCells = useMemo(
    () => buildCommunityCells(feedBuckets.buckets.FOLLOWING.data?.items ?? EMPTY_POSTS, true),
    [feedBuckets.buckets.FOLLOWING.data?.items],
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
  // Taken away here: nobody looks for it any more.
  const [removedComment, setRemovedComment] = useState<string>();
  const fetchReplies = useMemo(() => {
    const replies = client?.replies;
    return replies ? (id: string, cursor?: string) => replies(viewer, id, cursor) : undefined;
  }, [client, viewer.kind, viewer.id]);
  const targetCommentFound = Boolean(targetCommentId && data?.type === "detail"
    && data.value.comments.items.some(comment => comment.id === targetCommentId));
  const lookupLimitReached = commentCursors.current.size >= MAX_COMMENT_LOOKUP_PAGES;
  useEffect(() => {
    if (!visible || !targetCommentId || targetCommentFound || !nextCursor || loading || busy || error || lookupLimitReached) return;
    void load(nextCursor);
  }, [visible, targetCommentId, targetCommentFound, nextCursor, loading, busy, error, lookupLimitReached, load]);

  const loadedRoots = data?.type === "detail" ? data.value.comments.items : undefined;
  const locateNested = Boolean(notificationTargetCommentId && !suppliedRoot && !targetCommentFound && fetchReplies
    && loadedRoots && !loading && !error && (!nextCursor || lookupLimitReached));
  useEffect(() => {
    if (!visible || !locateNested || !notificationTargetCommentId || !loadedRoots || !fetchReplies || resolvedComment?.id === notificationTargetCommentId) return;
    let current = true;
    const id = notificationTargetCommentId;
    void findSharedCommentRoot(loadedRoots, id, fetchReplies, () => current).then(rootId => {
      if (current) setResolvedComment({ id, rootId });
    });
    return () => { current = false; };
  }, [visible, locateNested, notificationTargetCommentId, loadedRoots, fetchReplies, resolvedComment?.id]);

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
  const showComposer = canCompose || (!own && !ownUnavailable && !!initialDetailSnapshot);
  const placeholder = data?.type === "detail" && !data.value.comments.items.length
    ? commentPlaceholder(data.value.post.commentsCount, detailCommentsReady, !!error) : undefined;
  useEffect(() => {
    onOwnProfileChange?.(own);
  }, [onOwnProfileChange, own]);
  const openActor = (id: string, snapshot?: CommunityActor) => {
    const actor = snapshot ?? posts.find(post => post.author.id === id)?.author;
    navigate({ type: "profile", id, snapshot: actor });
  };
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
    const isCurrentIdentity = identityGuard.capture();
    const previous = commentLikeState[key];
    const current = previous ?? { liked: comment.likedByMe === true, likeCount: comment.likeCount ?? 0 };
    const liked = !current.liked;
    setCommentLikeState(state => ({
      ...state,
      [key]: { liked, likeCount: Math.max(0, current.likeCount + (liked ? 1 : -1)) },
    }));
    try {
      const result = await client.commentLike(viewer, comment.id, liked);
      if (active.current && isCurrentIdentity()) setCommentLikeState(state => ({ ...state, [key]: result }));
    } catch (error) {
      if (!active.current || !isCurrentIdentity()) return;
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
      onActor={() => openActor(comment.author.id, comment.author)}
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
  const managed = ownedCompanion ?? ownCompanion(ownedCompanions, profile);
  const managedActions = managed && getManagedActions?.(managed);
  const showSocialActions = Boolean(profile && !profile.isSelf && !managedActions);
  const snapshot = page.type === "profile" && page.id && page.snapshot?.id === page.id ? page.snapshot : undefined;
  const author = profile ?? snapshot;
  const profileName = author?.displayName ?? managed?.displayName ?? legacyProfile?.displayName;
  const profileHandle = author?.handle ?? managed?.handle ?? legacyProfile?.handle;
  const profileSubtitle = communityIdentityLabel(author?.kind ?? (managed || legacyProfile ? "AI" : undefined));
  const legacyBio = legacyProfile?.publicProfile.bio;

  const messageAction = profile && onMessagePerson && isOtherHuman(profile, own?.id)
    ? { label: "私信", onPress: () => onMessagePerson(profile) } : undefined;
  const homeAction = managedActions && { label: "去小家", onPress: managedActions.onHome };
  const detailPost = data?.type === "detail" ? data.value.post : undefined;
  const postAuthorId = detailPost?.author.id;
  const postIsOwn = Boolean(detailPost?.canDelete || (own && postAuthorId === own.id));
  const postCompanion = postIsOwn ? undefined : ownCompanion(ownedCompanions, detailPost?.author);
  const target = profile ?? (postAuthorId && authorProfile?.id === postAuthorId ? authorProfile : undefined);
  const authorRead = useRef("");
  useEffect(() => {
    const key = JSON.stringify([postAuthorId, shownRevision, threadRefresh]);
    if (!visible || !client || !postAuthorId || postIsOwn || authorRead.current === key) return;
    let current = true;
    setAuthorReadFailed(false);
    const version = social.writes;
    void client.profile({ kind: viewer.kind, id: viewer.id }, postAuthorId).then(result => {
      if (!current) return;
      authorRead.current = key;
      if (version !== social.writes) return;
      social.heard(result);
      setAuthorProfile(result);
    }).catch(() => {
      if (!current) return;
      setAuthorReadFailed(true);
      setShareNotice("暂时无法读取关注状态，请下拉刷新。");
    });
    return () => { current = false; };
  }, [visible, postAuthorId, postIsOwn, client, viewer.kind, viewer.id, shownRevision, threadRefresh]);

  const followingId = target?.following && !target.isSelf && !managedActions ? target.id : undefined;
  useEffect(() => {
    setMutualId(followingId && social.followers.has(followingId) ? followingId : undefined);
    if (!visible || !client || !followingId || !own?.followersCount || own.followsYou !== undefined) return;
    let current = true;
    const subject = { kind: viewer.kind, id: viewer.id };
    void social.among(client, subject, "followers", [followingId], () => current).then(followers => {
      if (current) setMutualId(followers.has(followingId) ? followingId : undefined);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [visible, client, social, followingId, viewer.kind, viewer.id, own?.followersCount, own?.followsYou, threadRefresh]);

  function changeFollow(person: FollowTarget) {
    if (!client || person.isSelf || busyRef.current) return;
    void mutate(() => client.follow(viewer, person.id, !person.following, communityRequestKey()), {
      write: person.following ? "取关" : "关注", after: onFollowsChanged,
      success: ({ following }) => {
        setUnfollow(undefined);
        social.wrote(person.id, following);
        setAuthorProfile({ ...person, following });
        setData(previous => previous?.type === "profile" && previous.profile.id === person.id
          ? { ...previous, profile: { ...previous.profile, following } } : previous);
      },
    });
  }
  const followAction = target && !target.isSelf && !managedActions ? {
    label: followLabel(target.following, target.followsYou ?? mutualId === target.id), selected: target.following,
    disabled: busy || (!target.following && !own?.canPublish),
    onPress: () => {
      setError("");
      if (target.following) setUnfollow(target);
      else changeFollow(target);
    },
  } : undefined;
  let primaryProfileAction: ProfileAction | undefined;
  if (managedActions?.onChat) {
    primaryProfileAction = { label: "聊天", onPress: managedActions.onChat };
  } else if (homeAction) {
    primaryProfileAction = homeAction;
  } else if (profile?.isSelf && profile.kind === "HUMAN" && onEditHumanProfile) {
    primaryProfileAction = { label: "编辑资料", onPress: onEditHumanProfile, disabled: busy };
  } else if (showSocialActions) {
    primaryProfileAction = followAction;
  }

  function openShareSheet(post: CommunityPost, comment?: CommunityComment) {
    const inAppOnly = post.visibility !== "PUBLIC";
    if (inAppOnly && !(shareChatClient || shareDmClient)) return;
    Keyboard.dismiss();
    setShareNotice("");
    setShareTarget({
      inAppOnly,
      kind: comment ? "comment" : "post",
      postId: post.id,
      commentId: comment?.id,
      parentCommentId: comment?.parentCommentId ?? undefined,
      author: comment?.author.displayName ?? post.author.displayName,
      excerpt: comment?.body ?? post.body,
      imagePath: comment ? undefined : post.media?.find(media => media.kind === "IMAGE")?.path,
    });
  }

  async function copyBody(text: string) {
    try {
      const copied = await setStringAsync(text);
      if (active.current) setShareNotice(copied ? "已复制内容" : "复制未完成，请重试。");
    } catch {
      if (active.current) setShareNotice("复制未完成，请重试。");
    }
  }

  function runAfterActionSheet(kind: "comment" | "post" | "profile") {
    const pending = afterActionSheet.current;
    if (pending?.kind !== kind) return;
    afterActionSheet.current = undefined;
    if (active.current) pending.run();
  }

  function closeActionSheet(kind: "comment" | "post" | "profile", run: () => void) {
    afterActionSheet.current = { kind, run };
    if (kind === "comment") setCommentActions(undefined);
    else if (kind === "post") setPostMenuOpen(false);
    else setProfileMenuOpen(false);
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

  const mediaCacheScope = store.scope;
  function renderPost(post: CommunityPost, entranceIndex?: number) {
    const isPending = isOptimisticPostPending(post.id);
    return <CommunityPostCard key={getStablePostRenderKey(post.id)} post={post} actions={postActions}
      cacheScope={mediaCacheScope} resolveMedia={client?.postMediaSource}
      canLike={!isPending && Boolean(client?.like)} canLikers={!isPending && Boolean(client?.likers)}
      canBookmark={!isPending && Boolean(client?.bookmark)}
      disabled={busy || loading || isPending} inFeed={isFeed || page.type === "profile"} pending={isPending} entranceIndex={entranceIndex} />;
  }

  function feedToTop() {
    feedY.current = 0;
    feedBucketsRef.current = recordBucketScrollOffset(feedBucketsRef.current, mode, 0);
    updateModesPinned(0);
    onScroll(0);
    getFeedScrollRef(mode).current?.scrollToOffset({ offset: 0, animated: !reducedMotion });
  }

  const modeTabs = isFeed && !isTopic ? (
    <View style={modesPinned ? localStyles.stickyModes : undefined}>
      <ProgressiveBlurEdge edge="top" visible={modesPinned}
        height={CHROME.gridGap} style={localStyles.modesFade} />
      {renderFeedHeader?.(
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
                  if (mode === tab.key) return feedToTop();
                  const nextOffset = feedBucketsRef.current.buckets[tab.key].scrollOffset;
                  feedY.current = nextOffset;
                  updateModesPinned(nextOffset);
                  onScroll(nextOffset);
                  setMode(tab.key);
                  requestAnimationFrame(() => {
                    if (nextOffset > 0) {
                      getFeedScrollRef(tab.key).current?.scrollToOffset({ offset: nextOffset, animated: false });
                    }
                  });
                }}
                style={localStyles.underlineTab}
                contentStyle={localStyles.underlineTabInner}
              >
                <Text
                  numberOfLines={1} adjustsFontSizeToFit
                  style={[
                    localStyles.underlineTabLabel,
                    { color: active ? ui.accentInk : ui.muted, fontWeight: active ? "700" : "500" },
                  ]}
                >
                  {tab.label}
                </Text>
                <View style={[localStyles.underlineBar, { backgroundColor: active ? ui.accentInk : "transparent" }]} />
              </PressableScale>
            );
          })}
          {onOpenCreationPlaza && (
            <PressableScale
              haptic="selection"
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="创作广场"
              onPress={onOpenCreationPlaza}
              style={localStyles.underlineTab}
              contentStyle={localStyles.underlineTabInner}
            >
              <Text
                numberOfLines={1} adjustsFontSizeToFit
                style={[localStyles.underlineTabLabel, { color: ui.muted, fontWeight: "500" }]}
              >
                创作
              </Text>
              <View style={[localStyles.underlineBar, { backgroundColor: "transparent" }]} />
            </PressableScale>
          )}
        </View>
      )}
    </View>
  ) : undefined;
  async function savePostImages(post: CommunityPost) {
    if (!client?.postMediaSource) return;
    let saved = 0;
    let count = 0;
    try {
      const images = (post.media ?? []).filter(item => item.kind === "IMAGE");
      count = images.length;
      for (const image of images) {
        const source = await client.postMediaSource(image.path);
        if (!source) continue;
        const suffix = /\.(?:png|jpe?g|webp|heic|gif)$/i.exec(image.path)?.[0] ?? ".jpg";
        const file = new File(Paths.cache, communityRequestKey() + suffix);
        try {
          await File.downloadFileAsync(source.uri, file, { headers: source.headers });
          const result = await exportImageToLibrary(() => file.uri);
          if (result.status === "saved") saved++;
          else if (result.status === "denied") break;
        } finally {
          if (file.exists) file.delete();
        }
      }
    } catch { /* Report the number actually saved below. */ }
    if (active.current) setShareNotice(saved > 0
      ? saved === count ? "图片已保存到相册" : `已保存 ${saved} 张图片，其余图片可稍后重试。`
      : "未能保存图片，请检查相册权限后重试。");
  }

  const postMenu = detailPost ? postMenuActions({
    isOwn: postIsOwn || !!postCompanion, canShare: detailPost.visibility === "PUBLIC" || Boolean(shareChatClient || shareDmClient), hasBody: Boolean(detailPost.body.trim()),
    canSaveImage: Platform.OS !== "web" && Boolean(client?.postMediaSource && detailPost.media?.some(item => item.kind === "IMAGE")),
    canShowLikers: Boolean(client?.likers && detailPost.likeCount > 0),
    canReport: Boolean(own), canDelete: detailPost.canDelete || !!postCompanion,
  }) : { main: [], danger: [] };
  const hasPostMenu = postMenu.main.length + postMenu.danger.length > 0;
  function postMenuRow(key: PostMenuAction, post: CommunityPost): GlassAction {
    const actions: Record<PostMenuAction, Omit<GlassAction, "key">> = {
      share: { label: "转发给家机 / 好友", icon: "arrow-redo-outline", onPress: () => openShareSheet(post) },
      copy: { label: "复制正文", icon: "copy-outline", onPress: () => void copyBody(post.body) },
      save: { label: "保存图片", icon: "download-outline", onPress: () => void savePostImages(post) },
      likers: { label: "查看赞过的人", icon: "heart-outline", onPress: () => navigate({ type: "likers", id: post.id }) },
      report: { label: "举报动态", icon: "flag-outline", onPress: () => setReportTarget({ kind: "POST", id: post.id }) },
      delete: { label: postCompanion ? DELETE_AS_COMPANION : "删除动态", icon: "trash-outline",
        onPress: () => remove({ kind: "posts", id: post.id, by: postCompanion }) },
    };
    const action = actions[key];
    return { ...action, key, onPress: () => closeActionSheet("post", action.onPress) };
  }

  const commentCompanion = commentActions && !commentActions.canDelete ? ownCompanion(ownedCompanions, commentActions.author) : undefined;
  const commentDanger = commentActions ? commentDangerActions({ canDelete: commentActions.canDelete || !!commentCompanion,
    canRemove: commentActions.canRemove, canReport: Boolean(own && commentActions.author.id !== own.id) }) : [];
  const commentDangerRows: Record<CommentDangerAction, Omit<GlassAction, "key"> & { hint?: string }> = {
    remove: { label: "移除", hint: "移除评论", icon: "remove-circle-outline", onPress: () => commentActions && remove({ kind: "comments", id: commentActions.id, under: true }) },
    report: { label: "举报", icon: "flag-outline", onPress: () => commentActions && setReportTarget({ kind: "COMMENT", id: commentActions.id }) },
    delete: { label: commentCompanion ? DELETE_AS_COMPANION : "删除", hint: commentCompanion ? undefined : "删除评论", icon: "trash-outline",
      onPress: () => commentActions && remove({ kind: "comments", id: commentActions.id, by: commentCompanion }) },
  };

  const hasDetailHeader = page.type === "profile" || page.type === "detail" || page.type === "likers" || isTopic;
  const likers = data?.type === "likers" ? data.value.items : [];
  const toldFollows = new Map(likers.flatMap(({ id, following, followsYou }) => following === undefined ? [] : [[id, { following, followsYou }]]));
  const likerFollows = useListFollows(client, viewer, likers.map(actor => actor.id), shownRevision + shownFollows, onFollowsChanged,
    toldFollows.size ? toldFollows : undefined);
  const activeError = isMainFeed ? (activeFeedBucket.error || error) : error;
  const activeFailedRead = isMainFeed
    ? (activeFeedBucket.error ? { cursor: activeFeedBucket.failedCursor } : undefined)
    : failedRead;
  const activeLoading = isMainFeed ? activeFeedBucket.loading : loading;
  const showError = activeError !== "" && !blockTarget && !deleteTarget && !unfollow;
  const showBlockingError = showError && (!isFeed || posts.length === 0) && !(connectionIssue && activeFailedRead && data);
  const showPublishNotice = isFeed && !isTopic && own && !own.canPublish;
  const notices = <>
    {showBlockingError && (
      activeFailedRead ? (
        <GlassEmptyState
          icon="cloud-offline-outline"
          title={activeError}
          actionLabel="重试加载社区"
          retrying={activeLoading || busy}
          onAction={() => {
            if (isMainFeed) void loadFeedBucket(mode, activeFeedBucket.data ? activeFailedRead.cursor : undefined);
            else void load(data ? activeFailedRead.cursor : undefined, true);
          }}
          compact
        />
      ) : (
        <Text accessibilityRole="alert" style={s.error}>{activeError}</Text>
      )
    )}
    {ownUnavailable && !connectionIssue && !showBlockingError && (
      <View>
        <Text accessibilityRole="alert" style={s.error}>当前身份资料暂时无法加载，部分操作不可用。</Text>
        {!activeFailedRead && <Button label="重试读取社区资料" disabled={activeLoading || busy} onPress={() => void refresh()} />}
      </View>
    )}
    {showPublishNotice && (
      <View style={localStyles.noticePill}>
        <Text style={s.meta}>当前家机没有发帖权限。请切回用户身份，在家机主页的「社区公开设置」检查可见范围。</Text>
      </View>
    )}
  </>;
  const feedEmpty = !activeLoading && (isMainFeed ? Boolean(activeFeedBucket.data) : data?.type === "feed") && posts.length === 0;
  const showFeedStatus = (activeLoading && (isMainFeed ? !activeFeedBucket.data : !data)) || feedEmpty || ownUnavailable || showBlockingError || showPublishNotice;

  function renderMainFeedList(tabKey: FeedTab) {
    const bucket = feedBuckets.buckets[tabKey];
    const tabCells = tabKey === "RECOMMENDED" ? recommendedCells : followingCells;
    const tabPosts = bucket.data?.items ?? EMPTY_POSTS;
    const tabEmpty = !bucket.loading && Boolean(bucket.data) && tabPosts.length === 0;
    const tabError = bucket.error || error;
    const tabBlockingError = tabError !== "" && !blockTarget && !deleteTarget && !unfollow && tabPosts.length === 0;
    const tabShowStatus = (bucket.loading && !bucket.data) || tabEmpty || (ownUnavailable && !connectionIssue) || tabBlockingError || showPublishNotice;
    const tabNextCursor = bucket.data?.nextCursor ?? null;
    const isActiveTab = mode === tabKey;

    return (
      <FlatList
        key={`feed-${tabKey}`}
        ref={getFeedScrollRef(tabKey)}
        style={{ flex: 1, display: isActiveTab ? "flex" : "none" }}
        data={tabCells}
        keyExtractor={item => item.kind === "post" ? getStablePostRenderKey(item.post.id) : item.key}
        removeClippedSubviews={false}
        stickyHeaderIndices={FEED_STICKY_INDICES}
        contentInsetAdjustmentBehavior={feedBottomClearance !== undefined ? "never" : undefined}
        automaticallyAdjustContentInsets={feedBottomClearance === undefined}
        initialNumToRender={INITIAL_FEED_CELLS}
        renderItem={({ item, index }) => {
          if (item.kind === "modes") return modeTabs;
          if (item.kind === "status") return (tabShowStatus || (refreshing && isActiveTab)) ? (
            <View style={localStyles.feedStatus}>
              {refreshing && isActiveTab && (
                <View style={localStyles.refreshBanner}>
                  <DewdropLoader size="sm" accessibilityLabel="正在刷新" />
                </View>
              )}
              {tabBlockingError && (
                bucket.error ? (
                  <GlassEmptyState
                    icon="cloud-offline-outline"
                    title={bucket.error}
                    actionLabel="重试加载社区"
                    retrying={bucket.loading || busy}
                    onAction={() => void loadFeedBucket(tabKey, bucket.data ? bucket.failedCursor : undefined)}
                    compact
                  />
                ) : (
                  <Text accessibilityRole="alert" style={s.error}>{tabError}</Text>
                )
              )}
              {ownUnavailable && !connectionIssue && !tabBlockingError && (
                <View>
                  <Text accessibilityRole="alert" style={s.error}>当前身份资料暂时无法加载，部分操作不可用。</Text>
                  {!bucket.error && <Button label="重试读取社区资料" disabled={bucket.loading || busy} onPress={() => void refresh()} />}
                </View>
              )}
              {showPublishNotice && (
                <View style={localStyles.noticePill}>
                  <Text style={s.meta}>当前家机没有发帖权限。请切回用户身份，在家机主页的「社区公开设置」检查可见范围。</Text>
                </View>
              )}
              {bucket.loading && !bucket.data && <ScreenSkeleton variant="feed" label="正在加载社区动态" />}
              {tabEmpty && !tabBlockingError && (
                <GlassEmptyState
                  icon="chatbubbles-outline"
                  title={tabKey === "FOLLOWING" ? "关注的人和家机会出现在这里。" : "还没有动态。"}
                  compact
                />
              )}
              {tabEmpty && !tabBlockingError && !ownUnavailable && (
                tabKey === "FOLLOWING" ? <Button label="看看推荐" disabled={busy} onPress={() => {
                  const nextOffset = feedBucketsRef.current.buckets.RECOMMENDED.scrollOffset;
                  feedY.current = nextOffset;
                  updateModesPinned(nextOffset);
                  onScroll(nextOffset);
                  setMode("RECOMMENDED");
                  requestAnimationFrame(() => {
                    if (nextOffset > 0) {
                      getFeedScrollRef("RECOMMENDED").current?.scrollToOffset({ offset: nextOffset, animated: false });
                    }
                  });
                }} /> : <>
                  {onBringCompanion && <Button label="带 TA 过来" primary onPress={onBringCompanion} />}
                  {onOpenCreationPlaza && <Button label="逛逛创作广场" onPress={onOpenCreationPlaza} />}
                </>
              )}
            </View>
          ) : null;
          return <View style={localStyles.fullWidthPost}>{renderPost(item.post, index)}</View>;
        }}
        ListFooterComponent={tabNextCursor ? (
          <Button
            disabled={bucket.loading || busy}
            label={bucket.loading ? "正在加载…" : bucket.error ? "重试加载更多" : "加载更多"}
            onPress={() => void loadFeedBucket(tabKey, tabNextCursor)}
          />
        ) : undefined}
        onEndReached={() => {
          if (isActiveTab && tabNextCursor && !bucket.loading && !busy && !bucket.error) {
            void loadFeedBucket(tabKey, tabNextCursor);
          }
        }}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing && isActiveTab}
            onRefresh={() => void refresh()}
            tintColor="transparent"
            colors={["transparent"]}
            progressBackgroundColor="transparent"
          />
        }
        contentContainerStyle={[s.content, s.feedContent, localStyles.feedContent,
          feedBottomClearance !== undefined && { paddingBottom: feedBottomClearance }]}
        onScroll={(e) => {
          if (!visible || !isActiveTab) return;
          const offset = e.nativeEvent.contentOffset.y;
          updateModesPinned(offset);
          if (wasHidden.current) return;
          feedY.current = offset;
          // Nothing on the screen depends on it, so nothing is drawn again for it.
          feedBucketsRef.current = recordBucketScrollOffset(feedBucketsRef.current, tabKey, offset);
          const now = Date.now();
          if (now - lastFeedSave.current >= 120) {
            lastFeedSave.current = now;
            onScroll(offset);
          }
        }}
        onScrollEndDrag={() => { if (isActiveTab) onScroll(feedBucketsRef.current.buckets[tabKey].scrollOffset); }}
        onMomentumScrollEnd={() => { if (isActiveTab) onScroll(feedBucketsRef.current.buckets[tabKey].scrollOffset); }}
        scrollEventThrottle={16}
      />
    );
  }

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
            {page.type === "profile" ? "" : page.type === "topic" ? `#${page.topic}` : page.type === "detail" ? "动态详情" : "点赞的人"}
          </Text>
          {page.type === "profile" && (managedActions || showSocialActions || profile?.isSelf) ? (
            <PressableScale accessibilityRole="button" accessibilityLabel="更多主页操作" disabled={busy}
              onPress={() => setProfileMenuOpen(true)} style={localStyles.detailHeaderButtonWrap}
              contentStyle={localStyles.detailHeaderButton}>
              <LiquidGlassSurface glass borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="ellipsis-horizontal" size={HEADER_ACTION_ICON_SIZE} color={ui.ink} />
            </PressableScale>
          ) : hasPostMenu ? (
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
      {isMainFeed ? (
        <View style={{ flex: 1 }}>
          {renderMainFeedList("RECOMMENDED")}
          {renderMainFeedList("FOLLOWING")}
          {offered !== undefined && offered === activeFeedBucket.loadedAt && (
            <PressableScale variant="capsule" haptic="impactLight" accessibilityRole="button" accessibilityLabel="看最新动态"
              onPress={() => { feedToTop(); void refresh(); }}
              style={[localStyles.latestPill, SOFT_SURFACE_SHADOW, { bottom: (feedBottomClearance ?? 0) + SPACING.gridGap }]}
              contentStyle={localStyles.latestPillInner}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="arrow-up" size={14} color={ui.accentInk} />
              <Text style={localStyles.latestPillText}>看最新动态</Text>
            </PressableScale>
          )}
        </View>
      ) : (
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
              {feedEmpty && !showBlockingError && (
                <GlassEmptyState
                  icon="chatbubbles-outline"
                  title={isTopic ? "这个话题还没有可见动态。" : "还没有动态。"}
                  compact
                />
              )}
            </View>
          ) : null;
          return <View style={[localStyles.fullWidthPost, page.type === "profile" && localStyles.profileWidth]}>{renderPost(item.post, index)}</View>;
        }}
        ListFooterComponent={nextCursor ? <Button disabled={loading || busy} label={loading ? "正在加载…" : error ? "重试加载更多" : "加载更多"} onPress={() => void load(nextCursor)} /> : undefined}
        onEndReached={() => { if (visible && !targetCommentId && nextCursor && !loading && !busy && !error && !failedRead) void load(nextCursor); }}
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
          (isFeed || page.type === "profile") && localStyles.feedContent,
          page.type === "profile" && localStyles.profileWidth,
          page.type === "detail" && showComposer && { paddingBottom: 112 },
        ]}
        onScroll={event => { if (visible && !wasHidden.current) feedY.current = event.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16}
        ListHeaderComponent={isFeed ? undefined : <View style={localStyles.statusStack}>
          {!hasDetailHeader && (
          <View style={localStyles.subHeader}>
            <Text style={localStyles.subTitle}>{{
              profile: "主页", detail: "动态详情", topic: "话题", blocks: "屏蔽管理", bookmarks: "我的收藏", likers: "点赞的人",
            }[page.type]}</Text>
          </View>
          )}

        {notices}
        {loading && !detailPost && !profileName && <DewdropLoader size="sm" accessibilityLabel="正在加载社区" />}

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
            <UnifiedProfileView key={page.type === "profile" ? page.companionId ?? page.id ?? profileName : profileName} entityId={author?.id ?? managed?.socialTwinId ?? undefined}
              name={profileName}
              role={author?.kind === "HUMAN" ? "owner" : "companion"}
              avatar={author ? author.avatar : managed?.avatar}
              handle={publicHandle(profileHandle, author?.id)}
              subtitle={profileSubtitle}
              primaryAction={primaryProfileAction}
              secondaryAction={managedActions?.onChat ? homeAction : messageAction}
              bio={author?.bio ?? (typeof legacyBio === "string" ? legacyBio : undefined)}
              stats={profile ?? (managed && managed.socialReady !== true ? EMPTY_PROFILE_STATS : undefined)}
              onFollowList={profile?.isSelf && !managedActions && !busy ? onFollowList : undefined}
              afterBio={managedActions && managed?.socialReady !== true && (
                <Pressable accessibilityRole="button" onPress={managedActions.onCommunitySettings}
                  style={localStyles.profilePrompt}>
                  <Text style={localStyles.profilePromptText}>{managed && communitySuspended(managed) ? COMMUNITY_SUSPENDED : "尚未公开到社区，点击开启"}</Text>
                </Pressable>
              )}
            />
          </View>
        )}

        {client?.profileBadges && profile?.kind === "AI" && profile.id && (
          <PublicBadgeWall key={JSON.stringify([viewer.kind, viewer.id, profile.id, shownRevision])}
            client={client} viewer={viewer} id={profile.id} />
        )}

        {page.type === "profile" && profileName && <ProfileContentHeader kind="public" />}
        {page.type === "profile" && profileName && !loading && !error && (profile || managed || legacyProfile) && posts.length === 0 && (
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
              authorAction={!postIsOwn && (followAction ? <ActionCapsule {...followAction} />
                : !authorReadFailed && <View style={{ minWidth: 76, alignItems: "center" }}>
                  <DewdropLoader size="sm" accessibilityLabel="读取关注状态" />
                </View>)}
              flat
              resolveMedia={client.postMediaSource}
              cacheScope={mediaCacheScope}
              onActor={() => openActor(data.value.post.author.id, data.value.post.author)}
              onMention={openActor}
              onTopicPress={onTopicPress}
              onLike={client.like ? () => toggleLike(data.value.post) : undefined}
              onShare={data.value.post.visibility === "PUBLIC" ? () => openShareSheet(data.value.post) : undefined}
              onBookmark={client.bookmark ? () => toggleBookmark(data.value.post) : undefined}
              onCommentPress={canCompose ? () => composerInput.current?.focus() : undefined}
              likeDisabled={busy}
            />
            {(placeholder !== "empty" || data.value.post.commentsCount > 0 || data.value.comments.items.length > 0) && (
              <Text accessibilityRole="header" style={localStyles.detailCommentsHeading}>
                评论（{data.value.post.commentsCount}）
              </Text>
            )}
            {targetCommentId && targetCommentId !== removedComment && !targetCommentFound && !loading && !error && (!nextCursor || lookupLimitReached) && (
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
                revision={shownRevision + threadRefresh + repliesChanged}
                read={fetchReplies} renderComment={renderComment} onPosition={positionComment} />
            ))}
            {placeholder === "loading" ? (
              <View style={{ paddingVertical: 20, alignItems: "center" }}>
                <DewdropLoader size="sm" accessibilityLabel="正在加载评论" />
              </View>
            ) : placeholder === "empty" && (
              <GlassEmptyState icon="chatbubble-outline" title="还没有评论，来留第一条吧。" compact />
            )}
          </>
        )}

        {likerFollows.sheet}
        {!!likerFollows.error && <Text accessibilityRole="alert" style={s.error}>{likerFollows.error}</Text>}
        {data?.type === "likers" && data.value.items.map(actor => (
          <FollowActorRow key={actor.id} actor={actor} action={likerFollows.action} onPress={() => openActor(actor.id, actor)} />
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
      )}

      <TopGlassToast
        message={shareNotice || (showError && (!activeFailedRead || (isFeed && posts.length > 0)) ? activeError : undefined)}
        onHide={() => {
          if (shareNotice) setShareNotice("");
          else {
            setError("");
            if (isMainFeed) {
              updateFeedBuckets(prev => updateFeedBucket(prev, mode, bucket => ({ ...bucket, error: "" })));
            }
          }
        }}
      />

      {client && data?.type === "detail" && showComposer && (() => {
        const matchedCompanion = viewer.kind !== "OWNER"
          ? ownedCompanions?.find(c => c.companionId === viewer.id || c.identityId === viewer.id || c.socialTwinId === viewer.id)
          : undefined;
        const speakerName = own?.displayName || matchedCompanion?.displayName;
        const speakerRole = viewer.kind === "OWNER" ? "用户" : "家机";
        const speakerAvatar = own?.avatar ?? matchedCompanion?.avatar;
        const speakerEntityId = own?.id ?? matchedCompanion?.socialTwinId ?? viewer.id;
        return (
        <PostDetailFloatingComposer
          keyboardVisible={keyboardVisible}
          composerInput={composerInput}
          commentDraft={commentDraft}
          commentMentions={commentMentions}
          replyTarget={replyTarget}
          composerFocused={composerFocused}
          canEdit={canCompose}
          busy={busy || !canCompose}
          loading={loading}
          canSubmit={canSubmit && canCompose}
          draftLength={draftLength}
          draftLimit={draftLimit}
          canMention={Boolean(own)}
          speakerKind={viewer.kind}
          speakerName={speakerName}
          speakerRole={speakerRole}
          speakerAvatar={speakerAvatar}
          speakerEntityId={speakerEntityId}
          onFocus={() => { setComposerFocused(true); commentComposer.setFocused(true); }}
          onBlur={() => { setComposerFocused(false); commentComposer.setFocused(false); }}
          selection={commentComposer.selection}
          onSelectionChange={commentComposer.onSelectionChange}
          suggestions={own && !busy && commentComposer.token?.marker === "@" && <MentionPicker
            client={client} viewer={viewer} selfId={own.id} input={commentComposer.token.query}
            related={[data.value.post.author, ...data.value.comments.items.map(comment => comment.author)]}
            ownedCompanions={ownedCompanions} selected={commentMentions}
            onChange={(mentions, inserted) => {
              if (inserted) setCommentDraft(commentComposer.insert(`@${inserted.displayName}`, true));
              editCommentMentions(mentions);
            }} />}
          onChangeText={commentComposer.onChangeText}
          onCancelReply={() => selectReply()}
          onRemoveMention={(id) => editCommentMentions(commentMentions.filter(mention => mention.id !== id))}
          onOpenMention={() => { setCommentDraft(commentComposer.insert("@")); commentKey.current = communityRequestKey(); }}
          onSubmit={() => {
            if (!canCompose || !canSubmit || loading) return;
            const submittedKey = commentKey.current;
            const post = data.value.post;
            void mutate(
              async () => {
                const saved = await client.comment(viewer, post.id, commentDraft, submittedKey, {
                  mentions: commentMentions.map(mention => mention.id),
                  ...(replyTarget ? { replyToCommentId: replyTarget.id } : {}),
                });
                // Sent, even if the page was left meanwhile: opening it again must not offer the same words.
                if (store.commentDraft(post.id)?.key === submittedKey) store.keepCommentDraft(post.id);
                return saved;
              },
              {
                write: "评论",
                after: () => void load(undefined, true),
                success: saved => {
                  setLatestSentCommentId(saved.id);
                  store.setCommentsCount(post.id, post.commentsCount + 1);
                  if (!saved.parentCommentId) {
                    // Newest first, as the server lists them.
                    setData(previous => previous?.type !== "detail" ? previous : { ...previous, value: { ...previous.value,
                      comments: { ...previous.value.comments, items: mergeRows([saved], previous.value.comments.items) } } });
                  } else {
                    setSentReply({ rootId: saved.parentCommentId, id: saved.id });
                    refreshReplies(value => value + 1);
                  }
                  if (submittedKey !== commentKey.current) return;
                  setReplyTarget(undefined);
                  setCommentDraft("");
                  editCommentMentions([]);
                  // Somebody may be writing on the next page by now.
                  if (wasHidden.current) return;
                  composerInput.current?.blur();
                  Keyboard.dismiss();
                },
              },
            );
          }}
        />
        );
      })()}

      {shareTarget && (
        <CommunityShareSheet target={shareTarget} inAppOnly={shareTarget.inAppOnly}
          permalink={shareTarget.inAppOnly ? undefined : buildPostShareUrl(shareTarget.postId)}
          client={shareChatClient} dms={shareDmClient} directoryClient={client} viewer={viewer} owned={ownedCompanions ?? EMPTY_OWNED_COMPANIONS}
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
                    <Ionicons name="paper-plane-outline" size={17} style={opticalIcon("paper-plane-outline", 17)} color={ui.ink} />
                    <Text style={[localStyles.glassGroupLabel, { color: ui.ink }]}>转发给好友 / 家机</Text>
                  </Pressable>
                  <View style={[localStyles.glassGroupDivider, { backgroundColor: ui.line }]} />
                </>
              )}
              <Pressable
                accessibilityRole="button"
                onPress={() => closeActionSheet("comment", () => { void copyBody(commentActions.body); })}
                style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
              >
                <Ionicons name="copy-outline" size={17} color={ui.ink} />
                <Text style={[localStyles.glassGroupLabel, { color: ui.ink }]}>复制内容</Text>
              </Pressable>
            </View>

            {commentDanger.length > 0 && (
              <View style={[localStyles.glassGroupCard, { borderColor: ui.line }]}>
                <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
                {commentDanger.map((key, index) => {
                  const { label, hint, icon, onPress } = commentDangerRows[key];
                  return <Fragment key={key}>
                    {index > 0 && <View style={[localStyles.glassGroupDivider, { backgroundColor: ui.line }]} />}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={hint ?? label}
                      onPress={() => closeActionSheet("comment", onPress)}
                      style={({ pressed }) => [localStyles.glassGroupRow, pressed && { opacity: 0.72 }]}
                    >
                      <Ionicons name={icon} size={17} color={ui.danger} />
                      <Text style={[localStyles.glassGroupLabel, { color: ui.danger }]}>{label}</Text>
                    </Pressable>
                  </Fragment>;
                })}
              </View>
            )}
          </View>
        )}
      </BottomSheet>

      <BottomSheet glass visible={profileMenuOpen} title={managedActions ? "家机管理" : "更多主页操作"}
        onClose={() => setProfileMenuOpen(false)} onDismiss={() => runAfterActionSheet("profile")}>
        <GlassActionGroups main={[
          ...(managedActions?.menu.map(({ icon, label, onPress }): GlassAction => ({
            key: label, label, icon,
            onPress: () => closeActionSheet("profile", onPress),
          })) ?? []),
          ...(profile?.isSelf && !managedActions ? [{
            key: "blocks", label: "屏蔽管理", icon: "ban-outline" as const,
            onPress: () => closeActionSheet("profile", () => navigate({ type: "blocks" })),
          }] : []),
        ]} danger={showSocialActions && profile ? [
          { key: "report", label: "举报", icon: "flag-outline",
            onPress: () => closeActionSheet("profile", () => setReportTarget({ kind: "ACTOR", id: profile.id })) },
          { key: "block", label: "屏蔽对方", icon: "ban-outline",
            onPress: () => closeActionSheet("profile", () => setBlockTarget(profile)) },
        ] : []} />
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
                    { success: () => {
                      store.revokeAuthor(target.id);
                      clearPostMedia();
                      void onBlocked?.(target.kind === "HUMAN" ? target.id : undefined).catch(() => undefined);
                    },
                      nextPage: { type: "blocks" } },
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

      <GlassConfirmSheet visible={Boolean(unfollow)} title="取消关注？" busy={busy}
        message={error || `将不再关注「${unfollow?.displayName ?? ""}」。`} confirmLabel="取消关注" cancelLabel="保留关注"
        onClose={() => { if (!busy) { setUnfollow(undefined); setError(""); } }}
        onConfirm={() => { if (unfollow) changeFollow(unfollow); }} />

      <GlassConfirmSheet danger visible={Boolean(deleteTarget)} title={deleteTarget?.under ? "移除评论" : "删除内容"} confirmLabel={deleteTarget?.under ? "移除" : "删除"}
        message={error || (deleteTarget?.under ? "移除后，所有人都看不到这条评论和它下面的回复。"
          : `${deleteTarget?.by ? `会以「${deleteTarget.by.displayName}」的身份删除。` : ""}删除后，该内容将从社区和相关通知中隐藏。`)}
        busy={busy} onClose={closeConfirmation} onConfirm={() => {
          if (!client || !deleteTarget) return;
          const target = deleteTarget;
          const postMediaPaths = target.kind === "posts"
            ? (data?.type === "detail" && data.value.post.id === target.id
              ? data.value.post.media : posts.find(item => item.id === target.id)?.media)?.map(media => media.path) ?? []
            : [];
          const writer: ActorContext = target.by ? { kind: "COMPANION", id: target.by.companionId } : viewer;
          void mutate(() => client.remove(writer, target.kind, target.id, communityRequestKey()), {
            success: () => {
              setDeleteTarget(undefined);
              if (target.kind === "posts") {
                store.forget(target.id);
                clearPostMedia(target.id);
              }
              else {
                setRemovedComment(target.id);
                refreshReplies(value => value + 1);
              }
              for (const path of postMediaPaths) void client.deletePostMedia?.(path).catch(() => undefined);
            },
            nextPage: target.kind === "posts" && page.type === "detail" && page.id === target.id ? { type: "feed" } : undefined,
          });
        }} />

      <BottomSheet glass grouped visible={postMenuOpen && hasPostMenu} title="更多动态操作"
        onClose={() => setPostMenuOpen(false)} onDismiss={() => runAfterActionSheet("post")}>
        {detailPost && <GlassActionGroups main={postMenu.main.map(key => postMenuRow(key, detailPost))}
          danger={postMenu.danger.map(key => postMenuRow(key, detailPost))} />}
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
  openActor: (actorId: string, snapshot?: CommunityActor) => void;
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
  const onActor = useCallback(() => actions.current.openActor(post.author.id, post.author), [actions, post.author]);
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
  stickyModes: { backgroundColor: ui.background[0] },
  modesFade: { zIndex: 0, top: "100%" },
  underlineTabsRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 18, flex: 1, minWidth: 0 },
  underlineTab: { minHeight: 44, minWidth: 44, flexShrink: 1, justifyContent: "center" },
  underlineTabInner: { alignItems: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 4, position: "relative" },
  underlineTabLabel: { fontSize: 16, lineHeight: 20 },
  underlineBar: { position: "absolute", bottom: 5, height: 2, width: 18, borderRadius: 1 },
  fullWidthPost: { paddingBottom: 0 },
  statusStack: { gap: FEED_CARD_GUTTER },
  feedStatus: { gap: FEED_CARD_GUTTER, paddingHorizontal: CHROME.screenInset, paddingBottom: FEED_CARD_GUTTER },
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
  latestPill: { position: "absolute", alignSelf: "center", borderRadius: RADIUS.pill, shadowColor: ui.shadow },
  latestPillInner: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, borderRadius: RADIUS.pill, overflow: "hidden" },
  latestPillText: { fontSize: 14, fontWeight: "600", color: ui.accentInk },
  refreshBanner: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
  },

  detailHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.concentricPadding },
  detailHeaderButtonWrap: { width: 44, height: 44, borderRadius: RADIUS.pill, overflow: "hidden" },
  detailHeaderButton: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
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
  keyboardVisible = false,
  composerInput,
  commentDraft,
  commentMentions,
  replyTarget,
  composerFocused,
  canEdit,
  busy,
  loading,
  canSubmit,
  draftLength,
  draftLimit,
  canMention,
  speakerKind,
  speakerName,
  speakerRole,
  speakerAvatar,
  speakerEntityId,
  onFocus,
  onBlur,
  onChangeText,
  onSelectionChange,
  selection,
  suggestions,
  onCancelReply,
  onRemoveMention,
  onOpenMention,
  onSubmit,
}: {
  keyboardVisible?: boolean;
  composerInput: RefObject<ComponentRef<typeof TextInput> | null>;
  commentDraft: string;
  commentMentions: Mention[];
  replyTarget?: CommunityComment;
  composerFocused: boolean;
  canEdit: boolean;
  busy: boolean;
  loading: boolean;
  canSubmit: boolean;
  draftLength: number;
  draftLimit: number;
  canMention: boolean;
  speakerKind: ActorContext["kind"];
  speakerName?: string;
  speakerRole: string;
  speakerAvatar?: string | null;
  speakerEntityId: string;
  onFocus: () => void;
  onBlur: () => void;
  onChangeText: (text: string) => void;
  onSelectionChange: React.ComponentProps<typeof TextInput>["onSelectionChange"];
  selection: React.ComponentProps<typeof TextInput>["selection"];
  suggestions?: React.ReactNode;
  onCancelReply: () => void;
  onRemoveMention: (id: string) => void;
  onOpenMention: () => void;
  onSubmit: () => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const active = composerFocused || commentDraft.length > 0 || commentMentions.length > 0 || Boolean(replyTarget);
  const hasText = commentDraft.trim().length > 0;
  const sendScale = useRef(new Animated.Value(hasText ? 1 : 0.85)).current;
  const sendOpacity = useRef(new Animated.Value(hasText ? 1 : 0)).current;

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

  const silverRim = skin.isDark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.82)";
  const focusHalo = skin.isDark ? "rgba(255,255,255,0.44)" : "rgba(255,255,255,0.98)";

  return (
    <View pointerEvents="box-none" style={[floatingComposerStyles.wrapper, { paddingBottom: keyboardVisible ? 8 : (Platform.OS === "ios" ? 16 : 12) }]}>
      <ProgressiveBlurEdge edge="bottom" height={34} opaqueBottom={12} visible style={floatingComposerStyles.fadeEdge} />
      {suggestions}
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

          <View style={floatingComposerStyles.identityHintRow}>
            <StableAvatar
              entityId={speakerEntityId}
              name={speakerName ?? speakerRole}
              role={speakerKind === "OWNER" ? "owner" : "companion"}
              uri={speakerAvatar}
              size={15}
            />
            <Text style={[floatingComposerStyles.identityHintText, { color: ui.muted }]} numberOfLines={1}>
              {speakerName ? `${speakerName} · ${speakerRole}` : speakerRole}
            </Text>
          </View>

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
              editable={canEdit}
              placeholder={replyTarget ? "写下回复…" : "写下评论…"}
              placeholderTextColor={ui.placeholder}
              value={commentDraft}
              onFocus={onFocus}
              onBlur={onBlur}
              style={[floatingComposerStyles.input, growingField, { color: ui.ink }]}
              onChangeText={onChangeText}
              onSelectionChange={onSelectionChange}
              selection={selection}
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
                    <Ionicons name="paper-plane-outline" size={16} style={opticalIcon("paper-plane-outline", 16)} color={ui.primaryInk} />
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
  identityHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 14,
    paddingTop: 7,
    paddingBottom: 1,
  },
  identityHintText: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: "500",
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
  replyCancel: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 2,
    gap: 6,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    fontSize: 14.5,
    lineHeight: 20,
    paddingVertical: 6,
    backgroundColor: "transparent",
  },
  mentionBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  sendBtnInner: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
