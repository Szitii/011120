// Record only successful reads. A failed page must remain retryable.
export function advanceCursor(visited: Set<string>, requested: string | undefined, next: string | null) {
  if (requested) visited.add(requested);
  else visited.clear();
  return next && !visited.has(next) ? next : null;
}
