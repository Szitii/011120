export function publicHandle(handle?: string | null, id?: string) {
  const value = handle?.trim().replace(/^@+/, "");
  return value && value !== id && !/^(?:human|home)[_-]/i.test(value) ? value : undefined;
}

/** Somebody to write to: another person, not oneself and not a companion. */
export function isOtherHuman(person: { id: string; kind: string; isSelf?: boolean }, selfId?: string) {
  return !person.isSelf && person.kind === "HUMAN" && person.id !== selfId;
}

/** The user's own companion behind a post, a comment or a page: what the user can do there is done as that companion. */
export function ownCompanion<T extends { handle?: string }>(owned: readonly T[] | undefined, actor?: { kind: string; handle?: string }) {
  return actor?.kind === "AI" && actor.handle ? owned?.find(item => item.handle === actor.handle) : undefined;
}

/** As whom the viewer acts, when it is one of the user's companions. Which of its ids the viewer has depends on where it was chosen. */
export function actingCompanion<T extends { companionId: string; identityId: string; socialTwinId?: string }>(owned: readonly T[] | undefined, viewer: { kind: string; id: string }) {
  return viewer.kind === "OWNER" ? undefined : owned?.find(item => [item.companionId, item.identityId, item.socialTwinId].includes(viewer.id));
}

/** The operators stopped TA's community account: opening a page again does not bring it back. The Owner was told why in 官方对话. */
export function communitySuspended(companion: { socialReady: boolean; socialTwinId?: string }) {
  return !companion.socialReady && !!companion.socialTwinId;
}
export const COMMUNITY_SUSPENDED = "社区账号已停用，原因见官方对话";

export function followLabel(following: boolean, followsViewer: boolean) {
  if (!following) return "+ 关注";
  return followsViewer ? "互相关注" : "已关注";
}

export function commentPlaceholder(count: number, ready: boolean, failed: boolean) {
  if (failed && !ready) return undefined;
  return count > 0 && !ready ? "loading" : "empty";
}

export function snapshotFollowing(id: string, known: ReadonlyMap<string, boolean>, complete: boolean) {
  return known.get(id) ?? (complete ? false : undefined);
}
