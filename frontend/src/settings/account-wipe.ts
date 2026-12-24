import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { Directory, Paths } from "expo-file-system";
import { listMedia, removeMedia } from "../album/mediaFiles";
import { holdsMedia, isDraftPicture, isPrivateCacheEntry, keysToErase, leavesOwned, mediaPathsOf, type LocalDataChoice } from "../auth/account-data";
import { clearReminderNotices } from "../push/reminder-notices";
import { clearAppCache } from "./cache-management";

/** Tries every file. removeMedia does not say when one stayed, so the folder is asked afterwards. */
async function erasePictures(paths: readonly string[]) {
  if (!paths.length) return;
  for (const path of paths) await removeMedia(path).catch(() => undefined);
  const left = new Set(await listMedia());
  if (paths.some(path => left.has(path))) throw new Error("Pictures not erased.");
}

async function eraseStorage(choice: LocalDataChoice, ownerId?: string) {
  let kept: unknown;
  // The second look finds what a screen was still saving while it closed.
  for (let pass = 0; pass < 2; pass++) {
    const keys = keysToErase(await AsyncStorage.getAllKeys(), choice, ownerId);
    for (const key of keys.filter(holdsMedia)) {
      const paths = mediaPathsOf(key, await AsyncStorage.getItem(key).catch(() => null));
      // A picture that stays is reported, but must not keep the messages and drafts on the phone.
      await erasePictures(paths).catch(error => { kept = error; });
    }
    if (keys.length) await AsyncStorage.multiRemove(keys);
  }
  if (kept) throw kept;
  // Without the id, what exists only here was left alone. Somebody who never got past the first pages has nothing of the kind.
  if (choice !== "keep" && ownerId === undefined && leavesOwned(await AsyncStorage.getAllKeys(), choice)) throw new Error("Not erased: nobody knows whose it is.");
}

async function eraseDraftPictures() {
  await erasePictures((await listMedia()).filter(isDraftPicture));
}

function eraseRoomPictures(ownerId: string) {
  if (Platform.OS === "web") return;
  const root = new Directory(Paths.document, "room-local-art");
  if (!root.exists) return;
  for (const entry of root.list()) if (entry.name.includes(ownerId)) entry.delete();
}

async function eraseCaches() {
  if (Platform.OS === "web") return;
  let failed = false;
  for (const entry of Paths.cache.list()) {
    if (!isPrivateCacheEntry(entry.name)) continue;
    try { entry.delete(); } catch { failed = true; }
  }
  if ((await clearAppCache()).failed || failed) throw new Error("Cache not cleared.");
}

/** True when everything the choice covers is gone. Each part is tried even if another fails. */
export async function wipeAccountData(choice: LocalDataChoice, ownerId?: string): Promise<boolean> {
  const results = await Promise.allSettled([
    clearReminderNotices(),
    eraseStorage(choice, ownerId),
    eraseDraftPictures(),
    eraseCaches(),
    ...(choice !== "keep" && ownerId ? [Promise.resolve().then(() => eraseRoomPictures(ownerId))] : []),
  ]);
  return results.every(result => result.status === "fulfilled");
}
