/**
 * An Apple of our own for tests: a root, an authority and a signer with keys made on the spot, and what
 * they sign in Apple's format. Node reads certificates but makes none, so the few DER pieces are written here.
 */
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts), n = body.length;
  return Buffer.concat([Buffer.from(n < 0x80 ? [tag, n] : n < 0x100 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 0xff]), body]);
};
const seq = (...parts: Buffer[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const name = (text: string) => seq(der(0x31, seq(oid("550403"), der(0x14, Buffer.from(text, "latin1")))));
const stamp = (date: string) => der(0x18, Buffer.from(`${date.replaceAll("-", "")}000000Z`));
const ECDSA_SHA256 = seq(oid("2a8648ce3d040302"));

export const SIGNS_RECEIPTS = "2a864886f76364060b01", APPLE_AUTHORITY = "2a864886f76364060201";
interface Party { readonly name: string; readonly key: KeyObject; readonly publicKey: KeyObject; readonly certificate: Buffer }

/** A certificate, by itself (`by` left out) or by somebody. `purpose`: the extension Apple marks it with. */
export function party(title: string, by?: Party, options: { purpose?: string | undefined; ca?: boolean; from?: string; to?: string; curve?: string; inName?: string } = {}): Party {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: options.curve ?? "P-256" });
  const extensions = [...(options.ca === false ? [] : [seq(oid("551d13"), der(0x01, Buffer.from([0xff])), der(0x04, seq(der(0x01, Buffer.from([0xff])))))]),
    ...(options.purpose === undefined ? [] : [seq(oid(options.purpose), der(0x04, der(0x05)))])];
  const signed = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from(`01${randomUUID().replaceAll("-", "")}`, "hex")), ECDSA_SHA256, name(by?.name ?? title),
    seq(stamp(options.from ?? "2020-01-01"), stamp(options.to ?? "2049-01-01")), name(title), publicKey.export({ format: "der", type: "spki" }),
    ...(extensions.length === 0 ? [] : [der(0xa3, seq(...extensions))]));
  return { name: title, key: privateKey, publicKey, certificate: seq(signed, ECDSA_SHA256, der(0x03, Buffer.from([0]), sign("sha256", signed, by?.key ?? privateKey))) };
}

export const pem = (who: Party): string => `-----BEGIN CERTIFICATE-----\n${who.certificate.toString("base64")}\n-----END CERTIFICATE-----`;
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Three certificates in a row and what the first one signs. */
export function apple(options: { root?: Party; authority?: Party; signer?: Party } = {}) {
  const root = options.root ?? party("Test Root", undefined);
  const authority = options.authority ?? party("Test Authority", root, { purpose: APPLE_AUTHORITY });
  const signer = options.signer ?? party("Test Signer", authority, { purpose: SIGNS_RECEIPTS, ca: false });
  const x5c = [signer, authority, root].map(who => who.certificate.toString("base64"));
  return {
    root, authority, signer, pem: pem(root), x5c,
    jws(content: unknown, header: Record<string, unknown> = { alg: "ES256", x5c }): string {
      const said = `${part(header)}.${part(content)}`;
      return `${said}.${sign("sha256", Buffer.from(said), { key: signer.key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    },
  };
}
export type TestApple = ReturnType<typeof apple>;

export const BUNDLE = "com.example.companion", APP_ID = 1234567890;
let numbers = 2_000_000_000_000_000;
/** A new transaction number. */
export const transaction = (): string => String(numbers += 1);

/** The content of a transaction as Apple sends it, with fields the server does not know among them. */
export const bought = (fields: Record<string, unknown> = {}): Record<string, unknown> => {
  const transactionId = (fields.transactionId as string | undefined) ?? transaction();
  return { transactionId, originalTransactionId: transactionId, bundleId: BUNDLE, productId: "credits.small", purchaseDate: Date.now() - 1000, originalPurchaseDate: Date.now() - 1000,
    quantity: 1, type: fields.expiresDate === undefined ? "Consumable" : "Auto-Renewable Subscription", inAppOwnershipType: "PURCHASED", signedDate: Date.now(), environment: "Production", transactionReason: "PURCHASE", storefront: "JPN",
    storefrontId: "143462", price: 300000, currency: "JPY", appTransactionId: "1", somethingNew: { a: 1 }, ...fields };
};
/** A notice about a transaction (and the renewal of a subscription), each signed by itself. */
export const notice = (from: TestApple, type: string, content: Record<string, unknown> | null, more: { subtype?: string; status?: number; renewal?: Record<string, unknown>; signedDate?: number; id?: string; data?: Record<string, unknown> } = {}) => {
  const environment = content?.environment ?? "Production";
  return from.jws({ notificationType: type, ...(more.subtype === undefined ? {} : { subtype: more.subtype }), notificationUUID: more.id ?? randomUUID(), version: "2.0", signedDate: more.signedDate ?? Date.now(),
    data: { ...(environment === "Production" ? { appAppleId: APP_ID } : {}), bundleId: BUNDLE, bundleVersion: "1", environment, ...(more.status === undefined ? {} : { status: more.status }),
      ...(content === null ? {} : { signedTransactionInfo: from.jws(content) }),
      ...(more.renewal === undefined ? {} : { signedRenewalInfo: from.jws({ originalTransactionId: content?.originalTransactionId, autoRenewProductId: content?.productId, productId: content?.productId,
        autoRenewStatus: 1, renewalDate: content?.expiresDate, environment, signedDate: more.signedDate ?? Date.now(), ...more.renewal }) }), ...more.data } });
};
