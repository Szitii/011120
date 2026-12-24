import { decodeFavoriteEmoji, favoriteEmojiPath } from "../chat/favorite-emoji-index.ts";

/**
 * What is erased from the phone when an account leaves it.
 * keep: signing out. Everything goes except what exists nowhere else (ONLY_HERE).
 * erase: signing out, and the Owner chose to delete that too.
 * closed: the account is closed. Nothing of it stays.
 */
export type LocalDataChoice = "keep" | "erase" | "closed";

const OURS = /^(?:companion|cw|chat|dm|community|home):/;
// Settings of the phone, not of a person.
const PHONE = /^companion:(?:appearance|appearance-dynamic|text-size|notification-preferences|push-unbind-compensation|usage-stretch):v1$/;
// The album, saved stickers and how the home and the chats look: no server has a copy, so erasing them loses them for good.
const ONLY_HERE = /^(?:cw:v1:owner:|home:library:|chat:favorite-emoji:|companion:(?:chat-theme|chat-prefs|community-privacy|provenance|home-selected|reminder-notices|notification-preferences):)/;
// Ids of messages deleted on this phone only. Without them the messages would be back after signing in again.
const DELETED_IDS = /^(?:chat|dm):deleted:/;

// What the person agreed to, with the server's copy maybe still to come. Kept, so signing in again does not ask again.
const LEGAL_ANSWER = /^companion:legal-answer:/;

/** Every key to remove. What signing out always removes, it removes for any account that ever used this phone. */
export function keysToErase(keys: readonly string[], choice: LocalDataChoice, ownerId?: string): string[] {
  const own = (key: string) => ownerId !== undefined && key.includes(ownerId);
  return keys.filter(key => {
    if (!OURS.test(key) || PHONE.test(key)) return false;
    if (DELETED_IDS.test(key)) return choice === "closed" && own(key);
    if (LEGAL_ANSWER.test(key)) return choice === "closed";
    return !ONLY_HERE.test(key) || (choice !== "keep" && own(key));
  });
}

/** Whether something of an account is still among `keys`, when nobody knows whose they are. */
export const leavesOwned = (keys: readonly string[], choice: LocalDataChoice) => keysToErase(keys, choice, "").length > 0;

const isAlbum = (key: string) => key.startsWith("cw:v1:owner:") && key.endsWith(":album:index");
const isStickers = (key: string) => key.startsWith("chat:favorite-emoji:");
export const holdsMedia = (key: string) => isAlbum(key) || isStickers(key);

/** The picture files an album index or a sticker list points to; none when it cannot be read. */
export function mediaPathsOf(key: string, raw: string | null): string[] {
  try {
    if (isStickers(key)) return decodeFavoriteEmoji(raw).map(favoriteEmojiPath);
    const items: unknown = raw === null ? [] : JSON.parse(raw)?.items;
    return Array.isArray(items) ? items.flatMap(item => typeof item?.localPath === "string" ? item.localPath : []) : [];
  } catch {
    return [];
  }
}

/** Pictures chosen for a post that was not sent yet; they lie next to the album's. */
export const isDraftPicture = (path: string) => path.startsWith("post-community-");

/** Files the app and its pickers leave in the cache folder: exports, shared copies, picked and taken pictures, recordings. */
export const isPrivateCacheEntry = (name: string) =>
  /^(?:account-export-|photo-|chat-favorite-|community-|recording-|ReactNative-snapshot-image|(?:cw-album-share-v1|ImagePicker|ImageManipulator|DocumentPicker|Audio|ExpoAudio)$)/.test(name);
