/**
 * 内购与会员. Everything here answers 404 while the server has no store set up: then the App shows no
 * way to buy anything, as on a server before 0.11.0.
 *
 *   GET  /v0/billing         Billing
 *   POST /v0/billing/apple   ApplePurchases -> ApplePurchasesResult
 *
 * Buying, with StoreKit 2 (iOS):
 *   1. GET /v0/billing for what is on sale; the names and prices come from the store, by `id`.
 *   2. Buy with `accountToken` as the appAccountToken: that is how the server knows whose it is.
 *   3. POST the signed transaction (jwsRepresentation). Only when its `finish` is true, finish the
 *      transaction; otherwise leave it, StoreKit hands it over again the next time the App starts.
 * The same call takes what StoreKit hands over at the start of the App (Transaction.unfinished) and what
 * "恢复购买" brings (Transaction.currentEntitlements). Sending one twice changes nothing.
 */
export interface Billing {
  /** Goes with every purchase (StoreKit: appAccountToken). */
  accountToken: string;
  /** What is on sale now; credits only while this Owner can spend them (GET /v0/wallet: enabled, not FROZEN). Empty: sell nothing, but go on showing what the Owner has. */
  products: BillingProduct[];
  /** The membership that counts now; null: none. */
  membership: BillingMembership | null;
  /** Credits given back by a refund after they were spent. New ones pay this first; it does not touch the free quota of the day. */
  owedCredits: number;
}

/** `id` is the product's id at every store. */
export type BillingProduct =
  | { id: string; kind: "CREDITS"; credits: number }
  | { id: string; kind: "MEMBERSHIP"; plan: string; title: string };

export type BillingStore = "APPLE" | "GOOGLE" | "WEB";

export interface BillingMembership {
  plan: string;
  title: string;
  product: string;
  store: BillingStore;
  /** GRACE: the store could not charge the last renewal and tries again; the member keeps everything meanwhile. */
  state: "ACTIVE" | "GRACE";
  /** When the paid period ends (ISO time); it goes on after that when `autoRenew`. */
  expiresAt: string;
  /** Left out while the store has not said. */
  autoRenew?: boolean;
}

/** 1 to 8 signed transactions, each as StoreKit gave it (the whole request at most 64 KB). */
export interface ApplePurchases { transactions: string[] }

/**
 * DONE: booked, now or before. OTHER_ACCOUNT: another account of ours bought it (say so, and that it is not
 * moved to this one). TEST_ONLY: bought in Apple's test environment by an account that is not on the team's
 * list; noted, nothing given. NOT_READY: the server does not know the product yet; bring it again later.
 * INVALID: not a transaction of this App signed by Apple.
 */
export type PurchaseStatus = "DONE" | "OTHER_ACCOUNT" | "TEST_ONLY" | "NOT_READY" | "INVALID";

export interface ApplePurchasesResult {
  /** One for each transaction sent, in the same order. */
  items: { transactionId: string | null; status: PurchaseStatus; finish: boolean }[];
  /** As GET /v0/billing answers now. */
  billing: Billing;
}

/** One charge in the data export (GET /v0/export). */
export interface ExportedPurchase {
  store: BillingStore;
  /** Bought in the store's test environment: nothing was paid. */
  test: boolean;
  transactionId: string;
  product: string;
  quantity: number;
  credits: number;
  purchasedAt: string;
  /** The end of a membership's period; null: credits. */
  expiresAt: string | null;
  refundedPercent: number;
}
