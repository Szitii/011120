import { validateIdentityContext } from "../adapters/identity-context.ts";
import type { ActiveIdentityContext, OwnerCompanionCollection } from "../contracts.ts";

/** Who this sign-in is and which companions they have, as the server last said. */
export interface LastIdentity { identity: ActiveIdentityContext; companions: OwnerCompanionCollection }

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

/** Enough to open the app, and what the phone keeps of the chats, before the server answers. Kept per account, erased when signing out. */
export function lastIdentity(storage: Storage, userId: string) {
  const key = `companion:last-identity:v1:${userId}`;
  return {
    async read(): Promise<LastIdentity | undefined> {
      try {
        const value = JSON.parse(await storage.getItem(key) ?? "null") as Partial<LastIdentity> | null;
        if (!Array.isArray(value?.companions?.items)) return undefined;
        return { identity: validateIdentityContext(value.identity), companions: value.companions };
      } catch { return undefined; }
    },
    async write(value: LastIdentity) { await storage.setItem(key, JSON.stringify(value)); },
  };
}
