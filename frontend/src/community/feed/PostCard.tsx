import type { CommunityActor } from "../../../../contracts/community";
import { useCallback, useMemo, memo, type RefObject } from "react";
import type { CommunityPost } from "../../../../contracts/community.ts";
import type { CommunityClient } from "../client.ts";
import type { CommunityTarget } from "../../state/navigation";
import { ContentCard } from "../ContentCard.tsx";

type PostActions = {
  openActor: (actorId: string, snapshot?: CommunityActor) => void;
  navigate: (target: CommunityTarget) => void;
  toggleLike: (post: CommunityPost) => void;
  toggleBookmark: (post: CommunityPost) => void;
  openShareSheet: (post: CommunityPost) => void;
  onTopicPress?: (topic: string) => void;
};

export const CommunityPostCard = memo(function CommunityPostCard({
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
