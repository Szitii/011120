import type { AccountStanding } from "../../../contracts/chat.ts";
import { ageGateFor, ApiProblemError, isSuspended, safeClientMessage } from "../api/errors.ts";
import type { LastIdentity } from "../auth/last-identity.ts";
import type { LoadState } from "../components/PageStates.tsx";
import type { ActiveIdentityContext } from "../contracts.ts";

export type Refused = Extract<LoadState<never>, { kind: "error" }>;

/**
 * One try at finding out who this is. The server's word counts. When it takes longer than `waitMs`, or does not come
 * at all, the app opens with what this phone kept. False when there was no answer to go by: worth another try.
 */
export async function findIdentity({ ask, kept, waitMs, isCurrent, standing, onAnswer, onKept, onClosed, onRefused }: {
  ask: () => Promise<ActiveIdentityContext>;
  kept: Promise<LastIdentity | undefined> | undefined;
  waitMs: number;
  isCurrent: () => boolean;
  /** Asked when the server lets this sign-in do nothing: the account may have been closed on another phone. */
  standing?: () => Promise<AccountStanding>;
  onAnswer: (value: ActiveIdentityContext) => Promise<void>;
  onKept: (last: LastIdentity) => void;
  onClosed: () => void;
  onRefused: (state: Refused) => void;
}): Promise<boolean> {
  const openKept = (last?: LastIdentity) => { if (last && isCurrent()) onKept(last); };
  let asking = true;
  const early = setTimeout(() => void kept?.then(last => { if (asking) openKept(last); }), waitMs);
  try {
    const value = await ask().finally(() => { asking = false; clearTimeout(early); });
    if (!isCurrent()) return false;
    await onAnswer(value);
    return true;
  } catch (error) {
    if (standing && error instanceof ApiProblemError && error.code === "FORBIDDEN") {
      const answer = await standing().catch(() => undefined);
      if (!isCurrent()) return false;
      if (answer?.status === "CLOSED") {
        onClosed();
        return true;
      }
    }
    const refused: Refused = { kind: "error", ...safeClientMessage(error), ageGate: ageGateFor(error), suspended: isSuspended(error) };
    // Only an answer closes the app again. Without one, what the server last said stands.
    const last = refused.retry ? await kept : undefined;
    if (!isCurrent()) return false;
    openKept(last);
    onRefused(refused);
    return !refused.retry;
  }
}
