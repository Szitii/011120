import { inboxAccessDenied } from "../chat/offline";
import { poll } from "../state/polling";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Chat, ChatMessage } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import { isRateLimited, safeClientMessage } from "../adapters/real-api";
import { projectChatHead } from "../chat/chat-recall";
import { incomingConversation, isCurrentConversation } from "./conversation-summary";

const POLL_INTERVAL_MS = 4000;

type Snapshot = { owner: string; client: ChatClient; items?: Chat[]; signature?: string; error?: string };

export function useConversationInbox(
  client: ChatClient | undefined,
  owner: string | undefined,
  active: boolean,
  current: { chatId?: string; companionId?: string } | undefined,
  isMuted: (id: string) => boolean,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [incoming, setIncoming] = useState<{ owner: string; client: ChatClient; chat: Chat }>();
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef<Snapshot | undefined>(undefined);
  const request = useRef(0);
  const loading = useRef<number | undefined>(undefined);
  const pendingRefresh = useRef(false);
  const context = useRef({ client, owner, active, current, isMuted });
  useLayoutEffect(() => {
    context.current = { client, owner, active, current, isMuted };
    if (current) setIncoming(event => event && isCurrentConversation(event.chat, current) ? undefined : event);
  }, [active, client, current, isMuted, owner]);

  const load = useCallback(async (manual = false) => {
    const scope = context.current;
    if (!client || !owner || !scope.active || scope.client !== client || scope.owner !== owner
      || loading.current !== undefined) return;
    const id = ++request.current;
    loading.current = id;
    if (manual) setRefreshing(true);
    try {
      const { items } = await client.listChats();
      if (request.current !== id || !context.current.active || context.current.client !== client || context.current.owner !== owner) return;
      const previous = latest.current;
      const sameScope = previous?.owner === owner && previous.client === client;
      const signature = JSON.stringify(items);
      if (sameScope && previous.signature === signature && !previous.error) return;
      if (sameScope && previous.items) {
        const chat = incomingConversation(previous.items, items, context.current.current, context.current.isMuted);
        if (chat) setIncoming({ owner, client, chat });
      }
      const next = { owner, client, items, signature };
      latest.current = next;
      setSnapshot(next);
    } catch (error) {
      if (request.current === id && context.current.active && context.current.client === client && context.current.owner === owner) {
        const previous = latest.current;
        // The list on screen is still good, and the next read waits as long as the server asked.
        if (isRateLimited(error) && !manual && previous?.items && previous.owner === owner && previous.client === client) return false;
        const denied = inboxAccessDenied(error);
        if (denied) setIncoming(undefined);
        const next = !denied && previous?.owner === owner && previous.client === client
          ? { ...previous, error: safeClientMessage(error).title }
          : { owner, client, error: safeClientMessage(error).title };
        if (next.items !== previous?.items || next.error !== previous?.error || next.owner !== previous.owner || next.client !== previous.client) {
          latest.current = next;
          setSnapshot(next);
        }
      }
      return false;
    } finally {
      if (loading.current === id) {
        loading.current = undefined;
        if (manual) setRefreshing(false);
        if (pendingRefresh.current) {
          pendingRefresh.current = false;
          void load();
        }
      }
    }
  }, [client, owner]);

  useEffect(() => {
    if (!client || !owner) {
      latest.current = undefined;
      return;
    }
    if (!active) return;
    const stop = poll(load, POLL_INTERVAL_MS);
    return () => {
      stop();
      request.current++;
      loading.current = undefined;
      pendingRefresh.current = false;
      setRefreshing(false);
      setIncoming(undefined);
    };
  }, [active, client, owner, load]);

  const refresh = useCallback((manual = false) => {
    const scope = context.current;
    if (!scope.active || scope.client !== client || scope.owner !== owner) return;
    if (loading.current !== undefined) {
      pendingRefresh.current = true;
      request.current++;
      return;
    }
    return load(manual);
  }, [load]);

  const forget = useCallback((id: string) => {
    const previous = latest.current;
    if (!previous || previous.owner !== owner || previous.client !== client
      || context.current.owner !== owner || context.current.client !== client) return;
    request.current++;
    loading.current = undefined;
    setRefreshing(false);
    const next = { ...previous, signature: undefined, items: previous.items?.filter(chat => chat.id !== id) };
    latest.current = next;
    setSnapshot(next);
    setIncoming(event => event?.chat.id === id ? undefined : event);
    void load();
  }, [client, owner, load]);
  const applyRecall = useCallback((chatId: string, message: ChatMessage) => {
    const previous = latest.current;
    if (!previous || previous.owner !== owner || previous.client !== client
      || context.current.owner !== owner || context.current.client !== client) return;
    request.current++;
    loading.current = undefined;
    setRefreshing(false);
    const items = previous.items?.map(chat => chat.id === chatId
      ? projectChatHead(chat, id => id === message.id) : chat);
    const next = { ...previous, items, signature: undefined };
    latest.current = next;
    setSnapshot(next);
    setIncoming(event => event?.chat.lastMessage?.id === message.id ? undefined : event);
    void load();
  }, [client, owner, load]);

  const clearIncoming = useCallback((messageId?: string) => {
    setIncoming(event => messageId && event?.chat.lastMessage?.id !== messageId ? event : undefined);
  }, []);

  const currentSnapshot = snapshot?.owner === owner && snapshot?.client === client ? snapshot : undefined;
  return {
    items: currentSnapshot?.items,
    error: currentSnapshot?.error,
    refreshing: active && refreshing,
    refresh,
    forget,
    applyRecall,
    incoming: active && incoming?.owner === owner && incoming?.client === client ? incoming?.chat : undefined,
    clearIncoming,
  };
}
