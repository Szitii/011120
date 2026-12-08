export type FavoriteEmoji = { id: string; ext: "jpg" | "png" | "webp"; width?: number; height?: number };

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
    items.set(item.id, { id: item.id, ext: item.ext, width: dimension(item.width), height: dimension(item.height) });
  }
  return Array.from(items.values());
}

export function upsertFavoriteEmoji(items: readonly FavoriteEmoji[], item: FavoriteEmoji): FavoriteEmoji[] {
  return [item, ...items.filter(current => current.id !== item.id)];
}

export function removeFavoriteEmojiFromIndex(items: readonly FavoriteEmoji[], id: string): FavoriteEmoji[] {
  return items.filter(item => item.id !== id);
}
