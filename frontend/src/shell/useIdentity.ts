import { useEffect, useMemo, useRef, useState } from "react";
import type { ClientBootstrap } from "../adapters";
import { RealApiAdapter } from "../adapters/real-api";
import { ageGateFor, isSuspended, safeClientMessage } from "../api/errors";
import { resumeRegistration } from "../auth/birth-date";
import type { LoadState } from "../components/PageStates";
import type { ActiveIdentityContext } from "../contracts";
import type { ViewerSensitiveCache } from "../state/cache";
import { hasConnectionIssue } from "../state/connection-status";
import { poll } from "../state/polling";
import { hapticImpactMedium } from "../utils/haptics";
import type { ShellAccount } from "./account";
import { findIdentity } from "./find-identity";
import type { useSwitchMist } from "./SwitchMist";
import type { useRoster } from "./useRoster";
import type { useSheets } from "./useSheets";

/** How long a start waits for the server before it shows what this phone kept. */
const LAST_IDENTITY_WAIT_MS = 3_000;

/** The server's answer is still to come, and asking again may bring it. */
const isWaiting = (state: LoadState<unknown>) => state.kind === "error" ? state.retry : state.kind === "success" && !!state.unconfirmed;

export type SwitchTarget = { kind: "OWNER" } | { kind: "COMPANION"; id: string; displayName: string };

/**
 * Who is using the app: read at the start, again when that failed, and changed by hand between the user and one of
 * the companions. `onLeave` puts away what belongs to the identity in use, `onSwitched` shows the next one.
 */
export function useIdentity({ client, account, cache, roster, sheets, mist, active, onLeave, onSwitched }: {
  client: ClientBootstrap;
  account: ShellAccount | undefined;
  cache: ViewerSensitiveCache;
  roster: ReturnType<typeof useRoster>;
  sheets: ReturnType<typeof useSheets>;
  mist: ReturnType<typeof useSwitchMist>;
  active: boolean;
  onLeave: (to: SwitchTarget["kind"]) => void;
  onSwitched: (value: ActiveIdentityContext, to: SwitchTarget["kind"]) => void;
}) {
  const [state, setState] = useState<LoadState<ActiveIdentityContext>>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string>();
  const [companionName, setCompanionName] = useState("我的家机");
  const switchBusy = useRef(false);
  const stopWatching = useRef<() => void>(undefined);

  const value = state.kind === "success" ? state.value : undefined;
  const subject = value?.activeSubject;
  const viewer = useMemo(() => subject && { kind: subject.kind, id: subject.id }, [subject?.kind, subject?.id]);
  const id = subject?.id ?? "anonymous";
  const viewerKey = `${viewer?.kind}:${id}`;
  const authenticatedOwner = value?.viewer.ownerId;

  useEffect(() => {
    let current = true;
    setState({ kind: "loading" });
    void load(() => current);
    return () => {
      current = false;
      stopWatching.current?.();
      roster.cancel();
      cache.purgeViewerSensitive();
    };
  }, [client, revision]);
  // A start that got no answer goes on asking by itself: for who this is, then for the companions.
  const waiting = isWaiting(state);
  const rosterWaiting = state.kind === "success" && isWaiting(roster.state);
  useEffect(() => {
    if (!active || switching || (!waiting && !rosterWaiting)) return;
    let current = true;
    const stop = poll(waiting ? () => load(() => current) : async () => !!await roster.reload(true), 5_000, false);
    return () => { current = false; stop(); };
  }, [client, active, switching, waiting, rosterWaiting]);

  function watchAccountRefusal() {
    if (!(client.api instanceof RealApiAdapter)) return;
    stopWatching.current = client.api.watchAccountRefusal((error, ageGate) => {
      cache.purgeViewerSensitive();
      roster.cancel();
      setState({ kind: "error", ...safeClientMessage(error), ageGate, suspended: isSuspended(error) });
    });
  }

  function load(current: () => boolean): Promise<boolean> {
    const epoch = cache.epoch;
    const { api } = client;
    return findIdentity({
      ask: () => api.identityContext().catch(async error => {
        if (ageGateFor(error) !== "BIRTH_DATE_REQUIRED" || !account || !await resumeRegistration(current,
          account.pendingBirthDate, api.chat?.saveOwnerBirthDate, account.clearPendingBirthDate)) throw error;
        return api.identityContext();
      }),
      kept: account?.lastIdentity?.read(),
      waitMs: hasConnectionIssue() ? 0 : LAST_IDENTITY_WAIT_MS,
      isCurrent: () => current() && epoch === cache.epoch,
      standing: account?.closedElsewhere && api instanceof RealApiAdapter ? () => api.accountStanding() : undefined,
      async onAnswer(answer) {
        void account?.rememberOwner?.(answer.viewer.ownerId).catch(() => undefined);
        roster.belongsTo(answer);
        watchAccountRefusal();
        setState({ kind: "success", value: answer });
        void roster.reload();
        // Set in development only. The app also works without the name.
        const sample = client.sample_companionCompanionId && await api.companionProfile(client.sample_companionCompanionId).catch(() => undefined);
        if (sample && current()) setCompanionName(sample.displayName);
      },
      onKept(last) {
        watchAccountRefusal();
        setState(previous => previous.kind === "success" ? previous : { kind: "success", value: last.identity, unconfirmed: true });
        roster.showKept(last);
      },
      onClosed: () => account?.closedElsewhere?.(),
      onRefused: refused => setState(previous => refused.retry && previous.kind === "success" ? previous : refused),
    });
  }

  async function switchTo(target: SwitchTarget) {
    if (switchBusy.current || !value) return;
    switchBusy.current = true;
    hapticImpactMedium();
    setSwitchError(undefined);
    sheets.hideAll();
    const risen = mist.rise();
    if (risen) await risen;

    onLeave(target.kind);
    setSwitching(true);
    cache.purgeViewerSensitive();
    const epoch = cache.epoch;

    try {
      const next = await client.api.identityContext(target.kind === "OWNER" ? undefined : { kind: "COMPANION", id: target.id });
      if (epoch !== cache.epoch) return;
      if (target.kind === "COMPANION") setCompanionName(target.displayName);
      setState({ kind: "success", value: next });
      onSwitched(next, target.kind);
    } catch (error) {
      // The identity in use was never given up. A refusal of the account itself has taken the page already.
      if (epoch !== cache.epoch) return;
      setSwitchError(`切换身份失败。${safeClientMessage(error).title}`);
      sheets.show("identity");
    } finally {
      switchBusy.current = false;
      setSwitching(false);
      mist.clear();
    }
  }

  return {
    state, value, subject, viewer, id, viewerKey,
    /** Opened with what the phone kept: the server has not said yet who this is. */
    unconfirmed: state.kind === "success" && !!state.unconfirmed,
    /** Whose account this is, under every identity. */
    authenticatedOwner,
    /** Only while the user is there as themselves. */
    ownerId: viewer?.kind === "OWNER" && !switching ? authenticatedOwner : undefined,
    scopeKey: JSON.stringify([authenticatedOwner, viewerKey]),
    companionName,
    retry() { setRevision(count => count + 1); },
    switchTo, switching, switchError,
    clearSwitchError() { setSwitchError(undefined); },
  };
}
