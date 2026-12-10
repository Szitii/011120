export type FavoriteEmoji = { id: string; ext: "jpg" | "png" | "webp"; width?: number; height?: number; fingerprint?: string };

const FINGERPRINT = /^v1:[1-9][0-9]*:[a-f0-9]{16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function favoriteEmojiStorageKey(ownerId: string) {
  return `chat:favorite-emoji:v1:${encodeURIComponent(ownerId)}`;
}

export function favoriteEmojiPath(item: FavoriteEmoji) {
  return `chat-favorite-emoji-${item.id}.${item.ext}`;
}

export function encodeFavoriteEmoji(items: readonly FavoriteEmoji[]) {
  return JSON.stringify({ schemaVersion: 1, items });
}

const dimension = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

export function decodeFavoriteEmoji(raw: string | null): FavoriteEmoji[] {
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("schemaVersion" in parsed) || parsed.schemaVersion !== 1
    || !("items" in parsed) || !Array.isArray(parsed.items)) throw new Error("收藏表情无法读取");

  const items = new Map<string, FavoriteEmoji>();
  for (const item of parsed.items) {
    if (!item || typeof item.id !== "string" || !UUID.test(item.id) || items.has(item.id)
      || (item.ext !== "jpg" && item.ext !== "png" && item.ext !== "webp")) continue;
    const fingerprint = typeof item.fingerprint === "string" && FINGERPRINT.test(item.fingerprint) ? item.fingerprint : undefined;
    items.set(item.id, {
      id: item.id, ext: item.ext, width: dimension(item.width), height: dimension(item.height),
      ...(fingerprint ? { fingerprint } : {}),
    });
  }
  return Array.from(items.values());
}

export function upsertFavoriteEmoji(items: readonly FavoriteEmoji[], item: FavoriteEmoji): FavoriteEmoji[] {
  return [item, ...items.filter(current => current.id !== item.id)];
}

export function removeFavoriteEmojiFromIndex(items: readonly FavoriteEmoji[], ids: ReadonlySet<string>): FavoriteEmoji[] {
  return items.filter(item => !ids.has(item.id));
}

export function moveFavoritesToFront(items: readonly FavoriteEmoji[], ids: ReadonlySet<string>): FavoriteEmoji[] {
  const selected: FavoriteEmoji[] = [];
  const rest: FavoriteEmoji[] = [];
  for (const item of items) (ids.has(item.id) ? selected : rest).push(item);
  return [...selected, ...rest];
}

export function favoriteEmojiFingerprint(bytes: Uint8Array): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index++) {
    first = Math.imul(first ^ bytes[index], 0x01000193);
    second = Math.imul(second ^ bytes[bytes.length - index - 1], 0x85ebca6b);
  }
  const hex = (value: number) => (value >>> 0).toString(16).padStart(8, "0");
  return `v1:${bytes.length}:${hex(first)}${hex(second)}`;
}

export function hasFavoriteFingerprint(items: readonly FavoriteEmoji[], fingerprint: string): boolean {
  return items.some(item => item.fingerprint === fingerprint);
}
