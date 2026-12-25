import { useMemo, useRef, useState } from "react";
import { safeClientMessage } from "../api/errors";
import type { LastIdentity, lastIdentity } from "../auth/last-identity";
import type { ActiveIdentityContext, ClientApi, OwnerCompanionCollection, OwnerCompanionSummary } from "../contracts";
import { resolveOwnedCompanion } from "../onboarding/companion-setup";
import { allCompanions, listed, patchCompanion, rosterItems, saveCompanion, withoutCompanion, type Roster } from "./roster";

/** The user's companions, read again after every change. What a change does to them is in roster.ts. */
export function useRoster(api: ClientApi, phone: ReturnType<typeof lastIdentity> | undefined) {
  const [roster, setRoster] = useState<Roster>({ state: { kind: "idle" } });
  const request = useRef(0);
  const owner = useRef<ActiveIdentityContext>(undefined);
  const all = useMemo(() => allCompanions(roster), [roster]);

  /** What there is stays; `state` is for when there is nothing yet. */
  function unlessListed(state: Roster["state"]) {
    setRoster(current => current.state.kind === "success" ? current : { ...current, state });
  }

  async function reload(keepCurrentOnFailure = false) {
    const id = ++request.current;
    if (!keepCurrentOnFailure) unlessListed({ kind: "loading" });
    try {
      const value = await api.ownerCompanions();
      if (id !== request.current) return;
      setRoster(current => ({ ...current, state: listed(value) }));
      if (owner.current) void phone?.write({ identity: owner.current, companions: value }).catch(() => undefined);
      return value;
    } catch (error) {
      const safe = safeClientMessage(error);
      if (!keepCurrentOnFailure && id === request.current) unlessListed({ kind: "error", ...safe });
    }
  }

  return {
    /** The server's list. */
    state: roster.state,
    items: rosterItems(roster),
    /** With the one just made. */
    all,
    allState: all.length ? { kind: "success" as const, value: { items: all } } : roster.state,
    find: (companionId?: string) => resolveOwnedCompanion(all, companionId),
    reload,
    /** An answer still on its way is not used any more. */
    cancel() { request.current++; },
    /** Whose list it is: the phone keeps the two together. */
    belongsTo(identity: ActiveIdentityContext) { owner.current = identity; },
    /** What this phone kept, until the server answers. */
    showKept({ identity, companions }: LastIdentity) {
      owner.current = identity;
      unlessListed(listed(companions, true));
    },
    patch(companionId: string, change: Partial<OwnerCompanionSummary>) { setRoster(current => patchCompanion(current, companionId, change)); },
    save(companion: OwnerCompanionSummary) { setRoster(current => saveCompanion(current, companion)); },
    remove(companionId: string, answer?: OwnerCompanionCollection) { setRoster(current => withoutCompanion(current, companionId, answer)); },
  };
}
