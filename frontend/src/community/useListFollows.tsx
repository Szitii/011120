import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import { communityWriteMessage, safeClientMessage } from "../adapters/real-api";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { communityRequestKey, type CommunityClient } from "./client";
import { FollowCapsule } from "./FollowCapsule";
import { relationships } from "./detailSnapshot";
import { ActorLine, useCommunityStyles } from "./components";

async function relationIds(client: CommunityClient, viewer: ActorContext, direction: "following" | "followers",
  active: () => boolean, targets?: Set<string>) {
  const result = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  while (active() && (!targets || targets.size)) {
    const page = await client[direction](viewer, cursor);
    for (const row of page.items) {
      targets?.delete(row.actor.id);
      result.add(row.actor.id);
    }
    if (!page.nextCursor) break;
    if (seen.has(page.nextCursor)) throw new Error("Invalid relationship cursor");
    cursor = page.nextCursor;
    seen.add(cursor);
  }
  return result;
}

export function useFollowers(client: CommunityClient | undefined, viewer: ActorContext, ids: string[], revision = 0) {
  const { kind, id } = viewer;
  const key = JSON.stringify(ids);
  const [followers, setFollowers] = useState(new Set<string>());
  useEffect(() => {
    if (!client || key === "[]") return;
    let current = true;
    void relationIds(client, { kind, id }, "followers", () => current, new Set<string>(JSON.parse(key)))
      .then(result => { if (current) setFollowers(result); }).catch(() => undefined);
    return () => { current = false; };
  }, [client, kind, id, key, revision]);
  return followers;
}

export function useListFollows(client: CommunityClient | undefined, viewer: ActorContext, actorIds: string[],
  revision: number, onChanged: (id: string, following: boolean) => void, known?: Map<string, boolean>) {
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
  const fromSearch = known !== undefined;
  useEffect(() => {
    if (!client || targets === "[]") return;
    let current = true;
    setError("");
    const loaded = new Set<string>(JSON.parse(targets));
    const read = fromSearch ? new Set<string>()
      : relationIds(client, scope, "following", () => current, new Set(loaded));
    void Promise.all([client.profile(scope), read]).then(([own, following]) => {
      if (current) setState({ scope, loaded, self: own.id, canPublish: own.canPublish, following });
    }).catch(problem => { if (current) setError(safeClientMessage(problem).title); });
    return () => { current = false; };
  }, [client, targets, scope, revision, fromSearch]);

  function isFollowing(actorId: string) {
    return known?.get(actorId) ?? state?.following.has(actorId) ?? false;
  }
  const followers = useFollowers(client, viewer, actorIds.filter(isFollowing), revision);

  async function change(actor: CommunityActor, next: boolean) {
    if (!client || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { following } = await client.follow(scope, actor.id, next, communityRequestKey());
      const social = relationships(client, scope);
      social.writes++;
      social.following.set(actor.id, following);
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
    return <FollowCapsule following={following} mutual={followers.has(actor.id)}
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
