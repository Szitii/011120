/**
 * The platform's model keys as the console shows them: for each company the catalog uses, its
 * first key and its backup key.
 *
 * An operator sets or replaces a key here. The console seals it for the API server and stores the
 * sealed text (chat/key-box.ts, migration 0088); it cannot open a key again, and it holds none of
 * its own. So everything it shows comes from the database: what was set here (the last 4
 * characters, when, by whom) and what the API server last said (where the key it uses is from,
 * and what the company says is left on it).
 */
import type { Balance } from "../chat/model-keys.ts";

/** One key of one company: the catalog's provider name, the key's name, and whether it is the backup. */
export interface VendorKey { readonly key: string; readonly keyEnv: string; readonly backup?: boolean }

/** companion_admin.model_keys, as the database answers it. */
export interface SavedKeys {
  /** What to seal with; null until the API server has run once with this feature. */
  box: string | null;
  keys: { name: string; tail: string | null; setAt: string | null; setBy: string | null;
    used: "STORED" | "ENV" | "NONE" | null; unreadable: boolean; balance: Balance | null; reportedAt: string | null }[];
}

export interface VendorStatus {
  key: string; keyEnv: string;
  /** This row is the company's backup key. */
  backup: boolean;
  /** The key set in the console, or null. */
  stored: { tail: string; at: string; by: string } | null;
  /** Where the key the API server uses is from: the console, its own environment, none. null: it has not said yet. */
  used: "STORED" | "ENV" | "NONE" | null;
  /** The API server could not open the key set here (its own secret was changed since). */
  unreadable: boolean;
  /** What the company says is left; null: no key, or this company has no balance API. */
  balance: Balance | null;
  /** When the API server said all this. */
  reportedAt: string | null;
}

/** Every key of the catalog's companies, with what the database knows of it. */
export function vendorStatus(vendors: readonly VendorKey[], saved: SavedKeys): VendorStatus[] {
  return vendors.map(v => {
    const row = saved.keys.find(k => k.name === v.keyEnv);
    return { key: v.key, keyEnv: v.keyEnv, backup: v.backup === true,
      stored: row?.tail == null ? null : { tail: row.tail, at: row.setAt ?? "", by: row.setBy ?? "" },
      used: row?.used ?? null, unreadable: row?.unreadable === true, balance: row?.balance ?? null, reportedAt: row?.reportedAt ?? null };
  });
}
