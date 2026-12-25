/**
 * Buying credits and memberships (contracts/billing.ts). Three doors, all 404 while no store is set up
 * (appleFromEnvironment); the two switches, sales and the wallet, are in the database.
 *
 *   GET  /v0/billing         what is on sale and the Owner's membership   (signed in)
 *   POST /v0/billing/apple   { transactions }  what StoreKit gave the App (signed in)
 *   POST /store/apple        { signedPayload } Apple's own notices: nobody is signed in, the signature is
 *                            all there is. Answered 200 only once it is booked; Apple sends anything else
 *                            again, five times over six and a half days.
 */
import { randomUUID } from "node:crypto";
import type { ApplePurchases, ApplePurchasesResult } from "../../../contracts/billing.ts";
import { Buckets } from "../base/buckets.ts";
import { RequestProblem, type MvpHttpRequest, type MvpHttpResponse } from "../base/http.ts";
import type { AuthenticatedOwnerSession } from "../base/session.ts";
import type { SqlExecutor } from "../persistence/postgres/types.ts";
import { NotFromApple, type AppleStore } from "./apple.ts";
import { takeNotice } from "./postgres.ts";

export const STORE_ROUTE = /^\/store\/apple\/?(?:\?|$)/;
/** Signed transactions in one request: eight fit into its 64 KB. */
const MOST_TRANSACTIONS = 8;

const noRoute = (): never => { throw new RequestProblem(404, "ROUTE_NOT_FOUND", "The requested API route was not found."); };
const invalid = (title: string): never => { throw new RequestProblem(400, "INVALID_REQUEST", title); };
const answer = (status: number, body: unknown, traceId: string): MvpHttpResponse =>
  ({ status, body, headers: { "content-type": "application/json", "cache-control": "no-store", "x-trace-id": traceId } });

/** The one field a body has, whatever else stands next to it when it comes from a store. */
const field = (body: unknown, name: string, alone: boolean): unknown => {
  if (body === null || typeof body !== "object" || Array.isArray(body) || (alone && Object.keys(body).some(key => key !== name))) return undefined;
  return (body as Record<string, unknown>)[name];
};

export class BillingDoor {
  readonly #apple: AppleStore | undefined;
  readonly #server: SqlExecutor | undefined;
  readonly #limits: Buckets;
  readonly #log: (message: string) => void;

  /**
   * `server`: the database for the API server itself (no Owner). `limits`: Apple sends a notice for every
   * renewal, many at once and all from its few addresses, so they have more room than strangers elsewhere.
   */
  constructor(input: { apple?: AppleStore | undefined; server?: SqlExecutor; limits?: Buckets; log?: (message: string) => void } = {}) {
    this.#apple = input.apple;
    this.#server = input.server;
    this.#limits = input.limits ?? new Buckets(1200, 20);
    this.#log = input.log ?? console.error;
  }

  /** /v0/billing and /v0/billing/apple; undefined for any other path, and for these while no store is set up. */
  async handle(request: MvpHttpRequest, session: AuthenticatedOwnerSession, traceId: string): Promise<MvpHttpResponse | undefined> {
    const path = /^\/v0\/billing(\/apple)?\/?(?:\?|$)/.exec(request.url), port = session.billing, apple = this.#apple;
    if (path === null || apple === undefined || port === undefined) return undefined;
    const method = request.method.toUpperCase();
    if (path[1] === undefined) return method === "GET" ? answer(200, await port.billing(), traceId) : undefined;
    if (method !== "POST") return undefined;
    const sent = field(request.body, "transactions" satisfies keyof ApplePurchases, true);
    if (!Array.isArray(sent) || sent.length < 1 || sent.length > MOST_TRANSACTIONS) return invalid(`transactions must be 1 to ${MOST_TRANSACTIONS} signed transactions.`);
    const items: ApplePurchasesResult["items"] = [];
    // One after the other: two of the same subscription would only wait for each other.
    for (const jws of sent as unknown[]) {
      try {
        const purchase = apple.purchase(jws);
        items.push({ transactionId: purchase.transactionId, ...await port.submit(purchase) });
      } catch (error) {
        if (!(error instanceof NotFromApple)) throw error;
        items.push({ transactionId: null, status: "INVALID", finish: false });
      }
    }
    return answer(200, { items, billing: await port.billing() } satisfies ApplePurchasesResult, traceId);
  }

  /** POST /store/apple, before anybody is asked to sign in. `refused`: the answer for an error thrown on the way. */
  async notice(request: MvpHttpRequest, refused: (error: unknown, traceId: string) => MvpHttpResponse): Promise<MvpHttpResponse> {
    const traceId = randomUUID();
    return this.#take(request, traceId).catch((error: unknown) => refused(error, traceId));
  }

  async #take(request: MvpHttpRequest, traceId: string): Promise<MvpHttpResponse> {
    const apple = this.#apple, server = this.#server;
    if (apple === undefined || server === undefined || request.method !== "POST") return noRoute();
    const address = request.address ?? "";
    this.#limits.take(address);
    const signed = field(request.read === undefined ? request.body : await request.read(address), "signedPayload", false);
    let notice;
    try {
      notice = apple.notice(signed);
    } catch (error) {
      if (!(error instanceof NotFromApple)) throw error;
      // Signed by Apple and not taken: ours is set up wrong, or theirs changed. Anything else is a stranger's.
      if (!["FORMAT", "ALGORITHM", "CERTIFICATE", "CHAIN", "PURPOSE", "SIGNATURE"].includes(error.message)) {
        this.#log(JSON.stringify({ event: "store_notice_refused", store: "APPLE", why: error.message, traceId }));
      }
      throw new RequestProblem(400, "INVALID_SIGNATURE", "Not a notice of this App signed by Apple.");
    }
    const status = await takeNotice(server, notice);
    if (status === "NOT_READY") throw new RequestProblem(503, "PRODUCT_UNKNOWN", "This product is not set up here yet; send it again later.");
    return answer(200, { status }, traceId);
  }
}
