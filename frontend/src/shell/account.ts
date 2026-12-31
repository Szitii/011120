import type { AccountBinding } from "../auth/account-session";
import type { LocalDataChoice } from "../auth/account-data";
import type { lastIdentity } from "../auth/last-identity";

/** What the app behind the sign-in uses of it. The preview has none. */
export interface ShellAccount extends Partial<Pick<AccountBinding,
  "updatePassword" | "closeAccount" | "closedElsewhere" | "rememberOwner" | "pendingBirthDate" | "clearPendingBirthDate">> {
  generation: number;
  email?: string;
  signal: AbortSignal;
  signOut: (localData?: LocalDataChoice) => void;
  lastIdentity?: ReturnType<typeof lastIdentity>;
  accessToken?: () => Promise<string>;
}
