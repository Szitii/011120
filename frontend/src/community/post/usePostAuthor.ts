import { useEffect, useRef, useState } from "react";
import type { CommunityPost } from "../../../../contracts/community.ts";
import { ownCompanion } from "../social-display";
import type { CommunityPageState } from "../useCommunityPage";
import { useFollow } from "../useFollow";
import type { PageRead } from "../usePageRead";

/** Who wrote the post, seen from the viewer: themselves, one of their companions, or somebody to follow. */
export function usePostAuthor(page: CommunityPageState, post: CommunityPost | undefined, { revision, follows, refreshes }: PageRead) {
  const { client, viewer, visible, social, own, ownedCompanions, setNotice } = page;
  const [profile, setProfile] = useState(() => social.author(post?.author));
  const [failed, setFailed] = useState(false);
  const authorId = post?.author.id;
  const isOwn = Boolean(post?.canDelete || (own && authorId === own.id));
  // Somebody was followed on another page.
  useEffect(() => { setProfile(previous => previous && social.latest(previous)); }, [social, follows]);

  const read = useRef("");
  useEffect(() => {
    const key = JSON.stringify([authorId, revision, refreshes]);
    if (!visible || !client || !authorId || isOwn || read.current === key) return;
    let current = true;
    setFailed(false);
    const version = social.writes;
    void client.profile({ kind: viewer.kind, id: viewer.id }, authorId).then(result => {
      if (!current) return;
      read.current = key;
      if (version !== social.writes) return;
      social.heard(result);
      setProfile(result);
    }).catch(() => {
      if (!current) return;
      setFailed(true);
      setNotice("暂时无法读取关注状态，请下拉刷新。");
    });
    return () => { current = false; };
  }, [visible, authorId, isOwn, client, viewer.kind, viewer.id, revision, refreshes]);

  const follow = useFollow(page, {
    person: authorId && profile?.id === authorId ? profile : undefined, refreshes,
    onFollowed: (person, following) => setProfile({ ...person, following }),
  });
  return { isOwn, companion: isOwn ? undefined : ownCompanion(ownedCompanions, post?.author), follow, failed };
}
