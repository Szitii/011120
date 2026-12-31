import { formatChineseRelativeDate } from "../utils/dateFormat";
import { opticalIcon } from "../components/optical-icon";
import { useSkin } from "../theme/SkinProvider";
import { memo, useEffect, useMemo, useRef } from "react";
import { Animated, Platform, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CommunityComment, CommunityPost } from "../../../contracts/community.ts";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { motionTokens, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { isExplicitOwnerProxy } from "./postSource";
import { splitBodySegments, needsFeedPreview, unlinkedMentions } from "./topics";
import type { MediaResolver } from "./PostImage";
import { useCommunityStyles } from "../components/kit";
import { PostMediaGrid } from "./PostMediaGrid";
import { POST_VISIBILITY_LABELS } from "./visibility-labels";

function formatRelativeTime(iso: string): string {
  return formatChineseRelativeDate(iso);
}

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
  const postMedia = "media" in item && Array.isArray(item.media) ? item.media : undefined;
  const publicMedia = "visibility" in item && item.visibility === "PUBLIC";
  const media = postMedia?.length ? (
    <PostMediaGrid media={postMedia} postId={item.id} publicMedia={publicMedia}
      resolveMedia={resolveMedia} cacheScope={cacheScope} />
  ) : null;

  const isComment = "postId" in item;
  const bodySegments = useMemo(() => splitBodySegments(item.body, item.mentions), [item.body, item.mentions]);
  const preview = inFeed && !!onDetail && !isComment && needsFeedPreview(item.body);
  const extraMentions = preview ? item.mentions : unlinkedMentions(item.mentions ?? [], bodySegments);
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
    <Text selectable={!onDetail && !onCommentActions} numberOfLines={preview ? 8 : undefined} style={bodyTextStyle}>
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
    onLikers && item.likeCount > 0 ? (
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
    : 0;

  const { skin } = useSkin();
  const isAiAuthor = item.author.kind === "AI";
  const feedOrigin = isAiAuthor
    ? ["家机", sourceLabel].filter(Boolean).join(" · ") : sourceLabel;
  const subtitle = [timeText, feedOrigin].filter(Boolean).join(" · ");
  const authorAvatar = "avatar" in item.author && typeof (item.author as { avatar?: unknown }).avatar === "string"
    ? (item.author as { avatar?: string }).avatar
    : undefined;
  const silverRim = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.82)";

  const showActions = !pending && (onShare || onLike || onLikers || onBookmark || onDetail || onCommentPress);
  const commentTrigger = onDetail ?? onCommentPress;
  const postActions = !isComment && showActions && <View pointerEvents="box-none"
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
            style={[communityStyles.reactionBtn, !likeCountNode && communityStyles.singleAction]}
            contentStyle={communityStyles.actionChipInner}
          >
            <ReactionIcon
              name={item.likedByMe ? "heart" : "heart-outline"}
              active={Boolean(item.likedByMe)}
              color={item.likedByMe ? ui.danger : ui.secondaryIcon}
              size={18}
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
          size={17}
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
        <Ionicons name="chatbubble-outline" size={18} color={ui.secondaryIcon} />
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
        <Ionicons name="paper-plane-outline" size={18} style={opticalIcon("paper-plane-outline", 18)} color={ui.secondaryIcon} />
      </PressableScale>
    ) : <View style={communityStyles.sharePlaceholder} />}
  </View>;
  const content = isComment ? (
    <View style={communityStyles.commentLayout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`查看${item.author.displayName}的主页`, feedOrigin].filter(Boolean).join("，")}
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
        {highlighted && <Text style={communityStyles.meta}>来自通知的评论</Text>}
        <View style={communityStyles.commentHeaderRow}>
          <View style={communityStyles.coaxialAuthorMeta}>
            <Text style={communityStyles.commentAuthor} numberOfLines={1}>{item.author.displayName}</Text>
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
        {extraMentions && extraMentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
          {extraMentions.map(actor => (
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
    <View style={communityStyles.feedStack}>
      <View style={communityStyles.coaxialHeaderRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[`查看${item.author.displayName}的主页`, feedOrigin].filter(Boolean).join("，")}
          onPress={onActor}
          style={communityStyles.coaxialAuthorBtn}
        >
          <StableAvatar
            entityId={item.author.id}
            name={item.author.displayName}
            role={isAiAuthor ? "companion" : "owner"}
            uri={authorAvatar}
            size={42}
          />
          <View style={[communityStyles.actorTextWrap, communityStyles.feedAuthor]}>
            <Text style={communityStyles.author} numberOfLines={1}>{item.author.displayName}</Text>
            <Text style={communityStyles.feedTime}>
              {[subtitle, !pending && "visibility" in item && item.visibility !== "PUBLIC" &&
                POST_VISIBILITY_LABELS[item.visibility]].filter(Boolean).join(" · ")}
            </Text>
          </View>
        </Pressable>
        {pending && <DewdropLoader size="sm" accessibilityLabel="正在发布动态" />}
      </View>
      {item.body.trim().length > 0 && (
        onDetail ? <Pressable onPress={onDetail} accessible={false}>{body}</Pressable> : body
      )}
      {preview && <Text style={communityStyles.readMore} onPress={onDetail}>阅读全文</Text>}
      {media}
      {extraMentions && extraMentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
        {extraMentions.map(actor => (
          <Pressable key={actor.id} accessibilityRole="link" accessibilityLabel={`查看${actor.displayName}的主页`}
            onPress={() => onMention(actor.id)} style={communityStyles.actionChip}>
            <Text style={[communityStyles.actionChipText, { color: ui.topicInk, fontWeight: "500" }]}>@{actor.displayName}</Text>
          </Pressable>
        ))}
      </View>}
      {postActions}
    </View>
  ) : (
    <View style={communityStyles.cardInner}>
      {highlighted && <Text style={communityStyles.meta}>来自通知的评论</Text>}
      <View style={communityStyles.coaxialHeaderRow}>
        <View style={communityStyles.coaxialAuthorBtn}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[`查看${item.author.displayName}的主页`, feedOrigin].filter(Boolean).join("，")}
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
          <View style={[communityStyles.actorTextWrap, communityStyles.feedAuthor]}>
            <Text style={communityStyles.author} numberOfLines={1}>{item.author.displayName}</Text>
            {!!subtitle && <Text style={communityStyles.feedTime}>{subtitle}</Text>}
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
      {extraMentions && extraMentions.length > 0 && <View pointerEvents="box-none" style={communityStyles.row}>
        {extraMentions.map(actor => (
          <Pressable key={actor.id} accessibilityRole="link" accessibilityLabel={`查看${actor.displayName}的主页`}
            onPress={() => onMention(actor.id)} style={communityStyles.actionChip}>
            <Text style={[communityStyles.actionChipText, { color: ui.topicInk, fontWeight: "500" }]}>@{actor.displayName}</Text>
          </Pressable>
        ))}
      </View>}
      {postActions}
    </View>
  );

  const cardStyle = [
    flat
      ? communityStyles.flatContent
      : inFeed
        ? communityStyles.feedCard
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
      accessibilityLabel={onDetail ? [item.author.displayName, feedOrigin, item.body, "查看动态详情"].filter(Boolean).join("，") : onReply ? "回复评论" : "评论操作"}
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
