import { useLayoutEffect, useRef } from "react";
import type { ChatMessage } from "../../../contracts/chat.ts";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { roomReplies, roomSpeech, sendRetried } from "./homeReplies";
import { ApiProblemError } from "../api/errors";
import { useAppIsActive } from "../state/useAppIsActive";
import { makeIdempotencyKey } from "../utils/keys";
import type { ChatClient } from "./client";

export interface HomeActionCallbacks {
  onCompanionAction?: (action: CompanionAction) => void;
  onCompanionSpeech?: (body: string | null) => void;
  onReplyComplete?: () => void;
  /** The two on the canvas play it out by themselves, so nothing else shows that TA never got it. */
  onActionFailed?: () => void;
}

export function useHomeAction(
  client: ChatClient | undefined,
  companionId: string | undefined,
  isActive: boolean,
  callbacks?: HomeActionCallbacks,
) {
  const appActive = useAppIsActive();
  const dispatch = useRef<((action: CompanionAction) => void) | undefined>(undefined);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useLayoutEffect(() => {
    if (!client || !companionId || !isActive || !appActive) return;
    const speech = roomSpeech(text => callbacksRef.current?.onCompanionSpeech?.(text));
    let active = true;
    const seenIds = new Set<string>();
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let pollEpoch = 0;

    const clearPoll = () => {
      if (pollTimer !== undefined) {
        clearTimeout(pollTimer);
        pollTimer = undefined;
      }
    };

    const pollReplies = (chatId: string, since: ChatMessage, epoch: number, attempt = 0) => {
      if (!active || epoch !== pollEpoch || attempt >= 20) return;
      clearPoll();
      pollTimer = setTimeout(async () => {
        pollTimer = undefined;
        if (!active || epoch !== pollEpoch) return;
        try {
          const page = await client.getChat(chatId);
          if (!active || epoch !== pollEpoch) return;
          for (const item of page.items) {
            if (item.status === "RECALLED") speech.remove(item.id);
          }
          for (const item of roomReplies(page.items, companionId, since, seenIds)) {
            seenIds.add(item.id);
            if (item.action) callbacksRef.current?.onCompanionAction?.(item.action);
            speech.push(item.id, item.text);
          }
          if (page.chat.replying) pollReplies(chatId, since, epoch, attempt + 1);
          else callbacksRef.current?.onReplyComplete?.();
        } catch (error) {
          if (!active || epoch !== pollEpoch) return;
          if (error instanceof ApiProblemError && [401, 403, 404].includes(error.status)) speech.stop();
          if (attempt < 2 && !(error instanceof ApiProblemError && error.status < 500)) {
            pollReplies(chatId, since, epoch, attempt + 1);
          }
        }
      }, 1500);
    };

    dispatch.current = action => {
      const key = makeIdempotencyKey("home-action");
      void sendRetried(() => client.sendAction(companionId, action, key), () => !active).then(result => {
        if (!active) return;
        if (!result) callbacksRef.current?.onActionFailed?.();
        else if (result.replying) {
          pollEpoch++;
          pollReplies(result.chatId, result.message, pollEpoch);
        }
      });
    };
    return () => {
      active = false;
      speech.stop();
      dispatch.current = undefined;
      clearPoll();
    };
  }, [client, companionId, isActive, appActive]);

  return (action: CompanionAction) => {
    if (isActive && appActive) dispatch.current?.(action);
  };
}
