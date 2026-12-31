import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { resolveOwnedCompanion } from "../onboarding/companion-setup";
import type { useIdentity } from "./useIdentity";
import type { useRoster } from "./useRoster";

/** Whose home it is on this phone: the one chosen last, or the first of the list. Kept for each account. */
export function useHomeSelection({ authenticatedOwner, ownerId, unconfirmed }: Pick<ReturnType<typeof useIdentity>, "authenticatedOwner" | "ownerId" | "unconfirmed">,
  roster: ReturnType<typeof useRoster>) {
  const key = authenticatedOwner ? `companion:home-selected:v1:${authenticatedOwner}` : undefined;
  const [selectedId, setSelectedId] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  /** Chosen by hand since: what was stored comes too late. */
  const touched = useRef(false);
  useEffect(() => {
    if (!key) return;
    let current = true;
    void AsyncStorage.getItem(key).then(stored => {
      if (current && stored && !touched.current) setSelectedId(stored);
    }).catch(() => undefined).finally(() => { if (current) setLoaded(true); });
    return () => { current = false; };
  }, [key]);

  /** Also one that was made a moment ago, which this page's list does not have yet. */
  const moveIn = useCallback((companionId: string) => {
    touched.current = true;
    setSelectedId(companionId);
    if (key) void AsyncStorage.setItem(key, companionId).catch(() => undefined);
  }, [key]);
  const select = useCallback((companionId: string) => {
    if (ownerId && resolveOwnedCompanion(roster.all, companionId)) moveIn(companionId);
  }, [ownerId, roster.all, moveIn]);

  const companion = ownerId ? roster.find(selectedId) ?? roster.all.at(0) : undefined;
  const listUnconfirmed = unconfirmed || (roster.state.kind === "success" && !!roster.state.unconfirmed);
  useEffect(() => {
    // Only the server's list says that the chosen companion is gone.
    if (!loaded || !ownerId || !key || listUnconfirmed || (roster.state.kind !== "success" && roster.state.kind !== "empty")) return;
    const next = companion?.companionId;
    if (selectedId === next) return;
    setSelectedId(next);
    void (next ? AsyncStorage.setItem(key, next) : AsyncStorage.removeItem(key)).catch(() => undefined);
  }, [loaded, ownerId, key, listUnconfirmed, roster.state.kind, companion?.companionId, selectedId]);

  const scope = ownerId && companion ? { ownerId, companionId: companion.companionId } : undefined;
  return {
    companion, scope,
    scopeKey: scope && JSON.stringify([scope.ownerId, scope.companionId]),
    /** What was stored is known. */
    loaded, select, moveIn,
  };
}
