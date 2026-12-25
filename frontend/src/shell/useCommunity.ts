import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { CommunityProfile } from "../../../contracts/community";
import { clearPostMedia } from "../community/PostImage";
import { createPostStore } from "../community/postReactionStore";
import type { ClientApi } from "../contracts";
import type { useIdentity } from "./useIdentity";
import { useViewerState } from "./useViewerState";

/** What the community's pages share: the posts already read, and the news that something changed on one of them. */
export function useCommunity({ api, identity: { authenticatedOwner, viewer, viewerKey, unconfirmed }, generation }: {
  api: ClientApi;
  identity: Pick<ReturnType<typeof useIdentity>, "authenticatedOwner" | "viewer" | "viewerKey" | "unconfirmed">;
  generation: number | undefined;
}) {
  const { community } = api;
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => setRevision(value => value + 1), []);
  const [followRevision, setFollowRevision] = useState(0);
  const followsChanged = useCallback(() => setFollowRevision(value => value + 1), []);
  // What the pages read without a network has failed. With the server's answer they read again.
  useEffect(() => unconfirmed ? changed : undefined, [unconfirmed, changed]);

  const posts = useMemo(() => createPostStore(JSON.stringify([authenticatedOwner, viewerKey, generation]), viewerKey),
    [authenticatedOwner, viewerKey, generation, api]);
  useLayoutEffect(() => () => {
    posts.reset();
    clearPostMedia();
  }, [posts]);

  /** The active identity as the feed last had it. */
  const [author, setAuthor] = useViewerState<CommunityProfile>(viewerKey);
  /** The picture of a post that was shared into a chat, if this identity may still see it. */
  const sharedImage = useCallback(async (postId: string, path: string) => {
    if (!community?.postMediaSource || !viewer) return;
    const { post } = await community.detail(viewer, postId);
    if (post.media?.some(media => media.kind === "IMAGE" && media.path === path)) return community.postMediaSource(path);
  }, [community, viewer]);

  return { revision, changed, followRevision, followsChanged, posts, author, setAuthor, sharedImage };
}
