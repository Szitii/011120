import { useCallback, useEffect, useState } from "react";
import type { PlatformFeatures } from "../../../contracts/chat.ts";
import { ApiProblemError, safeClientMessage } from "../api/errors.ts";
import type { ChatClient } from "../chat/client.ts";
import { poll } from "./polling.ts";

const RETRY_MS = 5_000;

interface Api { chat?: Pick<ChatClient, "features"> }
export interface FeatureRead { value?: PlatformFeatures; error?: { title: string; retry: boolean } }

/** Only an answer switches something off. What is closed the server refuses by itself, so a switch known from before opens nothing. */
export function afterFailedRead(known: PlatformFeatures | undefined, error: unknown): FeatureRead {
  const denied = error instanceof ApiProblemError && [401, 403, 404].includes(error.status);
  return { value: denied ? undefined : known, error: safeClientMessage(error) };
}

/**
 * The operators' switches. `value` stands while they are read again, in the background as well: a composer that
 * goes away takes the keyboard and the place in the text with it. A read that failed is repeated until one succeeds.
 */
export function useFeatures(api: Api, ownerId: string | undefined, active: boolean) {
  const [last, setLast] = useState<FeatureRead & { api: Api; ownerId: string; revision: number }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const readFeatures = api.chat?.features;
  useEffect(() => {
    if (!active || !ownerId || !readFeatures) return;
    let current = true;
    const stop = poll(async () => {
      try {
        const value = await readFeatures();
        if (current) setLast({ api, ownerId, revision, value });
      } catch (error) {
        if (current) setLast(previous => ({ api, ownerId, revision,
          ...afterFailedRead(previous?.api === api && previous.ownerId === ownerId ? previous.value : undefined, error) }));
        if (safeClientMessage(error).retry) return false;
      }
      stop();
    }, RETRY_MS);
    return () => { current = false; stop(); };
  }, [active, ownerId, api, readFeatures, revision]);
  const known = last?.api === api && last.ownerId === ownerId ? last : undefined;
  const answered = known?.revision === revision;
  const error = answered && !known.value ? known.error : undefined;
  const pending = !!readFeatures && !answered && !known?.value;
  return {
    value: known?.value,
    pending,
    refresh,
    /** For a page that cannot tell yet what is open. */
    notice: error ? `无法确认功能状态。${error.title}` : pending ? "正在确认功能状态…" : undefined,
    retry: error?.retry ? refresh : undefined,
  };
}
