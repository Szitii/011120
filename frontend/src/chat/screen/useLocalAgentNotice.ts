import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../../../contracts/chat";
import { localBinding, type CompanionModes } from "../../onboarding/companion-setup";
import { poll } from "../../state/polling";
import type { ChatClient } from "../client";
import { getLocalAgentStatus, keyDaysLabel, keyDaysLeft, LOCAL_AGENT_OFFLINE_NOTICE, LOCAL_AGENT_REPLY_TIMEOUT_MS, LOCAL_AGENT_TIMEOUT_NOTICE, localAgentReplyState } from "../local-agent";

/** A Companion that an agent on the user's own computer answers for: whether that agent is there, and a word when it is not, takes too long, or its key runs out. */
export function useLocalAgentNotice({ client, companionId, known, chatId, replying, lastMessage, appActive, toast }: {
  client: Pick<ChatClient, "listAgentKeys">;
  /** The one Companion of a direct chat. */
  companionId?: string;
  /** What the list of Companions says about its agent, until its key is read here. */
  known: CompanionModes[string]["local"];
  chatId?: string;
  replying?: boolean;
  lastMessage?: ChatMessage;
  appActive: boolean;
  toast: (text: string) => void;
}) {
  const notifiedKey = useRef<string>(undefined);
  const [binding, setBinding] = useState<{ id: string; status: typeof known }>();
  useEffect(() => {
    if (appActive === false || !companionId || !client.listAgentKeys) return;
    let active = true;
    const id = companionId;
    const stop = poll(async () => {
      let local = known;
      try {
        const keys = await client.listAgentKeys!(id);
        const key = localBinding(keys.items, id);
        const status = getLocalAgentStatus(key, Date.now());
        if (!active) return;
        const daysLeft = key && keyDaysLeft(key, Date.now());
        if (daysLeft !== undefined && notifiedKey.current !== key?.id) {
          notifiedKey.current = key?.id;
          toast(`本地 Agent 的${keyDaysLabel(daysLeft)}，请到聊天设置里重新生成。`);
        }
        local = status === "unbound" ? undefined : status;
        setBinding({ id, status: local });
      } catch { return false; }
      if (!local) stop();
    }, 15_000);
    return () => { active = false; stop(); };
  }, [appActive, client, companionId, known]);
  const status = binding?.id === companionId && binding ? binding.status : known;
  const [sentTurn, setSentTurn] = useState<{ chatId: string; id: string }>();
  const [timedOutId, setTimedOutId] = useState<string>();
  const notifiedTurn = useRef<string | undefined>(undefined);
  const pendingUser = lastMessage?.companionId === null && lastMessage.status === "SENT" ? lastMessage : undefined;
  const pendingTurnId = pendingUser?.id;
  const pendingSentAt = pendingUser?.sentAt;
  const isRecentSend = Boolean(pendingTurnId && chatId === sentTurn?.chatId && sentTurn?.id === pendingTurnId);
  const state = localAgentReplyState(status, pendingSentAt, Boolean(replying || isRecentSend), Date.now());
  useEffect(() => {
    if (!pendingTurnId || !pendingSentAt || appActive === false) return;
    if (state === "offline" && isRecentSend && notifiedTurn.current !== pendingTurnId) {
      notifiedTurn.current = pendingTurnId;
      toast(LOCAL_AGENT_OFFLINE_NOTICE);
      return;
    }
    if (state !== "waiting" && state !== "timed-out") return;
    const sent = Date.parse(pendingSentAt);
    if (!Number.isFinite(sent)) return;
    const timer = setTimeout(() => {
      setTimedOutId(pendingTurnId);
      if (isRecentSend && notifiedTurn.current !== pendingTurnId) {
        notifiedTurn.current = pendingTurnId;
        toast(LOCAL_AGENT_TIMEOUT_NOTICE);
      }
    }, Math.max(0, sent + LOCAL_AGENT_REPLY_TIMEOUT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [pendingTurnId, pendingSentAt, state, isRecentSend, appActive]);

  return {
    state,
    /** Nobody is there to write or speak: the header does not say so. */
    suppressPresence: state === "offline" || state === "timed-out"
      || Boolean(status && pendingTurnId && timedOutId === pendingTurnId),
    /** The server has a message that was written here. */
    sent(id: string, message: ChatMessage) {
      setSentTurn({ chatId: id, id: message.id });
      if (message.status === "SENT" && state === "offline") {
        notifiedTurn.current = message.id;
        toast(LOCAL_AGENT_OFFLINE_NOTICE);
      }
    },
  };
}
