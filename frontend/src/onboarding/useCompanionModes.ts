import { useCallback, useEffect, useState } from "react";
import type { ChatClient } from "../chat/client";
import { resolveCompanionMode, type CompanionModes } from "./companion-setup";

const EMPTY: CompanionModes = {};

export function useCompanionModes(client: ChatClient | undefined, ownerId: string | undefined, ids: string, visible: boolean) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ client: ChatClient; ownerId: string; modes: CompanionModes }>();
  const refreshModes = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!client || !ownerId || !visible || !ids) return;
    let active = true;
    const companionIds = ids.split(",");
    void Promise.all(companionIds.map(async id => {
      const [base, keys] = await Promise.allSettled([client.getConnection?.(id), client.listAgentKeys?.(id)]);
      return [id, resolveCompanionMode(id, base.status === "fulfilled" ? base.value?.kind : undefined,
        keys.status === "fulfilled" ? keys.value?.items ?? [] : undefined, Date.now())] as const;
    })).then(entries => {
      if (active) setSnapshot({ client, ownerId, modes: Object.fromEntries(entries) });
    });
    return () => { active = false; };
  }, [client, ids, ownerId, revision, visible]);

  return {
    modes: snapshot?.client === client && snapshot?.ownerId === ownerId ? snapshot?.modes ?? EMPTY : EMPTY,
    refreshModes,
  };
}
