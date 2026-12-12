export function publicHandle(handle?: string | null, id?: string) {
  const value = handle?.trim().replace(/^@+/, "");
  return value && value !== id && !/^(?:human|home)[_-]/i.test(value) ? value : undefined;
}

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
