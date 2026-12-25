import { File, Paths } from "expo-file-system";
import type { ChatImage } from "../../../contracts/chat";
import { chatImageMime, MAX_CHAT_IMAGE_BYTES, type ChatImageStorage } from "./chat-images";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { findMedia, keepMedia, removeMedia } from "../album/mediaFiles";
import { randomUuidLower } from "../utils/keys";
import { readMediaBytes, type PreparedPostImage } from "../community/imagePrep";
import {
  decodeFavoriteEmoji, encodeFavoriteEmoji, favoriteEmojiFingerprint, favoriteEmojiPath, favoriteEmojiStorageKey,
  hasFavoriteFingerprint, moveFavoritesToFront, removeFavoriteEmojiFromIndex,
  upsertFavoriteEmoji, type FavoriteEmoji,
} from "./favorite-emoji-index";

const pending = new Map<string, Promise<unknown>>();
const subscribers = new Map<string, Set<(items: FavoriteEmoji[]) => void>>();

export function subscribeFavoriteEmoji(ownerId: string, onChange: (items: FavoriteEmoji[]) => void) {
  let listeners = subscribers.get(ownerId);
  if (!listeners) subscribers.set(ownerId, listeners = new Set());
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (!listeners.size) subscribers.delete(ownerId);
  };
}

function notify(ownerId: string, items: FavoriteEmoji[]) {
  subscribers.get(ownerId)?.forEach(listener => listener(items));
}

function run<T>(ownerId: string, work: (key: string) => Promise<T>): Promise<T> {
  const key = favoriteEmojiStorageKey(ownerId);
  const result = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => work(key));
  pending.set(key, result);
  const settle = () => { if (pending.get(key) === result) pending.delete(key); };
  void result.then(settle, settle);
  return result;
}

async function read(key: string) {
  return decodeFavoriteEmoji(await AsyncStorage.getItem(key));
}

export function listFavoriteEmoji(ownerId: string) {
  return run(ownerId, read);
}

async function fillFingerprint(item: FavoriteEmoji): Promise<FavoriteEmoji> {
  if (item.fingerprint) return item;
  const source = await openFavoriteEmoji(item).catch(() => undefined);
  if (!source) return item;
  try {
    const bytes = new Uint8Array(await readMediaBytes(source.uri));
    return bytes.length ? { ...item, fingerprint: favoriteEmojiFingerprint(bytes) } : item;
  } catch {
    return item;
  } finally {
    source.release?.();
  }
}

export function saveFavoriteEmoji(ownerId: string, image: PreparedPostImage, signal?: AbortSignal) {
  return run(ownerId, async key => {
    const items = await read(key);
    const bytes = new Uint8Array(await readMediaBytes(image.previewUri));
    if (!bytes.length || bytes.length > MAX_CHAT_IMAGE_BYTES || signal?.aborted) throw new Error("图片不可收藏");
    const fingerprint = favoriteEmojiFingerprint(bytes);

    const indexed: FavoriteEmoji[] = [];
    for (const item of items) {
      if (signal?.aborted) throw new Error("图片不可收藏");
      indexed.push(await fillFingerprint(item));
    }
    if (signal?.aborted) throw new Error("图片不可收藏");
    if (hasFavoriteFingerprint(indexed, fingerprint)) {
      if (indexed.some((item, index) => item !== items[index])) {
        // A migration write must not turn a known duplicate into a failed import.
        await AsyncStorage.setItem(key, encodeFavoriteEmoji(indexed)).catch(() => undefined);
      }
      return "duplicate" as const;
    }

    const { ext, width, height } = image;
    const item = { id: randomUuidLower(), ext, width, height, fingerprint };
    const path = favoriteEmojiPath(item);
    const next = upsertFavoriteEmoji(indexed, item);
    try {
      await keepMedia(path, image.previewUri);
      if (signal?.aborted) throw new Error("图片不可收藏");
      await AsyncStorage.setItem(key, encodeFavoriteEmoji(next));
    } catch (error) {
      await removeMedia(path).catch(() => undefined);
      throw error;
    }
    notify(ownerId, next);
    return "added" as const;
  });
}

export function deleteFavoriteEmoji(ownerId: string, ids: ReadonlySet<string>) {
  return run(ownerId, async key => {
    const items = await read(key);
    const next = removeFavoriteEmojiFromIndex(items, ids);
    if (next.length === items.length) return;
    await AsyncStorage.setItem(key, encodeFavoriteEmoji(next));
    notify(ownerId, next);
    await Promise.allSettled(items.filter(item => ids.has(item.id)).map(item => removeMedia(favoriteEmojiPath(item))));
  });
}

export function pinFavoriteEmoji(ownerId: string, ids: ReadonlySet<string>) {
  return run(ownerId, async key => {
    const items = await read(key);
    const next = moveFavoritesToFront(items, ids);
    if (next.every((item, index) => item === items[index])) return;
    await AsyncStorage.setItem(key, encodeFavoriteEmoji(next));
    notify(ownerId, next);
  });
}

export async function openFavoriteEmoji(item: FavoriteEmoji) {
  const uri = await findMedia(favoriteEmojiPath(item));
  if (!uri) return undefined;
  return { uri, release: Platform.OS === "web" ? () => URL.revokeObjectURL(uri) : undefined };
}

export async function saveChatImageFavorite(ownerId: string, image: ChatImage, storage: ChatImageStorage, signal: AbortSignal) {
  const mime = chatImageMime(image.path);
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") throw new Error("无法读取此图片");
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  const blob = await storage.read(image.path, signal);
  if (signal.aborted || blob.size < 1 || blob.size > MAX_CHAT_IMAGE_BYTES) throw new Error("图片不可收藏");
  const metadata = { ext, contentType: mime, width: image.width ?? undefined, height: image.height ?? undefined } as const;
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(blob);
    try {
      return await saveFavoriteEmoji(ownerId, { ...metadata, previewUri: url }, signal);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // FileReader reads React Native's native Blob without routing private media through a public URL.
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error("图片不可读取"));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  if (signal.aborted) throw new Error("图片不可收藏");
  const temporary = new File(Paths.cache, `chat-favorite-${randomUuidLower()}.${ext}`);
  try {
    temporary.create();
    await temporary.write(new Uint8Array(bytes));
    return await saveFavoriteEmoji(ownerId, { ...metadata, previewUri: temporary.uri }, signal);
  } finally {
    try { if (temporary.exists) temporary.delete(); } catch { /* The cache is temporary. */ }
  }
}
