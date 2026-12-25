import { useEffect, useState } from "react";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { communityRequestKey } from "../utils/keys.ts";
import type { FollowTarget } from "./detailSnapshot";
import { followLabel } from "./social-display";
import type { CommunityPageState } from "./useCommunityPage";

/** Following the one a page is about, or who wrote its post. `refreshes`: how often the page was pulled down. */
export function useFollow({ client, viewer, visible, social, own, busy, busyRef, mutate, error, setError, onFollowsChanged }: CommunityPageState, { person, refreshes, onFollowed }: {
  person?: FollowTarget;
  refreshes: number;
  onFollowed: (person: FollowTarget, following: boolean) => void;
}) {
  const [unfollow, setUnfollow] = useState<FollowTarget>();
  const [mutualId, setMutualId] = useState(() => person && social.followers.has(person.id) ? person.id : undefined);
  const followingId = person?.following && !person.isSelf ? person.id : undefined;
  useEffect(() => {
    setMutualId(followingId && social.followers.has(followingId) ? followingId : undefined);
    if (!visible || !client || !followingId || !own?.followersCount || own.followsYou !== undefined) return;
    let current = true;
    const subject = { kind: viewer.kind, id: viewer.id };
    void social.among(client, subject, "followers", [followingId], () => current).then(followers => {
      if (current) setMutualId(followers.has(followingId) ? followingId : undefined);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [visible, client, social, followingId, viewer.kind, viewer.id, own?.followersCount, own?.followsYou, refreshes]);

  function change(target: FollowTarget) {
    if (!client || target.isSelf || busyRef.current) return;
    void mutate(() => client.follow(viewer, target.id, !target.following, communityRequestKey()), {
      write: target.following ? "取关" : "关注", after: onFollowsChanged,
      success: ({ following }) => {
        setUnfollow(undefined);
        social.wrote(target.id, following);
        onFollowed(target, following);
      },
    });
  }

  return {
    action: person && !person.isSelf ? {
      label: followLabel(person.following, person.followsYou ?? mutualId === person.id), selected: person.following,
      disabled: busy || (!person.following && !own?.canPublish),
      onPress: () => {
        setError("");
        if (person.following) setUnfollow(person);
        else change(person);
      },
    } : undefined,
    asking: unfollow !== undefined,
    sheet: <GlassConfirmSheet visible={Boolean(unfollow)} title="取消关注？" busy={busy}
      message={error || `将不再关注「${unfollow?.displayName ?? ""}」。`} confirmLabel="取消关注" cancelLabel="保留关注"
      onClose={() => { if (!busy) { setUnfollow(undefined); setError(""); } }}
      onConfirm={() => { if (unfollow) change(unfollow); }} />,
  };
}
