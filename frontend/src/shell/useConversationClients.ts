import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMemo } from "react";
import type { ChatClient } from "../chat/client";
import { withLocalDms, withLocalMessages } from "../chat/localMessages";
import { cachedPhotoStorage } from "../chat/photoStorage";
import type { DmClient } from "../dms/client";
import type { useIdentity } from "./useIdentity";

/** The server's chats and private conversations, with what this phone keeps of them. */
export function useConversationClients({ chat, dms, identity: { ownerId, authenticatedOwner }, signal }: {
  chat: ChatClient | undefined;
  dms: DmClient | undefined;
  identity: Pick<ReturnType<typeof useIdentity>, "ownerId" | "authenticatedOwner">;
  signal: AbortSignal | undefined;
}) {
  const localChat = useMemo(() => {
    if (!ownerId || !chat) return;
    const local = withLocalMessages(chat, ownerId, AsyncStorage, signal);
    if (local.imageStorage) local.imageStorage = cachedPhotoStorage(local.imageStorage, ownerId, signal);
    return local;
  }, [chat, ownerId, signal]);
  const localDms = useMemo(() => dms && authenticatedOwner
    ? withLocalDms(dms, authenticatedOwner, AsyncStorage, signal) : undefined, [dms, authenticatedOwner, signal]);
  return { localChat, localDms };
}
