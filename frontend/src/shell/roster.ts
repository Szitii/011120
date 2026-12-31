import type { LoadState } from "../components/PageStates.tsx";
import type { OwnerCompanionCollection, OwnerCompanionSummary } from "../contracts.ts";
import { resolveOwnedCompanion, updateSavedCompanion } from "../onboarding/companion-setup.ts";

/** The user's companions as this app knows them. */
export interface Roster {
  /** The server's list. */
  state: LoadState<OwnerCompanionCollection>;
  /** Made here a moment ago: the list may not have TA yet. */
  created?: OwnerCompanionSummary;
}

/** `unconfirmed`: the list this phone kept, the server's is still to come. */
export const listed = (value: OwnerCompanionCollection, unconfirmed?: true): Roster["state"] =>
  value.items.length ? { kind: "success", value, unconfirmed } : { kind: "empty" };

export const rosterItems = ({ state }: Roster) => state.kind === "success" ? state.value.items : [];

/** Those in the list and the one just made, each of them once. */
export function allCompanions(roster: Roster) {
  const items = rosterItems(roster), { created } = roster;
  return created && !resolveOwnedCompanion(items, created.companionId) ? [...items, created] : items;
}

export function patchCompanion({ state, created }: Roster, companionId: string, change: Partial<OwnerCompanionSummary>): Roster {
  const apply = (item: OwnerCompanionSummary) => item.companionId === companionId ? { ...item, ...change } : item;
  return {
    state: state.kind === "success" ? { kind: "success", value: { items: state.value.items.map(apply) } } : state,
    created: created && apply(created),
  };
}

/** One just made, or given a new name. */
export function saveCompanion(roster: Roster, saved: OwnerCompanionSummary): Roster {
  return { state: { kind: "success", value: { items: updateSavedCompanion(rosterItems(roster), saved) } }, created: saved };
}

/** `answer`: the server's list, when it had to be asked whether TA is gone. */
export function withoutCompanion(roster: Roster, companionId: string, answer?: OwnerCompanionCollection): Roster {
  return {
    state: listed({ items: (answer?.items ?? rosterItems(roster)).filter(item => item.companionId !== companionId) }),
    created: roster.created?.companionId === companionId ? undefined : roster.created,
  };
}
