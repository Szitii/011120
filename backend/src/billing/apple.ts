/**
 * What Apple says was bought, read from its signed messages without asking Apple anything: a
 * transaction (from the App, or inside a notice) and a notice (App Store Server Notifications V2).
 * Both are JWS with their certificates along. Fields we do not know are left alone: Apple adds some
 * every few months.
 *
 * Not looked up: whether a certificate was revoked (that would ask Apple; their own library makes it optional).
 */
import { verify, X509Certificate } from "node:crypto";

/**
 * Apple Root CA - G3, which Apple publishes at https://www.apple.com/certificateauthority/ (valid until 2039-04-30), SHA-256
 * 63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179. Everything else is trusted only through it.
 */
export const APPLE_ROOT = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;

/** Extensions Apple puts in: 1.2.840.113635.100.6.11.1 in what signs receipts, 1.2.840.113635.100.6.2.1 in the authority over it. */
const SIGNS_RECEIPTS = Buffer.from("2a864886f76364060b01", "hex");
const APPLE_AUTHORITY = Buffer.from("2a864886f76364060201", "hex");

/** Not signed by Apple, or not for this App. The message says which check it failed, and nothing of the content. */
export class NotFromApple extends Error {
  constructor(why: string) {
    super(why);
    this.name = "NotFromApple";
  }
}
const refuse = (why: string): never => { throw new NotFromApple(why); };

/** The values inside a DER value (a SEQUENCE, an explicit tag). Of a certificate Node has read, so well formed. */
function inside(der: Buffer): { tag: number; body: Buffer }[] {
  const found: { tag: number; body: Buffer }[] = [];
  for (let at = 0; at < der.length;) {
    const tag = der[at]!, first = der[at + 1]!, more = first > 0x80 ? first & 0x7f : 0;
    const from = at + 2 + more, length = more === 0 ? first : der.readUIntBE(at + 2, more);
    found.push({ tag, body: der.subarray(from, from + length) });
    at = from + length;
  }
  return found;
}

/** Whether a certificate has an extension: looked for among its extensions, not anywhere in its bytes. */
function hasExtension(certificate: X509Certificate, id: Buffer): boolean {
  const signed = inside(inside(certificate.raw)[0]!.body)[0]!.body;
  const extensions = inside(signed).find(part => part.tag === 0xa3);
  return extensions !== undefined && inside(inside(extensions.body)[0]!.body).some(extension => inside(extension.body)[0]!.body.equals(id));
}

const certificateOf = (value: unknown): X509Certificate => {
  try {
    if (typeof value === "string") return new X509Certificate(Buffer.from(value, "base64"));
  } catch { /* no certificate */ }
  return refuse("CERTIFICATE");
};
const issued = (certificate: X509Certificate, by: X509Certificate): boolean => certificate.checkIssued(by) && certificate.verify(by.publicKey);

type Fields = Readonly<Record<string, unknown>>;
const json = (part: string): Fields => {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as Fields;
  } catch { /* not JSON */ }
  return refuse("FORMAT");
};

/** The content of a message Apple signed; anything else is refused. `root`: Apple's, but in tests. */
export function appleSigned(jws: unknown, root: X509Certificate): Fields {
  const parts = typeof jws === "string" ? jws.split(".") : [];
  if (parts.length !== 3) return refuse("FORMAT");
  const { alg, x5c } = json(parts[0]!);
  if (alg !== "ES256" || !Array.isArray(x5c) || x5c.length !== 3) return refuse("ALGORITHM");
  // The third is the root as they have it: ours is the one that counts.
  const leaf = certificateOf(x5c[0]), authority = certificateOf(x5c[1]);
  if (!authority.ca || !issued(authority, root) || !issued(leaf, authority)) return refuse("CHAIN");
  if (!hasExtension(leaf, SIGNS_RECEIPTS) || !hasExtension(authority, APPLE_AUTHORITY)) return refuse("PURPOSE");
  if (leaf.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1" || !verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key: leaf.publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(parts[2]!, "base64url"))) return refuse("SIGNATURE");
  const content = json(parts[1]!), at = time(content.signedDate);
  // All three were good on the day it was signed: a message stays true after its certificate runs out.
  if ([leaf, authority, root].some(c => at < Date.parse(c.validFrom) || at > Date.parse(c.validTo))) return refuse("EXPIRED");
  return content;
}

/** A moment in milliseconds, as Apple writes them. */
const time = (value: unknown): number =>
  typeof value === "number" && value > 0 && value <= 8.64e15 ? value : refuse("DATE");
const iso = (value: unknown): string => new Date(time(value)).toISOString();
const isoOrNull = (value: unknown): string | null => value === undefined || value === null ? null : iso(value);
const text = (value: unknown, most = 200): string =>
  typeof value === "string" && value.length >= 1 && value.length <= most ? value : refuse("FIELD");

export type StoreEnvironment = "PRODUCTION" | "SANDBOX";
const environmentOf = (value: unknown): StoreEnvironment =>
  value === "Production" ? "PRODUCTION" : value === "Sandbox" ? "SANDBOX" : refuse("ENVIRONMENT");

/** One charge, as the database takes it from any store (billing_record, migration 0160). Times are ISO. */
export interface StorePurchase {
  readonly store: "APPLE";
  readonly environment: StoreEnvironment;
  readonly transactionId: string;
  readonly chainId: string;
  readonly product: string;
  /** What the store sold it as; null: something we do not sell. The console's product must be the same. */
  readonly kind: "CREDITS" | "MEMBERSHIP" | null;
  readonly quantity: number;
  /** The Owner it was bought for (Billing.accountToken); null: bought outside the App. */
  readonly accountToken: string | null;
  readonly priceMilli: number | null;
  readonly currency: string | null;
  readonly storefront: string | null;
  readonly purchasedAt: string;
  /** Of a subscription: the end of this period. */
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  /** How much of it was given back, 100000 for all of it. */
  readonly refundMilli: number;
  readonly signedAt: string;
}
/** A subscription as of a notice. */
export interface StoreMembership {
  readonly state: "ACTIVE" | "GRACE" | "RETRY" | "EXPIRED" | "REVOKED";
  readonly product: string;
  readonly expiresAt: string;
  readonly graceUntil: string | null;
  readonly autoRenew: boolean | null;
}
export interface StoreNotice {
  readonly event: { readonly store: "APPLE"; readonly id: string; readonly kind: string; readonly signedAt: string };
  readonly purchase: StorePurchase | null;
  readonly membership: StoreMembership | null;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const WHOLE = 100_000;
/** Apple's `type`. Only a consumable is a purchase of its own each time: the others come back when they are restored. */
const KINDS: ReadonlyMap<unknown, "CREDITS" | "MEMBERSHIP"> = new Map([["Consumable", "CREDITS"], ["Auto-Renewable Subscription", "MEMBERSHIP"]]);
/** Apple's `status` of a subscription. */
const STATES: Readonly<Record<number, StoreMembership["state"]>> = { 1: "ACTIVE", 2: "EXPIRED", 3: "RETRY", 4: "GRACE", 5: "REVOKED" };

export interface AppleApp {
  /** The App's bundle id, and its number in App Store Connect ("Apple ID"). */
  readonly bundleId: string;
  readonly appId: number;
  /** Tests bring their own. */
  readonly root?: string;
}

/** Reads what Apple signed for one App. */
export class AppleStore {
  readonly #app: AppleApp;
  readonly #root: X509Certificate;

  constructor(app: AppleApp) {
    this.#app = app;
    this.#root = new X509Certificate(app.root ?? APPLE_ROOT);
  }

  /** One signed transaction. */
  purchase(jws: unknown): StorePurchase {
    const t = appleSigned(jws, this.#root);
    if (t.bundleId !== this.#app.bundleId) return refuse("APP");
    const { quantity = 1, revocationPercentage = WHOLE, price, currency, storefront, appAccountToken } = t;
    if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 100) return refuse("FIELD");
    const revokedAt = isoOrNull(t.revocationDate);
    const transactionId = text(t.transactionId);
    return {
      store: "APPLE", environment: environmentOf(t.environment), transactionId, chainId: text(t.originalTransactionId ?? transactionId),
      product: text(t.productId), kind: KINDS.get(t.type) ?? null, quantity: quantity as number,
      accountToken: typeof appAccountToken === "string" && UUID.test(appAccountToken) ? appAccountToken.toLowerCase() : null,
      priceMilli: Number.isSafeInteger(price) ? price as number : null, currency: typeof currency === "string" ? currency.slice(0, 10) : null,
      storefront: typeof storefront === "string" ? storefront.slice(0, 10) : null,
      purchasedAt: iso(t.purchaseDate), expiresAt: isoOrNull(t.expiresDate), revokedAt,
      // A share we cannot read counts as all of it, as before Apple told shares.
      refundMilli: revokedAt === null ? 0
        : Number.isInteger(revocationPercentage) && (revocationPercentage as number) >= 0 && (revocationPercentage as number) <= WHOLE ? revocationPercentage as number : WHOLE,
      signedAt: iso(t.signedDate),
    };
  }

  /** The `signedPayload` of a notice, with the transaction and the renewal inside it, each signed by itself. */
  notice(signedPayload: unknown): StoreNotice {
    const n = appleSigned(signedPayload, this.#root);
    // What a notice is about is in one of five places; only `data` can carry a purchase.
    const data = n.data as Fields | undefined, about = (data ?? n.summary ?? n.externalPurchaseToken ?? n.appData ?? n.unclaimInfo ?? {}) as Fields;
    // The App's number is left out in the test environment.
    if (about.bundleId !== this.#app.bundleId || (about.appAppleId !== undefined && about.appAppleId !== this.#app.appId)
      || (about.environment === "Production" && about.appAppleId === undefined)) return refuse("APP");
    const event = { store: "APPLE", id: text(n.notificationUUID, 100), signedAt: iso(n.signedDate),
      kind: [n.notificationType, n.subtype].filter(part => typeof part === "string" && part !== "").join(".").slice(0, 100) || refuse("FIELD") } as const;
    if (data?.signedTransactionInfo === undefined) return { event, purchase: null, membership: null };
    const purchase = this.purchase(data.signedTransactionInfo);
    if (purchase.environment !== environmentOf(data.environment)) return refuse("ENVIRONMENT");
    const state = STATES[data.status as number];
    if (data.signedRenewalInfo === undefined || state === undefined || purchase.expiresAt === null) return { event, purchase, membership: null };
    const renewal = appleSigned(data.signedRenewalInfo, this.#root);
    if (renewal.originalTransactionId !== purchase.chainId || environmentOf(renewal.environment) !== purchase.environment) return refuse("RENEWAL");
    return { event, purchase, membership: {
      state,
      // The plan and the end of the newest period: the transaction may be about an older one (a refund of last month).
      product: typeof renewal.productId === "string" ? text(renewal.productId) : purchase.product,
      expiresAt: isoOrNull(renewal.renewalDate) ?? purchase.expiresAt,
      graceUntil: isoOrNull(renewal.gracePeriodExpiresDate),
      autoRenew: typeof renewal.autoRenewStatus === "number" ? renewal.autoRenewStatus === 1 : null,
    } };
  }
}

/**
 * The store as the server's environment names it: APPLE_BUNDLE_ID and APPLE_APP_ID (the App's number in App
 * Store Connect), neither a secret. Without both nothing about buying is open.
 */
export function appleFromEnvironment(env: Readonly<Record<string, string | undefined>> = process.env, log: (message: string) => void = console.error): AppleStore | undefined {
  const bundleId = env.APPLE_BUNDLE_ID?.trim() ?? "", appId = env.APPLE_APP_ID?.trim() ?? "";
  if (bundleId === "" && appId === "") return undefined;
  if (!/^[A-Za-z0-9.-]{3,155}$/.test(bundleId) || !/^[1-9]\d{4,14}$/.test(appId)) {
    log("APPLE_BUNDLE_ID and APPLE_APP_ID must both be set (com.example.app, 1234567890); buying stays closed.");
    return undefined;
  }
  return new AppleStore({ bundleId, appId: Number(appId) });
}
