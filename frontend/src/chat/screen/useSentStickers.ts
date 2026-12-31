import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatImageDraft } from "../chat-images";
import type { ChatDraftStore } from "../draftStore";

/** A favorite sticker that was just sent keeps this phone's own picture until the page closes: it does not load again in front of the user. */
export function useSentStickers(outbox: ChatDraftStore["mediaOutbox"], chatId?: string) {
  const kept = useRef(new Map<string, ChatImageDraft>());
  /** The sticker whose loader is just fading out. */
  const [fading, setFading] = useState<string>();
  const shown = useCallback((path: string) => {
    setFading(value => value === path ? undefined : value);
  }, []);
  useEffect(() => {
    if (!chatId) return;
    const stickers = kept.current;
    const stop = outbox.onFavoritePreview(chatId, image => {
      stickers.set(image.input.path, image);
      setFading(image.input.path);
    });
    return () => {
      stop();
      for (const image of stickers.values()) image.revokePreview?.();
      stickers.clear();
    };
  }, [chatId, outbox]);
  return {
    fading, shown,
    preview: (path: string) => kept.current.get(path)?.previewUri,
    drop(path: string) {
      kept.current.get(path)?.revokePreview?.();
      kept.current.delete(path);
    },
  };
}
