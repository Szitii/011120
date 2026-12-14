import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { chatImageMime, MAX_CHAT_IMAGE_BYTES, type ChatImageStorage } from "./chat-images";
import { photoCache } from "./photoCache";

const PHOTO_LIMIT = 64;
const CACHE_FOLDER = "cw-chat-photos-v1";
let generation = 0;

export function clearChatPhotos() {
  generation++;
  const root = new Directory(Paths.cache, CACHE_FOLDER);
  if (root.exists) root.delete();
}

function dataUri(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(Error("Unreadable photo"));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function cachedPhotoStorage(storage: ChatImageStorage, owner: string, signal?: AbortSignal): ChatImageStorage {
  const native = Platform.OS !== "web";
  const directory = native ? new Directory(Paths.cache, CACHE_FOLDER, "u-" + encodeURIComponent(owner)) : undefined;
  const session = signal ?? new AbortController().signal;
  const fileFor = (path: string) => directory && chatImageMime(path) ? new File(directory, path.slice(5)) : undefined;
  session.addEventListener("abort", () => {
    try { if (directory?.exists) directory.delete(); } catch { /* OS cache cleanup */ }
  }, { once: true });

  async function store(path: string, bytes: string | ArrayBuffer) {
    if (session.aborted || !directory) return;
    const started = generation;
    const file = fileFor(path);
    if (!file) return;
    directory.create({ idempotent: true, intermediates: true });
    const temp = new File(directory, file.name + ".part");
    try {
      if (typeof bytes === "string") await temp.write(bytes.slice(bytes.indexOf(",") + 1), { encoding: "base64" });
      else await temp.write(bytes);
      if (session.aborted || started !== generation || !temp.size || temp.size > MAX_CHAT_IMAGE_BYTES) throw Error("Incomplete photo");
      await temp.move(file, { overwrite: true });
    } catch (error) {
      if (temp.exists && temp.uri !== file.uri) temp.delete();
      throw error;
    }
    if (session.aborted) return;
    const files = directory.list().filter((item): item is File => item instanceof File && !item.name.endsWith(".part"));
    if (files.length > PHOTO_LIMIT) {
      const oldest = files.filter(item => item.name !== file.name)
        .map(item => ({ item, at: item.modificationTime ?? 0 })).sort((a, b) => a.at - b.at);
      for (const { item } of oldest.slice(0, files.length - PHOTO_LIMIT)) {
        previews.forget("chat/" + item.name);
        item.delete();
      }
    }
    return file.uri;
  }

  const create = () => photoCache(async path => {
    if (!chatImageMime(path)) throw Error("Invalid photo");
    const file = fileFor(path);
    if (file?.exists && file.size > 0) return file.uri;
    const blob = await storage.read(path, session);
    if (!blob.size || blob.size > MAX_CHAT_IMAGE_BYTES || session.aborted) throw Error("Invalid photo");
    const data = await dataUri(blob);
    return await store(path, data).catch(() => undefined) ?? data;
  }, native ? PHOTO_LIMIT : 12, session);
  let previews = create();
  let version = generation;
  function current() {
    if (version !== generation) { version = generation; previews = create(); }
    return previews;
  }
  function forget(path: string) {
    const removed = previews.forget(path);
    try { const file = fileFor(path); if (file?.exists) file.delete(); } catch { /* evicted */ }
    return removed;
  }
  return {
    ...storage,
    previews: { peek: path => current().peek(path), load: path => current().load(path), forget },
    async upload(path, bytes, mime) {
      await storage.upload(path, bytes, mime);
      // Seed from the actual uploaded bytes before the outbox releases its draft.
      const uri = await store(path, bytes).catch(() => undefined);
      if (uri) current().remember(path, uri);
    },
    async remove(path) {
      await storage.remove(path);
      forget(path);
    },
  };
}
