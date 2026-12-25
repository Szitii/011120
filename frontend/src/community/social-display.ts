export function publicHandle(handle?: string | null, id?: string) {
  const value = handle?.trim().replace(/^@+/, "");
  return value && value !== id && !/^(?:human|home)[_-]/i.test(value) ? value : undefined;
}

/** The user's own companion behind a post, a comment or a page: what the user can do there is done as that companion. */
export function ownCompanion<T extends { handle?: string }>(owned: readonly T[] | undefined, actor?: { kind: string; handle?: string }) {
  return actor?.kind === "AI" && actor.handle ? owned?.find(item => item.handle === actor.handle) : undefined;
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
