import { opticalIcon } from "../components/optical-icon";
import { publicHandle } from "./social-display";
import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, Text, View, type ImageStyle, type StyleProp } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CommunityActor, CommunityComment, CommunityPost, PostMedia, PostVisibility } from "../../../contracts/community.ts";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { MediaLightbox } from "../components/MediaLightbox";
import { findMedia } from "../album/mediaFiles";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { motionTokens, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { isExplicitOwnerProxy } from "./postSource";
import { splitBodySegments } from "./topics";

export const POST_VISIBILITY_LABELS = {
  PUBLIC: "所有人可见",
  FOLLOWERS: "仅粉丝可见",
  PRIVATE: "仅当前账号可见",
} satisfies Record<PostVisibility, string>;

export function communityIdentityLabel(kind?: CommunityActor["kind"]): string | undefined {
  if (kind === "AI") return "AI 家机";
  return undefined;
}

function formatRelativeTime(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function CommunityButton({
  label,
  accessibilityLabel,
  onPress,
  disabled = false,
  selected = false,
  glass = false,
  primary = false,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  glass?: boolean;
  primary?: boolean;
}) {
  const communityStyles = useCommunityStyles();
  const { skin } = useSkin();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        communityStyles.button,
        glass && communityStyles.glassFilter,
        selected && communityStyles.selected,
        primary && communityStyles.primaryBtn,
        disabled && { opacity: 0.45 },
        pressed && !disabled && { transform: [{ scale: 0.96 }] },
      ]}
    >
      {(glass || (primary && skin.isDark)) && (
        <LiquidGlassSurface
          glass
          tint={skin.isDark ? "dark" : "light"}
          variant="capsule"
          borderRadius={RADIUS.pill}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Text
        style={[
          communityStyles.buttonText,
          selected && communityStyles.selectedText,
          primary && communityStyles.primaryText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export const ActorLine = memo(function ActorLine({
  actor,
  onPress,
  subtitle,
}: {
  actor: CommunityActor;
  onPress?: () => void;
  subtitle?: string;
}) {
  const communityStyles = useCommunityStyles();
  const isAi = actor.kind === "AI";
  const identityLabel = communityIdentityLabel(actor.kind);
  const actorAvatar = "avatar" in actor && typeof (actor as { avatar?: unknown }).avatar === "string" ? (actor as { avatar?: string }).avatar : undefined;
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={onPress ? `查看${actor.displayName}的主页` : undefined}
      onPress={onPress}
      style={[communityStyles.actorRow, onPress && communityStyles.actorEntry]}
    >
      <StableAvatar
        entityId={actor.id}
        name={actor.displayName}
        role={isAi ? "companion" : "owner"}
        uri={actorAvatar}
        size={36}
      />
      <View style={communityStyles.actorTextWrap}>
        <View style={communityStyles.actorNameLine}>
          <Text style={communityStyles.author} numberOfLines={1}>{actor.displayName}</Text>
          {identityLabel ? (
            <View style={communityStyles.identityPill}>
              <Text style={communityStyles.identityPillText}>{identityLabel}</Text>
            </View>
          ) : null}
        </View>
        {subtitle && (!subtitle.startsWith("@") || publicHandle(subtitle, actor.id)) ? <Text style={communityStyles.meta}>{subtitle}</Text> : null}
      </View>
    </Container>
  );
});

export function ReactionIcon({
  name,
  active,
  color,
  size = 15,
}: {
  name: React.ComponentProps<typeof Ionicons>["name"];
  active: boolean;
  color: string;
  size?: number;
}) {
  const { skin } = useSkin();
  const reducedMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const rippleScale = useRef(new Animated.Value(0.7)).current;
  const rippleOpacity = useRef(new Animated.Value(0)).current;
  const prevActive = useRef(active);

  useEffect(() => {
    if (active && !prevActive.current && !reducedMotion) {
      const native = Platform.OS !== "web";
      scale.stopAnimation();
      rippleScale.stopAnimation();
      rippleOpacity.stopAnimation();
      scale.setValue(1);
      rippleScale.setValue(0.7);
      rippleOpacity.setValue(0.7);
      Animated.parallel([
        Animated.sequence([
          Animated.timing(scale, { toValue: 1.28, duration: 115, useNativeDriver: native }),
          Animated.timing(scale, { toValue: 0.95, duration: 85, useNativeDriver: native }),
          Animated.spring(scale, {
            toValue: 1,
            stiffness: motionTokens.cardSpring.stiffness,
            damping: motionTokens.cardSpring.damping,
            mass: motionTokens.cardSpring.mass,
            useNativeDriver: native,
          }),
        ]),
        Animated.timing(rippleScale, { toValue: 1.7, duration: 320, useNativeDriver: native }),
        Animated.timing(rippleOpacity, { toValue: 0, duration: 320, useNativeDriver: native }),
      ]).start();
    }
    prevActive.current = active;
  }, [active, reducedMotion, rippleOpacity, rippleScale, scale]);

  useEffect(() => () => {
    scale.stopAnimation();
    rippleScale.stopAnimation();
    rippleOpacity.stopAnimation();
  }, [rippleOpacity, rippleScale, scale]);

  const rippleBorder = skin.isDark ? "rgba(255,255,255,0.56)" : "rgba(148,163,184,0.62)";

  return (
    <View style={{ alignItems: "center", justifyContent: "center" }}>
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          width: size + 8,
          height: size + 8,
          borderRadius: (size + 8) / 2,
          borderWidth: 1,
          borderColor: rippleBorder,
          opacity: rippleOpacity,
          transform: [{ scale: rippleScale }],
        }}
      />
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={name} size={size} color={color} />
      </Animated.View>
    </View>
  );
}

type MediaSource = { uri: string; headers: Record<string, string> };
type MediaResolver = (path: string) => Promise<MediaSource | undefined>;
const LIGHTBOX_SWIPE_DISTANCE = 40;
const POST_ACTION_ICON_SIZE = 16;

const resolvedMediaCache = new Map<string, MediaSource & { cacheKey: string }>();
let mediaEpoch = 0;
export function clearPostMedia(postId?: string) {
  mediaEpoch++;
  if (!postId) resolvedMediaCache.clear();
  else for (const key of resolvedMediaCache.keys()) {
    if (JSON.parse(key)[1] === postId) resolvedMediaCache.delete(key);
  }
}

function cachedMedia(key: string) {
  const hit = resolvedMediaCache.get(key);
  if (hit) {
    resolvedMediaCache.delete(key);
    resolvedMediaCache.set(key, hit);
  }
  return hit;
}

export const AuthPostImage = memo(function AuthPostImage({
  path,
  alt,
  postId,
  publicMedia,
  resolveMedia,
  style,
  contentFit = "cover",
  cacheScope,
  draggable,
  retryable = false,
  onLoadStateChange,
}: {
  path: string;
  alt: string | null;
  postId: string;
  publicMedia: boolean;
  resolveMedia?: MediaResolver;
  style: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain";
  cacheScope?: string;
  draggable?: boolean;
  retryable?: boolean;
  onLoadStateChange?: (ready: boolean) => void;
}) {
  const { ui } = useSkin();
  const cacheKey = JSON.stringify([cacheScope, postId, path, publicMedia]);
  const [attempt, retry] = useState(0);
  const requestKey = JSON.stringify([cacheKey, attempt]);
  const [resolved, setResolved] = useState<{ key: string; source?: MediaSource & { cacheKey: string } } | undefined>(() => {
    const cached = cachedMedia(cacheKey);
    return cached ? { key: requestKey, source: cached } : undefined;
  });

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    const epoch = mediaEpoch;
    function remember(source: MediaSource & { cacheKey: string }) {
      if (epoch !== mediaEpoch) return;
      resolvedMediaCache.set(cacheKey, source);
      if (resolvedMediaCache.size > 200) resolvedMediaCache.delete(resolvedMediaCache.keys().next().value!);
    }
    if (attempt === 0) {
      const cached = cachedMedia(cacheKey);
      if (cached) {
        setResolved({ key: requestKey, source: cached });
        onLoadStateChange?.(true);
        return;
      }
    } else {
      resolvedMediaCache.delete(cacheKey);
    }
    if (path.startsWith("post-")) {
      void findMedia(path).then(localUri => {
        if (!active) {
          if (Platform.OS === "web" && localUri) URL.revokeObjectURL(localUri);
          return;
        }
        if (localUri) {
          if (Platform.OS === "web") objectUrl = localUri;
          const src = { uri: localUri, headers: {}, cacheKey };
          if (Platform.OS !== "web") remember(src);
          setResolved({ key: requestKey, source: src });
          onLoadStateChange?.(true);
        } else {
          setResolved({ key: requestKey });
          onLoadStateChange?.(false);
        }
      }).catch(() => {
        if (active) {
          setResolved({ key: requestKey });
          onLoadStateChange?.(false);
        }
      });
      return () => {
        active = false;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }
    if (!resolveMedia) {
      setResolved({ key: requestKey });
      onLoadStateChange?.(false);
      return;
    }
    void resolveMedia(path).then(source => {
      if (!active) return;
      const src = source && { ...source, cacheKey };
      if (src) remember(src);
      setResolved({ key: requestKey, source: src });
      onLoadStateChange?.(Boolean(src));
    }).catch(() => {
      if (active) {
        setResolved({ key: requestKey });
        onLoadStateChange?.(false);
      }
    });
    return () => { active = false; };
  }, [attempt, cacheKey, path, resolveMedia, requestKey, onLoadStateChange]);

  const current = resolved?.key === requestKey ? resolved : undefined;
  if (current && !current.source) {
    return (
      <View style={[{ backgroundColor: ui.background[0], alignItems: "center", justifyContent: "center" }, style]}>
        {retryable ? <>
          <Text accessibilityRole="alert" style={{ color: ui.ink }}>图片加载失败</Text>
          <CommunityButton label="重试加载图片" onPress={() => retry(value => value + 1)} />
        </> : <Ionicons name="image-outline" size={20} color={ui.muted} />}
      </View>
    );
  }
  if (!current?.source) {
    return <View style={[{ backgroundColor: ui.background[0], justifyContent: "center" }, style]}>
      {retryable && <DewdropLoader size="sm" accessibilityLabel="正在加载图片" />}
    </View>;
  }
  return (
    <Image
      key={requestKey}
      source={current.source}
      recyclingKey={postId}
      cachePolicy={attempt > 0 ? "none" : publicMedia ? "memory-disk" : "memory"}
      transition={0}
      accessibilityLabel={alt ?? "动态图片"}
      contentFit={contentFit}
      draggable={draggable}
      style={[{ backgroundColor: ui.accentWash }, style]}
      onError={() => {
        resolvedMediaCache.delete(cacheKey);
        onLoadStateChange?.(false);
        setResolved(previous => previous === current ? { key: requestKey } : previous);
      }}
    />
  );
});

const mediaTileImage: ImageStyle = { width: "100%", height: "100%" };
const previewImage: ImageStyle = { width: "100%", height: "100%", backgroundColor: "transparent" };

const PostMediaGrid = memo(function PostMediaGrid({ media, postId, publicMedia, resolveMedia, cacheScope }: {
  media: PostMedia[];
  postId: string;
  publicMedia: boolean;
  resolveMedia?: MediaResolver;
  cacheScope?: string;
}) {
  const s = useCommunityStyles();
  const [previewIndex, setPreviewIndex] = useState<number>();
  const [zoomableByKey, setZoomableByKey] = useState<Record<string, boolean>>({});
  const images = media.filter(item => item.kind === "IMAGE").slice(0, 9);
  const single = images.length === 1 ? images[0] : undefined;
  const ratio = single?.width && single.height ? Math.max(0.75, Math.min(1.8, single.width / single.height)) : 4 / 3;
  const singleStyle = useMemo<ImageStyle>(() => ({
    width: "100%", aspectRatio: ratio, maxHeight: 420, borderRadius: RADIUS.cardInner, overflow: "hidden",
  }), [ratio]);
  const twoCol = images.length === 2 || images.length === 4;
  if (!images.length) return null;

  return (
    <>
      {single ? (
        <Pressable accessibilityRole="button" accessibilityLabel={single.alt ?? "查看大图"} onPress={() => setPreviewIndex(0)}>
          <AuthPostImage path={single.path} alt={single.alt} postId={postId} publicMedia={publicMedia}
            resolveMedia={resolveMedia} cacheScope={cacheScope} style={singleStyle} />
        </Pressable>
      ) : (
        <View style={s.mediaGrid}>
          {images.map((item, idx) => (
            <Pressable
              key={`${item.path}:${idx}`}
              accessibilityRole="button"
              accessibilityLabel={item.alt ?? `查看第 ${idx + 1} 张图片`}
              onPress={() => setPreviewIndex(idx)}
              style={twoCol ? s.mediaTileTwo : s.mediaTileThree}
            >
              <AuthPostImage path={item.path} alt={item.alt} postId={postId} publicMedia={publicMedia}
                resolveMedia={resolveMedia} cacheScope={cacheScope} style={mediaTileImage} />
            </Pressable>
          ))}
        </View>
      )}
      {previewIndex !== undefined && (
        <MediaLightbox
          initialIndex={Math.min(previewIndex, images.length - 1)}
          onClose={() => setPreviewIndex(undefined)}
          items={images.map((item, index) => {
            const itemKey = `${item.path}:${index}`;
            return {
              key: itemKey,
              canZoom: zoomableByKey[itemKey] !== false,
              render: () => (
                <AuthPostImage
                  retryable
                  path={item.path}
                  alt={item.alt}
                  postId={postId}
                  publicMedia={publicMedia}
                  resolveMedia={resolveMedia}
                  cacheScope={cacheScope}
                  contentFit="contain"
                  draggable={false}
                  style={previewImage}
                  onLoadStateChange={ready => {
                    setZoomableByKey(prev => (prev[itemKey] === ready ? prev : { ...prev, [itemKey]: ready }));
                  }}
                />
              ),
            };
          })}
        />
      )}
    </>
  );
});

export const ContentCard = memo(function ContentCard({
  item,
  onActor,
  onDetail,
  onReply,
  onCommentPress,
  onCommentActions,
  onShare,
  onMention,
  onLike,
  onLikers,
  onBookmark,
  commentLiked = false,
  commentLikeCount = 0,
  onCommentLike,
  onTopicPress,
  likeDisabled,
  highlighted,
  resolveMedia,
  cacheScope,
  inFeed = false,
  authorAction,
  flat = false,
  pending = false,
  entranceIndex,
  animateEntrance = false,
}: {
  item: CommunityPost | CommunityComment;
  onActor: () => void;
  onDetail?: () => void;
  onReply?: () => void;
  onCommentPress?: () => void;
  onCommentActions?: () => void;
  onShare?: () => void;
  onMention: (actorId: string) => void;
  onTopicPress?: (topic: string) => void;
  onLike?: () => void;
  onLikers?: () => void;
  onBookmark?: () => void;
  commentLiked?: boolean;
  commentLikeCount?: number;
  onCommentLike?: () => void;
  likeDisabled?: boolean;
  highlighted?: boolean;
  resolveMedia?: MediaResolver;
  cacheScope?: string;
  inFeed?: boolean;
  authorAction?: React.ReactNode;
  flat?: boolean;
  pending?: boolean;
  entranceIndex?: number;
  animateEntrance?: boolean;
}) {
  const { ui } = useSkin();
  const communityStyles = useCommunityStyles();
  const timeText = formatRelativeTime(item.createdAt);
  const sourceLabel = item.source === "AI_AUTONOMOUS" ? "AI 生成" : isExplicitOwnerProxy(item) ? "用户代发" : undefined;
  const subtitle = [timeText, sourceLabel].filter(Boolean).join(" · ");
  const postMedia = "media" in item && Array.isArray(item.media) ? item.media : undefined;
  const publicMedia = "visibility" in item && item.visibility === "PUBLIC";
  const media = postMedia?.length ? (
    <PostMediaGrid media={postMedia} postId={item.id} publicMedia={publicMedia}
      resolveMedia={resolveMedia} cacheScope={cacheScope} />
  ) : null;

  const isComment = "postId" in item;
  const bodySegments = splitBodySegments(item.body, item.mentions);
  const bodyTextStyle = isComment
    ? communityStyles.commentBody
    : flat
      ? communityStyles.detailBody
      : inFeed
        ? communityStyles.feedBody
        : communityStyles.body;
  const replyPrefix = "replyTo" in item && item.replyTo ? (
    <>
      <Text style={communityStyles.commentReplyPrefix}>回复 </Text>
      <Text
        accessibilityRole="link"
        accessibilityLabel={`查看 ${item.replyTo.displayName} 的主页`}
        onPress={event => {
          event.stopPropagation?.();
          if (item.replyTo) onMention(item.replyTo.id);
        }}
        style={{ color: ui.topicInk, fontWeight: "500" }}
      >
        @{item.replyTo.displayName}
      </Text>
      <Text style={communityStyles.commentReplyPrefix}>：</Text>
    </>
  ) : null;
  const body = (
    <Text selectable={!onDetail && !onCommentActions} style={bodyTextStyle}>
      {replyPrefix}
      {bodySegments.map((segment, index) => {
        if (segment.kind === "topic" && onTopicPress
          && (!("topics" in item) || item.topics === undefined || item.topics.some(topic => topic.toLowerCase() === segment.value.toLowerCase()))) {
          return (
            <Text
              key={`${index}-${segment.value}`}
              accessibilityRole="link"
              accessibilityLabel={`搜索话题 ${segment.value}`}
              onPress={event => {
                event.stopPropagation?.();
                onTopicPress(segment.value);
              }}
              style={{ color: ui.topicInk, fontWeight: "500" }}
            >
              {segment.raw}
            </Text>
          );
        }
        if (segment.kind === "mention") {
          return (
            <Text
              key={`${index}-${segment.value}`}
              accessibilityRole={segment.actorId ? "link" : undefined}
              accessibilityLabel={segment.actorId ? `查看 ${segment.value} 的主页` : undefined}
              onPress={segment.actorId ? event => {
                event.stopPropagation?.();
                onMention(segment.actorId!);
              } : undefined}
              style={{ color: ui.topicInk, fontWeight: "500" }}
            >
              {segment.raw}
            </Text>
          );
        }
        return (
          <Text key={index}>{segment.kind === "topic" ? segment.raw : segment.value}</Text>
        );
      })}
    </Text>
  );

  const likeCountNode = "likeCount" in item ? (
    onLikers ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`查看点赞的人（${item.likeCount} 个赞）`}
        onPress={onLikers}
        style={communityStyles.countTrigger}
      >
        <Text style={[communityStyles.actionChipText, item.likedByMe && { color: ui.danger }]}>
          {item.likeCount > 0 ? item.likeCount : ""}
        </Text>
      </Pressable>
    ) : null
  ) : null;
  const bookmarkCount = "bookmarkCount" in item && typeof (item as { bookmarkCount?: unknown }).bookmarkCount === "number"
    ? (item as { bookmarkCount: number }).bookmarkCount
    : ("bookmarkedByMe" in item && item.bookmarkedByMe ? 1 : 0);

  const { skin } = useSkin();
  const isAiAuthor = item.author.kind === "AI";
  const authorIdentityLabel = communityIdentityLabel(item.author.kind);
  const authorAvatar = "avatar" in item.author && typeof (item.author as { avatar?: unknown }).avatar === "string"
    ? (item.author as { avatar?: string }).avatar
    : undefined;
  const silverRim = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.82)";

  const showActions = !pending && (onShare || onLike || onLikers || onBookmark || onDetail || onCommentPress);
  const commentTrigger = onDetail ?? onCommentPress;
  const content = isComment ? (
    <View style={communityStyles.commentLayout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`查看${item.author.displayName}的主页`}
        onPress={onActor}
        style={communityStyles.commentAvatarBtn}
      >
        <StableAvatar
          entityId={item.author.id}
          name={item.author.displayName}
          role={isAiAuthor ? "companion" : "owner"}
          uri={authorAvatar}
          size={30}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={onReply ? `回复 ${item.author.displayName}` : "评论操作"}
        onPress={onReply ?? onCommentActions}
        onLongPress={onCommentActions}
        style={communityStyles.commentRightCol}
      >
        {highlighted && <Text style={communityStyles.meta}>通知指向的评论</Text>}
        <View style={communityStyles.commentHeaderRow}>
          <View style={communityStyles.coaxialAuthorMeta}>
            <Text style={communityStyles.commentAuthor} numberOfLines={1}>{item.author.displayName}</Text>
            {authorIdentityLabel ? (
              <View style={communityStyles.identityPill}>
                <Text style={communityStyles.identityPillText}>{authorIdentityLabel}</Text>
              </View>
            ) : null}
            {subtitle ? <Text style={communityStyles.coaxialTime} numberOfLines={1}>· {subtitle}</Text> : null}
          </View>
          {onCommentLike && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={commentLiked ? "取消点赞评论" : "点赞评论"}
              accessibilityState={{ selected: commentLiked }}
              hitSlop={6}
              onPress={event => {
                event.stopPropagation?.();
                hapticImpactLight();
                onCommentLike();
              }}
              style={({ pressed }) => [communityStyles.commentLikeBtn, pressed && { opacity: 0.7 }]}
            >
              <ReactionIcon
                name={commentLiked ? "heart" : "heart-outline"}
                active={commentLiked}
                color={commentLiked ? ui.danger : ui.secondaryIcon}
                size={13}
              />
              <Text style={[communityStyles.commentLikeCount, commentLiked && { color: ui.danger }]}>
                {commentLikeCount > 0 ? commentLikeCount : ""}
              </Text>
            </Pressable>
          )}
        </View>
        {(item.body.trim().length > 0 || ("replyTo" in item && Boolean(item.replyTo))) && body}
        {item.mentions && item.mentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
          {item.mentions.map(actor => (
            <Pressable key={actor.id} accessibilityRole="link" accessibilityLabel={`查看${actor.displayName}的主页`}
              onPress={event => {
                event.stopPropagation?.();
                onMention(actor.id);
              }} style={communityStyles.actionChip}>
              <Text style={[communityStyles.actionChipText, { color: ui.topicInk, fontWeight: "500" }]}>@{actor.displayName}</Text>
            </Pressable>
          ))}
        </View>}
      </Pressable>
    </View>
  ) : inFeed && !flat ? (
    <View style={communityStyles.feedCoaxialRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`查看${item.author.displayName}的主页`}
        onPress={onActor}
        style={communityStyles.feedAvatarBtn}
      >
        <StableAvatar
          entityId={item.author.id}
          name={item.author.displayName}
          role={isAiAuthor ? "companion" : "owner"}
          uri={authorAvatar}
          size={38}
        />
      </Pressable>
      <View style={communityStyles.feedRightCol}>
        <View style={communityStyles.coaxialHeaderRow}>
          <View style={communityStyles.coaxialAuthorMeta}>
            <Text style={communityStyles.author} numberOfLines={1}>{item.author.displayName}</Text>
            {authorIdentityLabel ? (
              <View style={communityStyles.identityPill}>
                <Text style={communityStyles.identityPillText}>{authorIdentityLabel}</Text>
              </View>
            ) : null}
            {subtitle ? <Text style={communityStyles.coaxialTime} numberOfLines={1}>· {subtitle}</Text> : null}
          </View>
          {pending ? (
            <DewdropLoader size="sm" accessibilityLabel="正在发布动态" />
          ) : "visibility" in item && (item.visibility === "PRIVATE" || item.visibility === "FOLLOWERS") && (
            <Text style={communityStyles.coaxialVisibility}>{POST_VISIBILITY_LABELS[item.visibility]}</Text>
          )}
        </View>
        {item.body.trim().length > 0 && (
          onDetail ? <Pressable onPress={onDetail} accessible={false}>{body}</Pressable> : body
        )}
        {media}
        {item.mentions && item.mentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
          {item.mentions.map(actor => (
            <Pressable key={actor.id} accessibilityRole="link" accessibilityLabel={`查看${actor.displayName}的主页`}
              onPress={() => onMention(actor.id)} style={communityStyles.actionChip}>
              <Text style={[communityStyles.actionChipText, { color: ui.topicInk, fontWeight: "500" }]}>@{actor.displayName}</Text>
            </Pressable>
          ))}
        </View>}
        {showActions && <View pointerEvents="box-none"
          style={[communityStyles.cardFooter, communityStyles.feedCardFooter]}>
          {(onLike || onLikers) && "likeCount" in item && (
            <View pointerEvents="box-none" style={communityStyles.actionGroup}>
              {onLike && (
                <PressableScale
                  haptic="impactLight"
                  accessibilityRole="button"
                  accessibilityLabel={item.likedByMe ? "取消点赞" : "点赞"}
                  accessibilityState={{ selected: item.likedByMe, disabled: likeDisabled }}
                  disabled={likeDisabled}
                  onPress={onLike}
                  style={communityStyles.reactionBtn}
                  contentStyle={communityStyles.actionChipInner}
                >
                  <ReactionIcon
                    name={item.likedByMe ? "heart" : "heart-outline"}
                    active={Boolean(item.likedByMe)}
                    color={item.likedByMe ? ui.danger : ui.secondaryIcon}
                    size={15}
                  />
                  {!onLikers && (
                    <View style={communityStyles.countSlot}>
                      <Text style={[communityStyles.actionChipText, item.likedByMe && { color: ui.danger }]}>
                        {item.likeCount > 0 ? item.likeCount : ""}
                      </Text>
                    </View>
                  )}
                </PressableScale>
              )}
              {likeCountNode}
            </View>
          )}
          {onBookmark && "bookmarkedByMe" in item && (
            <PressableScale
              haptic="impactLight"
              accessibilityRole="button"
              accessibilityLabel={item.bookmarkedByMe ? "取消收藏" : "收藏动态"}
              accessibilityState={{ selected: item.bookmarkedByMe, disabled: likeDisabled }}
              disabled={likeDisabled}
              onPress={onBookmark}
              style={communityStyles.actionItem}
              contentStyle={communityStyles.actionChipInner}
            >
              <ReactionIcon
                name={item.bookmarkedByMe ? "bookmark" : "bookmark-outline"}
                active={Boolean(item.bookmarkedByMe)}
                color={item.bookmarkedByMe ? ui.topicInk : ui.secondaryIcon}
                size={14}
              />
              <View style={communityStyles.countSlot}>
                <Text style={[communityStyles.actionChipText, item.bookmarkedByMe && { color: ui.topicInk }]}>
                  {bookmarkCount > 0 ? bookmarkCount : ""}
                </Text>
              </View>
            </PressableScale>
          )}
          {commentTrigger && "commentsCount" in item && (
            <PressableScale
              haptic="impactLight"
              accessibilityRole="button"
              accessibilityLabel={`查看评论（${item.commentsCount}）`}
              onPress={commentTrigger}
              style={communityStyles.actionItem}
              contentStyle={communityStyles.actionChipInner}
            >
              <Ionicons name="chatbubble-outline" size={15} color={ui.secondaryIcon} />
              <View style={communityStyles.countSlot}>
                <Text style={communityStyles.actionChipText}>
                  {item.commentsCount > 0 ? item.commentsCount : ""}
                </Text>
              </View>
            </PressableScale>
          )}
          {onShare ? (
            <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="分享动态"
              onPress={onShare} style={communityStyles.shareActionSlot} contentStyle={communityStyles.feedCardAction}>
              <Ionicons name="paper-plane-outline" size={15} style={opticalIcon("paper-plane-outline", 15)} color={ui.secondaryIcon} />
            </PressableScale>
          ) : <View style={communityStyles.sharePlaceholder} />}
        </View>}
      </View>
    </View>
  ) : (
    <View style={communityStyles.cardInner}>
      {highlighted && <Text style={communityStyles.meta}>通知指向的评论</Text>}
      <View style={communityStyles.coaxialHeaderRow}>
        <View style={communityStyles.coaxialAuthorBtn}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`查看${item.author.displayName}的主页`}
            onPress={onActor}
            style={flat ? communityStyles.detailAvatarBtn : communityStyles.feedAvatarBtn}
          >
            <StableAvatar
              entityId={item.author.id}
              name={item.author.displayName}
              role={isAiAuthor ? "companion" : "owner"}
              uri={authorAvatar}
              size={flat ? 40 : 38}
            />
          </Pressable>
          <View style={communityStyles.coaxialAuthorMeta}>
            <Text style={communityStyles.author} numberOfLines={1}>{item.author.displayName}</Text>
            {authorIdentityLabel ? (
              <View style={communityStyles.identityPill}>
                <Text style={communityStyles.identityPillText}>{authorIdentityLabel}</Text>
              </View>
            ) : null}
            {subtitle ? <Text style={communityStyles.coaxialTime} numberOfLines={1}>· {subtitle}</Text> : null}
          </View>
        </View>
        {pending ? (
          <DewdropLoader size="sm" accessibilityLabel="正在发布动态" />
        ) : "visibility" in item && (item.visibility === "PRIVATE" || item.visibility === "FOLLOWERS") && (
          <Text style={communityStyles.coaxialVisibility}>{POST_VISIBILITY_LABELS[item.visibility]}</Text>
        )}
        {authorAction}
      </View>
      {item.body.trim().length > 0 && (
        onDetail ? <Pressable onPress={onDetail} accessible={false}>{body}</Pressable> : body
      )}
      {media}
      {item.mentions && item.mentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
        {item.mentions.map(actor => (
          <Pressable key={actor.id} accessibilityRole="link" accessibilityLabel={`查看${actor.displayName}的主页`}
            onPress={() => onMention(actor.id)} style={communityStyles.actionChip}>
            <Text style={[communityStyles.actionChipText, { color: ui.topicInk, fontWeight: "500" }]}>@{actor.displayName}</Text>
          </Pressable>
        ))}
      </View>}
      {showActions && <View pointerEvents="box-none"
        style={[communityStyles.cardFooter, inFeed && communityStyles.feedCardFooter, flat && communityStyles.flatFooter]}>
        {(onLike || onLikers) && "likeCount" in item && (
          <View pointerEvents="box-none" style={communityStyles.actionGroup}>
            {onLike && (
              <PressableScale
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel={item.likedByMe ? "取消点赞" : "点赞"}
                accessibilityState={{ selected: item.likedByMe, disabled: likeDisabled }}
                disabled={likeDisabled}
                onPress={onLike}
                style={communityStyles.reactionBtn}
                contentStyle={communityStyles.actionChipInner}
              >
                <ReactionIcon
                  name={item.likedByMe ? "heart" : "heart-outline"}
                  active={Boolean(item.likedByMe)}
                  color={item.likedByMe ? ui.danger : ui.secondaryIcon}
                  size={15}
                />
                {!onLikers && (
                  <View style={communityStyles.countSlot}>
                    <Text style={[communityStyles.actionChipText, item.likedByMe && { color: ui.danger }]}>
                      {item.likeCount > 0 ? item.likeCount : ""}
                    </Text>
                  </View>
                )}
              </PressableScale>
            )}
            {likeCountNode}
          </View>
        )}
        {onBookmark && "bookmarkedByMe" in item && (
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel={item.bookmarkedByMe ? "取消收藏" : "收藏动态"}
            accessibilityState={{ selected: item.bookmarkedByMe, disabled: likeDisabled }}
            disabled={likeDisabled}
            onPress={onBookmark}
            style={communityStyles.actionItem}
            contentStyle={communityStyles.actionChipInner}
          >
            <ReactionIcon
              name={item.bookmarkedByMe ? "bookmark" : "bookmark-outline"}
              active={Boolean(item.bookmarkedByMe)}
              color={item.bookmarkedByMe ? ui.topicInk : ui.secondaryIcon}
              size={14}
            />
            <View style={communityStyles.countSlot}>
              <Text style={[communityStyles.actionChipText, item.bookmarkedByMe && { color: ui.topicInk }]}>
                {bookmarkCount > 0 ? bookmarkCount : ""}
              </Text>
            </View>
          </PressableScale>
        )}
        {commentTrigger && "commentsCount" in item && (
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel={`查看评论（${item.commentsCount}）`}
            onPress={commentTrigger}
            style={communityStyles.actionItem}
            contentStyle={communityStyles.actionChipInner}
          >
            <Ionicons name="chatbubble-outline" size={15} color={ui.secondaryIcon} />
            <View style={communityStyles.countSlot}>
              <Text style={communityStyles.actionChipText}>
                {item.commentsCount > 0 ? item.commentsCount : ""}
              </Text>
            </View>
          </PressableScale>
        )}
        {onShare ? (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="分享动态"
            onPress={onShare} style={communityStyles.shareActionSlot} contentStyle={communityStyles.feedCardAction}>
            <Ionicons name="paper-plane-outline" size={15} style={opticalIcon("paper-plane-outline", 15)} color={ui.secondaryIcon} />
          </PressableScale>
        ) : <View style={communityStyles.sharePlaceholder} />}
      </View>}
    </View>
  );

  const cardStyle = [
    flat
      ? communityStyles.flatContent
      : inFeed
        ? [communityStyles.feedCard, { borderBottomColor: ui.line }]
        : [communityStyles.card, { borderWidth: 0.5, borderColor: silverRim }],
    highlighted && communityStyles.flatHighlight,
    onCommentActions && communityStyles.commentActionCard,
  ];
  const reducedMotion = useReducedMotion();
  const shouldStagger = (animateEntrance || (inFeed && entranceIndex !== undefined && entranceIndex < 6)) && !reducedMotion;
  const enterOpacity = useRef(new Animated.Value(shouldStagger ? 0 : 1)).current;
  const enterY = useRef(new Animated.Value(shouldStagger ? 10 : 0)).current;

  useEffect(() => {
    if (!shouldStagger) return;
    const native = Platform.OS !== "web";
    const delayMs = animateEntrance ? 0 : (entranceIndex ?? 0) * 45;
    const anim = Animated.parallel([
      Animated.timing(enterOpacity, {
        toValue: 1,
        duration: 180,
        delay: delayMs,
        useNativeDriver: native,
      }),
      Animated.timing(enterY, {
        toValue: 0,
        duration: 200,
        delay: delayMs,
        useNativeDriver: native,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [animateEntrance, enterOpacity, enterY, entranceIndex, shouldStagger]);

  if (isComment) {
    const commentNode = <View style={cardStyle}>{content}</View>;
    if (!shouldStagger) return commentNode;
    return (
      <Animated.View style={{ opacity: enterOpacity, transform: [{ translateY: enterY }] }}>
        {commentNode}
      </Animated.View>
    );
  }

  const cardNode = !onDetail && !onReply && !onCommentActions ? <View style={cardStyle}>{content}</View> : (
    <PressableScale
      variant="card"
      haptic="selection"
      onPress={onDetail ?? onReply ?? onCommentActions}
      onLongPress={onCommentActions}
      accessibilityRole="button"
      accessibilityLabel={onDetail ? "查看动态详情" : onReply ? "回复评论" : "评论操作"}
      accessibilityActions={onCommentActions ? [{ name: "comment-actions", label: "更多评论操作" }] : undefined}
      onAccessibilityAction={onCommentActions ? event => {
        if (event.nativeEvent.actionName === "comment-actions") onCommentActions();
      } : undefined}
      contentStyle={cardStyle}
    >
      {content}
    </PressableScale>
  );

  if (!shouldStagger) return cardNode;
  return (
    <Animated.View style={{ opacity: enterOpacity, transform: [{ translateY: enterY }] }}>
      {cardNode}
    </Animated.View>
  );
});

export function SecondaryHeading({ title }: { title: string }) {
  const communityStyles = useCommunityStyles();
  return (
    <View style={communityStyles.heading}>
      <Text accessibilityRole="header" style={communityStyles.title}>{title}</Text>
    </View>
  );
}

export function useCommunityStyles() { return useThemedStyles(createCommunityStyles); }

export const createCommunityStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  communityPage: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 8, paddingBottom: 48, gap: 12 },
  feedContent: { paddingBottom: CHROME.scrollBottomClearance },
  heading: { paddingVertical: 4, backgroundColor: "transparent" },
  title: { fontSize: 24, fontWeight: "700", color: ui.ink, letterSpacing: -0.3 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    minHeight: 38,
    justifyContent: "center",
    alignItems: "center",
  },
  glassFilter: { backgroundColor: "transparent", borderWidth: 0, overflow: "hidden" },
  selected: { backgroundColor: ui.accentWash, borderColor: ui.muted, borderWidth: 0.5 },
  primaryBtn: { backgroundColor: ui.primaryFill, borderColor: ui.primaryBorder, borderWidth: 1, overflow: "hidden" },
  buttonText: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  selectedText: { color: ui.ink, fontWeight: "700" },
  primaryText: { color: ui.primaryInk, fontWeight: "600" },
  card: {
    backgroundColor: ui.white,
    padding: CHROME.screenInset,
    borderRadius: RADIUS.cardOuter,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    gap: 10,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
  },
  flatContent: { gap: 8 },
  flatHighlight: { backgroundColor: ui.accentWash, borderRadius: RADIUS.cardInner },
  flatFooter: { borderTopWidth: 0, paddingTop: 0 },
  feedCard: {
    backgroundColor: "transparent",
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: 13,
    borderBottomWidth: 0.5,
  },
  feedCoaxialRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  feedRightCol: { flex: 1, minWidth: 0, gap: 6 },
  feedBody: { fontSize: 14.5, lineHeight: 21, color: ui.ink },
  actorEntry: { alignSelf: "flex-start", maxWidth: "100%" },
  actorRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  actorTextWrap: { flex: 1, minWidth: 0 },
  actorNameLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  identityPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.chip,
    backgroundColor: ui.background[0],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  identityPillText: { fontSize: 10.5, fontWeight: "500", color: ui.muted },
  author: { fontSize: 15, color: ui.ink, fontWeight: "600", flexShrink: 1 },
  meta: { fontSize: 11.5, color: ui.muted, lineHeight: 17, marginTop: 1 },
  body: { fontSize: 15, lineHeight: 23, color: ui.ink },
  detailBody: { fontSize: 16, lineHeight: 25, color: ui.ink },
  commentLayout: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  commentAvatarBtn: { width: 30, height: 30, borderRadius: 15, overflow: "hidden", marginTop: 1, flexShrink: 0 },
  commentRightCol: { flex: 1, minWidth: 0, gap: 4 },
  commentHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  commentAuthor: { fontSize: 13.5, color: ui.ink, fontWeight: "600", flexShrink: 1 },
  commentLikeBtn: { flexDirection: "row", alignItems: "center", gap: 3, minWidth: 32, justifyContent: "flex-end", paddingVertical: 2 },
  commentLikeCount: { fontSize: 11.5, color: ui.muted, fontWeight: "500", fontVariant: ["tabular-nums"], minWidth: 12, textAlign: "left" },
  commentBody: { fontSize: 14, lineHeight: 20, color: ui.ink },
  commentReplyPrefix: { fontSize: 14, lineHeight: 20, color: ui.muted },
  cardInner: { gap: 7 },
  coaxialHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  coaxialAuthorBtn: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  feedAvatarBtn: { width: 38, height: 38, borderRadius: 19, overflow: "hidden", flexShrink: 0 },
  detailAvatarBtn: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", flexShrink: 0 },
  coaxialAuthorMeta: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 },
  coaxialTime: { fontSize: 12, color: ui.muted, flexShrink: 1 },
  coaxialVisibility: { fontSize: 11, color: ui.muted, flexShrink: 0 },
  cardFooter: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.line,
  },
  cardFooterLeft: { flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 24, flexShrink: 0 },
  shareArrow: { transform: [{ rotate: "45deg" }] },
  commentActionCard: { paddingVertical: SPACING.concentricPadding / 2 },
  cardFooterRight: { marginLeft: "auto", flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 10, flexShrink: 0 },
  shareActionSlot: { flexShrink: 0, alignItems: "flex-end", justifyContent: "center" },
  sharePlaceholder: { width: 26, flexShrink: 0 },
  feedCardFooter: { columnGap: 8, marginTop: 0, paddingTop: 4, borderTopWidth: 0 },
  feedCardActions: { gap: 24, flexWrap: "nowrap", alignItems: "center" },
  actionGroup: { flexDirection: "row", alignItems: "center", minWidth: 38, flexShrink: 0 },
  actionItem: { minWidth: 38, minHeight: 34, flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 2 },
  countSlot: { minWidth: 16 },
  reactionBtn: { minHeight: 34, minWidth: 26, alignItems: "center", justifyContent: "center", paddingHorizontal: 2 },
  countTrigger: { minWidth: 16, minHeight: 34, justifyContent: "center", paddingLeft: 2, paddingRight: 4 },
  feedCardAction: { minHeight: 36, minWidth: 26, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  actionChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 4, paddingHorizontal: 2 },
  actionChipInner: { flexDirection: "row", alignItems: "center", gap: 5 },
  actionChipText: { fontSize: 12.5, color: ui.muted, fontWeight: "500", fontVariant: ["tabular-nums"] },
  input: {
    minHeight: 110,
    textAlignVertical: "top",
    backgroundColor: ui.white,
    borderWidth: 1,
    borderColor: ui.line,
    borderRadius: 16,
    padding: 14,
    fontSize: 15,
    color: ui.ink,
  },
  error: { color: ui.danger, fontSize: 13, lineHeight: 20 },
  mediaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  mediaTileTwo: { width: "48.5%", aspectRatio: 1, borderRadius: RADIUS.cardInner, overflow: "hidden" },
  mediaTileThree: { width: "31.8%", aspectRatio: 1, borderRadius: RADIUS.cardInner, overflow: "hidden" },
});
