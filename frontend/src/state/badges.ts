export function mergeBadgeState<T>(
  previous: { key: string; data: T } | undefined,
  key: string,
  data: T,
): { key: string; data: T } {
  if (previous && previous.key === key && JSON.stringify(previous.data) === JSON.stringify(data)) {
    return previous;
  }
  return { key, data };
}
