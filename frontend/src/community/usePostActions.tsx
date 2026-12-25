import { useLayoutEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import type { CommunityActor, CommunityComment, CommunityPost } from "../../../contracts/community.ts";
import { ApiProblemError, reactionErrorMessage } from "../api/errors.ts";
import type { OwnerCompanionSummary } from "../contracts";
import { CommunityShareSheet } from "./CommunityShareSheet";
import { CommunityPostCard } from "./feed/PostCard";
import { clearPostMedia } from "./PostImage.tsx";
import type { PostStore } from "./postReactionStore";
import { shareOf, type CommunityShare } from "./share-message";
import { buildPostShareUrl } from "./share-url";
import type { CommunityPageState } from "./useCommunityPage";

const EMPTY_OWNED_COMPANIONS: OwnerCompanionSummary[] = [];

/** The server does not show this post to the viewer any more: what was kept of it goes. After a 401 that is everything. */
export function dropPost(store: PostStore, status: number, id: string) {
  if (status === 401) store.reset();
  else store.forget(id);
  clearPostMedia(status === 401 ? undefined : id);
}

/** What can be done with a post wherever it is shown: like it, keep it, pass it on, open it or whoever is in it. */
export function usePostActions(page: CommunityPageState, { posts, loading, inFeed, onGone, onUnkept }: {
  posts: readonly CommunityPost[];
  loading: boolean;
  inFeed: boolean;
  onGone?: () => void;
  /** Not among the kept ones any more, and the server said so. */
  onUnkept?: (id: string) => void;
}) {
  const { client, viewer, store, active, busy, identityGuard, navigate, onTopicPress, setError, setNotice, shareChatClient, shareDmClient } = page;
  const [shareTarget, setShareTarget] = useState<CommunityShare & { inAppOnly: boolean }>();

  function openActor(id: string, snapshot?: CommunityActor) {
    navigate({ type: "profile", id, snapshot: snapshot ?? posts.find(post => post.author.id === id)?.author });
  }

  function reactionFailed(error: unknown, id: string, action: Parameters<typeof reactionErrorMessage>[2]) {
    if (error instanceof ApiProblemError && (error.status === 404 || error.status === 401)) {
      dropPost(store, error.status, id);
      if (active.current) onGone?.();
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
      if (tx.settle(result) && !result.bookmarked && active.current) onUnkept?.(post.id);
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

  function openShareSheet(post: CommunityPost, comment?: CommunityComment) {
    const inAppOnly = post.visibility !== "PUBLIC";
    if (inAppOnly && !(shareChatClient || shareDmClient)) return;
    Keyboard.dismiss();
    setNotice("");
    setShareTarget({ inAppOnly, ...shareOf(post, comment) });
  }

  const actions = useRef({ openActor, navigate, toggleLike, toggleBookmark, onTopicPress, openShareSheet });
  useLayoutEffect(() => {
    actions.current = { openActor, navigate, toggleLike, toggleBookmark, onTopicPress, openShareSheet };
  });

  function renderPost(post: CommunityPost, entranceIndex?: number) {
    const isPending = store.isOptimisticPostPending(post.id);
    return <CommunityPostCard key={store.getStablePostRenderKey(post.id)} post={post} actions={actions}
      cacheScope={store.scope} resolveMedia={client?.postMediaSource}
      canLike={!isPending && Boolean(client?.like)} canLikers={!isPending && Boolean(client?.likers)}
      canBookmark={!isPending && Boolean(client?.bookmark)}
      disabled={busy || loading || isPending} inFeed={inFeed} pending={isPending} entranceIndex={entranceIndex} />;
  }

  return {
    openActor, toggleLike, toggleBookmark, openShareSheet, renderPost,
    shareSheet: shareTarget && (
      <CommunityShareSheet target={shareTarget} inAppOnly={shareTarget.inAppOnly}
        permalink={shareTarget.inAppOnly ? undefined : buildPostShareUrl(shareTarget.postId)}
        client={shareChatClient} dms={shareDmClient} directoryClient={client} viewer={viewer} owned={page.ownedCompanions ?? EMPTY_OWNED_COMPANIONS}
        groupSendEnabled={page.groupSendEnabled ?? false} onClose={() => setShareTarget(undefined)} onNotice={setNotice} />
    ),
  };
}
