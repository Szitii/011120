import { useRef, useState, type RefObject } from "react";
import { listAlbum } from "../album/store";
import { safeClientMessage } from "../api/errors";
import type { ChatClient } from "./client";

/** Deleting this conversation, or the companion with everything it has: asked about first (`target`), and waited for. */
export function useSettingsDeletion({ client, chatId, companionId, ownerId, scope, onConversationDeleted, onDeleteCompanion, say: setToast }: {
  client: ChatClient;
  chatId?: string;
  companionId?: string;
  ownerId?: string;
  /** As useChatSettings has it. */
  scope: RefObject<number>;
  onConversationDeleted?: () => void;
  onDeleteCompanion?: () => Promise<void>;
  say: (message: string) => void;
}) {
  const [deleteTarget, setDeleteTarget] = useState<"conversation" | "companion">();
  const [albumPhotos, setAlbumPhotos] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  async function askForCompanion() {
    const items = ownerId && companionId ? await listAlbum({ ownerId, companionId }).catch(() => []) : [];
    setAlbumPhotos(items.filter(item => item.kind !== "chat_quote").length);
    setDeleteTarget("companion");
  }

  async function confirm() {
    if (!deleteTarget || deletingRef.current) return;
    deletingRef.current = true;
    const generation = scope.current;
    setDeleting(true);
    try {
      if (deleteTarget === "conversation" && chatId && onConversationDeleted) {
        const result = await client.deleteChat(chatId);
        if (!result.deleted) throw new Error("Conversation deletion was not confirmed.");
        if (generation === scope.current) onConversationDeleted();
      } else if (deleteTarget === "companion") await onDeleteCompanion?.();
      if (generation === scope.current) setDeleteTarget(undefined);
    } catch (failure) {
      if (generation === scope.current) {
        setDeleteTarget(undefined);
        setToast(`暂时无法删除。${safeClientMessage(failure).title}`);
      }
    } finally {
      deletingRef.current = false;
      if (generation === scope.current) setDeleting(false);
    }
  }

  return { target: deleteTarget, setTarget: setDeleteTarget, askForCompanion, albumPhotos, confirm, busy: deleting, pending: deletingRef };
}
