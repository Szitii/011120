import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { ChatClient } from "../chat/client";
import { createReadReceiptStore, pendingReadsOf, type PendingReadReceipt, type ReadReceiptStore } from "../chat/readReceiptCompensation";
import type { DmClient } from "../dms/client";
import { hasConnectionIssue, subscribeToConnectionStatus } from "../state/connection-status";

/** What was read on this phone and the server does not know yet: counted as read here in the meantime. */
export function useReadReceipts(ownerId: string | undefined) {
  const receipts = useMemo(() => (ownerId ? createReadReceiptStore(AsyncStorage, ownerId) : undefined), [ownerId]);
  const [known, setKnown] = useState<{ ownerId?: string; items: readonly PendingReadReceipt[] }>({ items: [] });
  useLayoutEffect(() => {
    if (!receipts || !ownerId) {
      setKnown({ ownerId, items: [] });
      return;
    }
    let mounted = true;
    const show = (items: readonly PendingReadReceipt[]) => { if (mounted) setKnown({ ownerId, items }); };
    const unsubscribe = receipts.subscribe(show);
    void receipts.list().then(show);
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [ownerId, receipts]);
  const pending = useMemo(() => known.ownerId === ownerId ? known.items : [], [ownerId, known]);
  const chats = useMemo(() => pendingReadsOf("chat", pending), [pending]);
  const dms = useMemo(() => pendingReadsOf("dm", pending), [pending]);
  return { receipts, chats, dms };
}

/** Tells the server, now and whenever the connection is back. `onChats`, `onOthers`: which counts changed there. */
export function useReadReceiptFlush({ receipts, active, ownerId, signal, chat, dms, onChats, onOthers }: {
  receipts: ReadReceiptStore | undefined;
  active: boolean;
  ownerId: string | undefined;
  signal: AbortSignal | undefined;
  chat: ChatClient | undefined;
  dms: DmClient | undefined;
  onChats: () => void;
  onOthers: () => void;
}) {
  useEffect(() => {
    if (!active || !receipts || !ownerId) return;
    let mounted = true;
    let flushing = false;
    const flush = () => {
      if (!mounted || flushing || hasConnectionIssue() || signal?.aborted) return;
      flushing = true;
      void receipts.flush({ signal, chatClient: chat, dmClient: dms }).then(kinds => {
        if (!mounted || !kinds.size) return;
        if (kinds.has("chat")) onChats();
        else onOthers();
      }).finally(() => { flushing = false; });
    };
    flush();
    const unsubscribe = subscribeToConnectionStatus(() => { if (!hasConnectionIssue()) flush(); });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [active, ownerId, signal, chat, dms, receipts, onOthers, onChats]);
}
