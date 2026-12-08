import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { findMedia, keepMedia, removeMedia } from "../album/mediaFiles";
import { randomUuidLower, type PreparedPostImage } from "../community/imagePrep";
import {
  decodeFavoriteEmoji, encodeFavoriteEmoji, favoriteEmojiPath, favoriteEmojiStorageKey, removeFavoriteEmojiFromIndex,
  upsertFavoriteEmoji, type FavoriteEmoji,
} from "./favorite-emoji-index";

const pending = new Map<string, Promise<unknown>>();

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

export function saveFavoriteEmoji(ownerId: string, image: PreparedPostImage) {
  const { ext, width, height } = image;
  const item = { id: randomUuidLower(), ext, width, height };
  const path = favoriteEmojiPath(item);
  return run(ownerId, async key => {
    const items = await read(key);
    const next = upsertFavoriteEmoji(items, item);
    try {
      await keepMedia(path, image.previewUri);
      await AsyncStorage.setItem(key, encodeFavoriteEmoji(next));
      return next;
    } catch (error) {
      await removeMedia(path).catch(() => undefined);
      throw error;
    }
  });
}

export function deleteFavoriteEmoji(ownerId: string, item: FavoriteEmoji) {
  return run(ownerId, async key => {
    const items = await read(key);
    const existing = items.find(entry => entry.id === item.id);
    if (!existing) return items;
    const next = removeFavoriteEmojiFromIndex(items, item.id);
    await AsyncStorage.setItem(key, encodeFavoriteEmoji(next));
    await removeMedia(favoriteEmojiPath(existing)).catch(() => undefined);
    return next;
  });
}

export async function openFavoriteEmoji(item: FavoriteEmoji) {
  const uri = await findMedia(favoriteEmojiPath(item));
  if (!uri) return undefined;
  return { uri, release: Platform.OS === "web" ? () => URL.revokeObjectURL(uri) : undefined };
}
