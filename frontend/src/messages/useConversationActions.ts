import { useRef, useState } from "react";
import type { Chat, SupportMessage } from "../../../contracts/chat";
import type { DmConversation } from "../../../contracts/dms";
import { safeClientMessage } from "../api/errors";
import { chatReadTarget, type ChatClient } from "../chat/client";
import type { ChatDraftStore } from "../chat/draftStore";
import type { ReadReceiptStore } from "../chat/readReceiptCompensation";
import { remindersChanged } from "../chat/reminders";
import type { DmClient } from "../dms/client";
import { dmPreferenceKey, SUPPORT_PREFERENCE_KEY } from "./chat-preference-model";
import { saveChatPreference, type ChatLocalPreference, type useChatPreferences } from "./chat-preferences";
import { hideDm } from "./hide-dm";
import { markConversationRead, type UnreadConversation } from "./mark-read";
import type { useConversationInbox } from "./useConversationInbox";
import type { useDmPages } from "./useDmPages";

/** The three kinds of conversation in the list: with companions, with a person, with the team. */
export type ListedConversation = { kind: "chat"; chat: Chat } | { kind: "dm"; dm: DmConversation } | { kind: "support" };

/** What can be done with a conversation without opening it: read, unread, pinned, muted, gone. One at a time. */
export function useConversationActions({ client, dmClient, ownerId, draftStore, readReceipts, preferences: { prefs, update: writePrefs }, inbox: { refresh, forget }, inboxPage,
  supportUnread, supportLatest, onRead }: {
  client: ChatClient;
  dmClient?: DmClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  preferences: ReturnType<typeof useChatPreferences>;
  inbox: Pick<ReturnType<typeof useConversationInbox>, "refresh" | "forget">;
  inboxPage: Pick<ReturnType<typeof useDmPages>, "refresh">;
  supportUnread: number;
  supportLatest?: SupportMessage;
  onRead: () => void;
}) {
  const [marking, setMarking] = useState<string>();
  const readInFlight = useRef(false);
  const [removing, setRemoving] = useState<ListedConversation>();
  const [deleting, setDeleting] = useState(false);
  const deletionPending = useRef(false);
  const [toast, setToast] = useState("");

  function change(id: string, patch: ChatLocalPreference) {
    void writePrefs(id, patch).catch(() => setToast("会话设置未保存，请重试。"));
  }

  /** Where this phone's own settings of it are kept, whether something in it is unread, and how that is said to be read. */
  function reading(conversation: ListedConversation): { key: string; unread: boolean; conversation: UnreadConversation } {
    switch (conversation.kind) {
      case "chat": {
        const { chat } = conversation;
        const target = chatReadTarget(chat, chat.lastMessage ?? undefined);
        const sentAt = chat.lastMessage?.sentAt;
        return { key: chat.id, unread: !!chat.unreadCount, conversation: {
          tell: client.markRead && target ? () => client.markRead!(chat.id, target) : undefined,
          told: () => { void readReceipts?.clearIfCovered("chat", chat.id, sentAt, target!); onRead(); void refresh(); },
          keep: readReceipts && (() => readReceipts.record({ kind: "chat", conversationId: chat.id, messageId: target!, sentAt })),
          failed: "未能完成标为已读，请重试。",
        } };
      }
      case "dm": {
        const { dm } = conversation;
        const target = dm.lastMessage?.id;
        const sentAt = dm.lastMessage?.sentAt;
        return { key: dmPreferenceKey(dm.id), unread: !!dm.unread, conversation: {
          tell: dmClient?.markRead && target ? () => dmClient.markRead(dm.id, target) : undefined,
          told: () => { void readReceipts?.clearIfCovered("dm", dm.id, sentAt, target!); onRead(); void inboxPage.refresh(); },
          keep: readReceipts && (() => readReceipts.record({ kind: "dm", conversationId: dm.id, messageId: target!, sentAt })),
          failed: "未能完成标为已读，请重试。",
        } };
      }
      case "support": return { key: SUPPORT_PREFERENCE_KEY, unread: supportUnread > 0, conversation: {
        tell: client.readSupport && (() => client.readSupport!(supportLatest?.id)),
        told: onRead,
        failed: "未能标为已读，联网后请重试。",
      } };
    }
  }

  /** What is unread is read; what is read is marked, on this phone only, or that mark is taken away. */
  async function toggleUnread(conversation: ListedConversation) {
    if (readInFlight.current) return;
    const { key, unread, conversation: found } = reading(conversation);
    const reminder = prefs[key]?.unreadReminder === true;
    if (!unread) {
      change(key, { unreadReminder: !reminder });
      return;
    }
    readInFlight.current = true;
    if (found.tell) setMarking(key);
    try {
      await markConversationRead(found, { reminder, forgetReminder: () => writePrefs(key, { unreadReminder: false }), onRead, say: setToast });
    } finally {
      readInFlight.current = false;
      setMarking(undefined);
    }
  }

  async function remove() {
    if (deletionPending.current || !removing) return;
    if (removing.kind === "dm") {
      const { dm } = removing;
      setRemoving(undefined);
      if (!ownerId || !dmClient || !readReceipts) return;
      await hideDm(dm, { client: dmClient, readReceipts,
        hide: (key, patch) => saveChatPreference(ownerId, key, patch).then(() => draftStore?.dmOutbox.clear(dm.id)) })
        .catch(() => setToast("会话设置未保存，请重试。"));
      onRead();
      return;
    }
    deletionPending.current = true;
    setDeleting(true);
    if (removing.kind === "support") {
      try {
        // A row with something unread is always shown.
        if (supportUnread > 0) await client.readSupport?.(supportLatest?.id);
        change(SUPPORT_PREFERENCE_KEY, { hiddenAt: supportLatest?.createdAt ?? new Date().toISOString(), pinned: false, unreadReminder: false });
        onRead();
      } catch {
        setToast("未能隐藏，联网后请重试。");
      } finally {
        deletionPending.current = false;
        setDeleting(false);
        setRemoving(undefined);
      }
      return;
    }
    const { id, direct, members } = removing.chat;
    const companionId = direct ? members[0]?.companionId : undefined;
    try {
      await client.deleteChat(id);
      draftStore?.outbox.clear(id);
      void readReceipts?.remove("chat", id);
      forget(id);
      // Its reminders went with it: the phone must not ring for them.
      if (companionId) remindersChanged(companionId);
      setRemoving(undefined);
      onRead();
    } catch (error) {
      setRemoving(undefined);
      setToast(safeClientMessage(error).title);
    } finally {
      deletionPending.current = false;
      setDeleting(false);
    }
  }

  return {
    toast, clearToast: () => setToast(""),
    /** Being marked at the moment: none of the others can be until it is done. */
    marking, toggleUnread, change,
    /** Asked about first; `remove` does it. */
    removing, setRemoving, remove, deleting,
  };
}
