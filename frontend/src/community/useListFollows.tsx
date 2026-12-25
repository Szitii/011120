import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import { communityWriteMessage, safeClientMessage } from "../api/errors";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { communityRequestKey } from "../utils/keys";
import type { CommunityClient } from "./client";
import { FollowCapsule } from "./FollowCapsule";
import { relationships } from "./detailSnapshot";
import { ActorLine } from "./ActorLine";
import { useCommunityStyles } from "../components/kit";

export function useFollowers(client: CommunityClient | undefined, viewer: ActorContext, ids: string[], revision = 0) {
  const { kind, id } = viewer;
  const key = JSON.stringify(ids);
  const [followers, setFollowers] = useState(new Set<string>());
  useEffect(() => {
    if (!client || key === "[]") return;
    let current = true;
    const subject = { kind, id };
    void relationships(client, subject).among(client, subject, "followers", JSON.parse(key) as string[], () => current)
      .then(result => { if (current) setFollowers(result); }).catch(() => undefined);
    return () => { current = false; };
  }, [client, kind, id, key, revision]);
  return followers;
}

export interface FollowState { following: boolean; followsYou?: boolean }

/** `known`: what the server said with these rows. A server before 0.11.0 says it in the search only, and not who follows back. */
export function useListFollows(client: CommunityClient | undefined, viewer: ActorContext, actorIds: string[],
  revision: number, onChanged: (id: string, following: boolean) => void, known?: Map<string, FollowState>) {
  const { kind, id } = viewer;
  const scope = useMemo(() => ({ kind, id }), [client, kind, id]);
  const [state, setState] = useState<{
    scope: ActorContext; loaded: Set<string>; self: string; canPublish: boolean; following: Set<string>;
  }>();
  const [confirm, setConfirm] = useState<CommunityActor>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const targets = JSON.stringify(actorIds);
  const told = known !== undefined;
  useEffect(() => {
    if (!client || targets === "[]") return;
    let current = true;
    setError("");
    const loaded = new Set<string>(JSON.parse(targets));
    const social = relationships(client, scope);
    // The viewer is not in their own list: looking for them would read it to the end.
    const read = told ? new Set<string>()
      : social.among(client, scope, "following", [...loaded].filter(id => id !== social.own?.id), () => current);
    void Promise.all([client.profile(scope), read]).then(([own, following]) => {
      if (current) setState({ scope, loaded, self: own.id, canPublish: own.canPublish, following });
    }).catch(problem => { if (current) setError(safeClientMessage(problem).title); });
    return () => { current = false; };
  }, [client, targets, scope, revision, told]);

  function isFollowing(actorId: string) {
    return known?.get(actorId)?.following ?? state?.following.has(actorId) ?? false;
  }
  const followers = useFollowers(client, viewer, actorIds.filter(id => isFollowing(id) && known?.get(id)?.followsYou === undefined), revision);

  async function change(actor: CommunityActor, next: boolean) {
    if (!client || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { following } = await client.follow(scope, actor.id, next, communityRequestKey());
      relationships(client, scope).wrote(actor.id, following);
      if (!active.current) return;
      setState(previous => {
        if (!previous || previous.scope !== scope) return previous;
        const updated = new Set(previous.following);
        if (following) updated.add(actor.id);
        else updated.delete(actor.id);
        return { ...previous, following: updated };
      });
      setConfirm(undefined);
      onChanged(actor.id, following);
    } catch (problem) {
      if (active.current) setError(communityWriteMessage(problem, kind, next ? "关注" : "取关"));
    } finally {
      writing.current = false;
      if (active.current) setBusy(false);
    }
  }

  function action(actor: CommunityActor) {
    if (!state || state.scope !== scope || actor.id === state.self || (!known && !state.loaded.has(actor.id))) return null;
    const following = isFollowing(actor.id);
    return <FollowCapsule following={following} mutual={known?.get(actor.id)?.followsYou ?? followers.has(actor.id)}
      disabled={busy || (!following && !state.canPublish)}
      onPress={() => following ? setConfirm(actor) : void change(actor, true)} />;
  }
  return { action, error: confirm ? "" : error, sheet: confirm && <GlassConfirmSheet visible busy={busy}
    title="取消关注？" message={error || `将不再关注「${confirm.displayName}」。`} confirmLabel="取消关注"
    cancelLabel="保留关注" onClose={() => { setConfirm(undefined); setError(""); }}
    onConfirm={() => void change(confirm, false)} /> };
}

export function FollowActorRow({ actor, onPress, action }: {
  actor: CommunityActor; onPress: () => void; action: ReturnType<typeof useListFollows>["action"];
}) {
  const s = useCommunityStyles();
  return <View style={[s.card, s.row, { flexWrap: "nowrap" }]}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <ActorLine actor={actor} subtitle={actor.handle ? `@${actor.handle}` : undefined} onPress={onPress} />
    </View>
    {action(actor)}
  </View>;
}
