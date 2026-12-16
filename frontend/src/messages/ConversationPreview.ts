import { createContext, useContext, useEffect, useState } from "react";
import type { Chat } from "../../../contracts/chat";

type Read = () => Promise<{ items: Chat[] }>;
type Preview = { items?: Chat[]; error?: string; read?: Read };
export const ConversationPreview = createContext<Preview | undefined>(undefined);

export function useRecentChats(read?: Read): Preview {
  const inbox = useContext(ConversationPreview);
  const source = read ?? inbox?.read;
  const [fallback, setFallback] = useState<Preview & { read: Read }>();
  useEffect(() => {
    if (inbox?.items || inbox?.error || !source) return;
    let live = true;
    void source().then(({ items }) => {
      if (live) setFallback({ read: source, items });
    }).catch(() => {
      if (live) setFallback({ read: source, error: "暂时无法读取最近会话。" });
    });
    return () => { live = false; };
  }, [inbox?.items, inbox?.error, source]);
  if (inbox?.items || inbox?.error) return inbox;
  return source && fallback?.read === source ? fallback : {};
}
