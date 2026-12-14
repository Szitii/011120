import type { ChatImageInput } from "../../../contracts/chat.ts";

export const MAX_CHAT_IMAGES = 4;
export const MAX_CHAT_IMAGE_BYTES = 1_048_576;
const IMAGE_PATH = /^chat\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function chatImageMime(path: string) {
  const ext = IMAGE_PATH.exec(path)?.[1];
  return ext === "jpg" ? "image/jpeg" : ext ? `image/${ext}` : undefined;
}

export interface ChatImageStorage {
  previews?: Pick<ReturnType<typeof import("./photoCache.ts").photoCache>, "peek" | "load" | "forget">;
  upload(path: string, bytes: ArrayBuffer, mime: string): Promise<void>;
  remove(path: string): Promise<void>;
  read(path: string, signal: AbortSignal): Promise<Blob>;
}

export interface ChatImageDraft {
  input: ChatImageInput;
  previewUri: string;
  contentType: string;
  revokePreview?: () => void;
  uploaded?: boolean;
  attempted?: boolean;
}

export async function stageChatImages(
  storage: ChatImageStorage, drafts: ChatImageDraft[], readBytes: (uri: string) => Promise<ArrayBuffer>,
  current: () => boolean,
): Promise<ChatImageInput[]> {
  if (drafts.length > MAX_CHAT_IMAGES) throw new Error("Too many chat images.");
  for (const draft of drafts) {
    if (!current()) throw new Error("Chat changed.");
    if (draft.uploaded) continue;
    const { path } = draft.input;
    // A lost upload response can leave an object behind. Clear it before reusing the path.
    if (draft.attempted) await storage.remove(path);
    const bytes = await readBytes(draft.previewUri);
    if (!current()) throw new Error("Chat changed.");
    if (!bytes.byteLength || bytes.byteLength > MAX_CHAT_IMAGE_BYTES || chatImageMime(path) !== draft.contentType) {
      throw new Error("Invalid chat image.");
    }
    draft.attempted = true;
    await storage.upload(path, bytes, draft.contentType);
    draft.uploaded = true;
  }
  return drafts.map(draft => draft.input);
}

export async function discardChatImages(storage: ChatImageStorage | undefined, drafts: ChatImageDraft[]) {
  drafts.forEach(draft => draft.revokePreview?.());
  const results = await Promise.allSettled(drafts.filter(draft => draft.attempted)
    .map(draft => storage?.remove(draft.input.path)));
  return results.every(result => result.status === "fulfilled");
}
