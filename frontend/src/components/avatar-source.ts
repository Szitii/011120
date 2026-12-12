// A new upload or explicit preset must never inherit a different image from the entity cache.
export function avatarSource(input: {
  preview?: string; direct?: string; preset: boolean; storageKey?: string;
  resolved?: { key: string; uri: string }; cached?: string;
}) {
  if (input.preview || input.direct) return input.preview || input.direct;
  if (input.preset) return undefined;
  if (!input.storageKey) return input.cached;
  return input.resolved?.key === input.storageKey ? input.resolved.uri : undefined;
}
