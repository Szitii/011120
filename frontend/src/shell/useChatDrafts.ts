import AsyncStorage from "@react-native-async-storage/async-storage";
import { File } from "expo-file-system";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { Platform } from "react-native";
import { safeClientMessage } from "../api/errors";
import type { ChatClient } from "../chat/client";
import { createChatDraftStore, type ChatDraftStore } from "../chat/draftStore";
import { readMediaBytes } from "../community/imagePrep";

/** What is being written and sent. The consent page takes the place of the whole app for a while, and this has to outlast it. */
export interface KeptDrafts { ownerId?: string; store?: ChatDraftStore; onPersistenceError?: () => void }

/** Whether a picture that waits to be sent is still on this phone. */
async function pictureExists(uri: string): Promise<boolean> {
  if (!uri) return false;
  if (Platform.OS === "web") {
    if (uri.startsWith("data:")) return true;
    return fetch(uri).then(response => response.ok, () => false);
  }
  try {
    const file = new File(uri);
    return file.exists && file.size > 0;
  } catch {
    return false;
  }
}

/** Unfinished words and messages on their way, for chats, private conversations and the team. Stored on this phone, sent again when the app is back. */
export function useChatDrafts({ outer, ownerId, signal, active, chat, onStorageError }: {
  outer: RefObject<KeptDrafts> | undefined;
  ownerId: string | undefined;
  signal: AbortSignal | undefined;
  active: boolean;
  chat: ChatClient | undefined;
  onStorageError: (message: string) => void;
}): ChatDraftStore {
  const own = useRef<KeptDrafts>({});
  const kept = (outer ?? own).current;
  useLayoutEffect(() => {
    kept.onPersistenceError = ownerId ? () => onStorageError("本机未能保存待发消息，重启后可能丢失。请保留原文并检查存储空间。") : undefined;
  }, [kept, ownerId, onStorageError]);
  const drafts = useMemo(() => {
    if (!ownerId) return createChatDraftStore();
    if (!kept.store || kept.ownerId !== ownerId) {
      kept.ownerId = ownerId;
      kept.store = createChatDraftStore({ ownerId, storage: AsyncStorage, fileExists: pictureExists, signal,
        onPersistenceError: () => kept.onPersistenceError?.() });
    }
    return kept.store;
  }, [kept, ownerId, signal]);
  useEffect(() => { if (!active) void drafts.saveDrafts(); }, [active, drafts]);
  useEffect(() => {
    if (!active || !chat || !ownerId) return;
    void drafts.restoreOutbox(chat, readMediaBytes, error => safeClientMessage(error).title);
  }, [active, drafts, chat, ownerId]);
  return drafts;
}
