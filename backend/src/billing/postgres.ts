import type { Billing, PurchaseStatus } from "../../../contracts/billing.ts";
import { persistenceError, type SqlExecutor } from "../persistence/postgres/types.ts";
import type { StoreNotice, StorePurchase } from "./apple.ts";

/** What an Owner's session may ask about buying (migration 0160); the rules are in the database. */
export interface BillingPort {
  billing(): Promise<Billing>;
  /** Books one purchase whose signature was checked. */
  submit(purchase: StorePurchase): Promise<{ status: Exclude<PurchaseStatus, "INVALID">; finish: boolean }>;
}
/** What became of a notice: NO_OWNER and IGNORED are fine too, NOT_READY is to be sent again. */
export type NoticeStatus = Exclude<PurchaseStatus, "INVALID"> | "NO_OWNER" | "IGNORED";

const ask = async <T>(executor: SqlExecutor, sql: string, values: readonly unknown[]): Promise<T> => {
  try {
    return (await executor.query<{ payload: T }>(`select ${sql} as payload`, values)).rows[0]!.payload;
  } catch (error) {
    throw persistenceError(error);
  }
};

/** Uses the same authenticated transaction executor as the rest of the Owner API. */
export class PostgresBillingAdapter implements BillingPort {
  readonly #executor: SqlExecutor;
  constructor(executor: SqlExecutor) { this.#executor = executor; }

  billing(): ReturnType<BillingPort["billing"]> {
    return ask(this.#executor, "public.billing_get()", []);
  }

  submit(purchase: StorePurchase): ReturnType<BillingPort["submit"]> {
    return ask(this.#executor, "public.billing_submit($1::jsonb)", [purchase]);
  }
}

/** The store itself speaking: no Owner is signed in. */
export const takeNotice = async (server: SqlExecutor, notice: StoreNotice): Promise<NoticeStatus> =>
  (await ask<{ status: NoticeStatus }>(server, "public.billing_notice($1::jsonb,$2::jsonb,$3::jsonb)", [notice.event, notice.purchase, notice.membership])).status;
