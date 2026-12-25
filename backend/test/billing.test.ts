import assert from "node:assert/strict";
import { createPrivateKey, sign, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { APPLE_ROOT, appleFromEnvironment, appleSigned, AppleStore, NotFromApple, type StoreNotice, type StorePurchase } from "../src/billing/apple.ts";
import { BillingDoor } from "../src/billing/http.ts";
import { Buckets } from "../src/base/buckets.ts";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import { PostgresPersistenceError, type SqlExecutor } from "../src/persistence/postgres/types.ts";
import type { Billing } from "../../contracts/billing.ts";
import { APP_ID, apple, APPLE_AUTHORITY, BUNDLE, bought, notice, party, pem, SIGNS_RECEIPTS, type TestApple } from "./apple-certificates.ts";

const ours = apple(), root = new X509Certificate(ours.pem);
const store = new AppleStore({ bundleId: BUNDLE, appId: APP_ID, root: ours.pem });
const why = (expected: string) => (error: unknown) => error instanceof NotFromApple && error.message === expected;
const OWNER = "00000000-0000-4000-8000-0000000000a1", DAY = 86_400_000;

describe("what Apple signed", () => {
  it("holds the real Apple root, by its fingerprint", () => {
    const real = new X509Certificate(APPLE_ROOT);
    assert.equal(real.fingerprint256.replaceAll(":", ""), "63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179");
    assert.ok(real.ca && real.verify(real.publicKey) && Date.parse(real.validTo) > Date.parse("2039-04-01"));
  });

  it("reads a transaction under the root it was given, and none of it under Apple's own", () => {
    const jws = ours.jws(bought({ transactionId: "77" }));
    assert.equal(appleSigned(jws, root).transactionId, "77");
    assert.throws(() => new AppleStore({ bundleId: BUNDLE, appId: APP_ID }).purchase(jws), why("CHAIN"), "certificates somebody made themselves");
  });

  it("refuses another chain, a certificate made for something else, changed words and no signature", () => {
    const content = bought(), good = ours.jws(content).split(".");
    const from = (parts: Partial<Pick<TestApple, "root" | "authority" | "signer">>) => apple({ root: ours.root, authority: ours.authority, ...parts }).jws(content);
    const named = party(Buffer.from(SIGNS_RECEIPTS, "hex").toString("latin1"), ours.authority, { ca: false });
    assert.ok(named.certificate.includes(Buffer.from(SIGNS_RECEIPTS, "hex")));
    const refused: readonly (readonly [string, unknown, string])[] = [
      ["a chain of their own, which names our root", apple({ root: party("Test Root") }).jws(content), "CHAIN"],
      ["a signer the authority did not make", apple({ root: ours.root, authority: ours.authority, signer: party("Test Signer", party("Test Authority", ours.root, { purpose: APPLE_AUTHORITY }), { purpose: SIGNS_RECEIPTS, ca: false }) }).jws(content), "CHAIN"],
      ["an authority that may not make certificates", from({ authority: party("Test Authority", ours.root, { purpose: APPLE_AUTHORITY, ca: false }) }), "CHAIN"],
      ["a signer without Apple's mark", from({ signer: party("Test Signer", ours.authority, { ca: false }) }), "PURPOSE"],
      ["the mark as part of its name only", from({ signer: named }), "PURPOSE"],
      ["an authority without Apple's mark", (() => { const authority = party("Other Authority", ours.root); return apple({ root: ours.root, authority }).jws(content); })(), "PURPOSE"],
      ["a key of another kind", from({ signer: party("Test Signer", ours.authority, { purpose: SIGNS_RECEIPTS, ca: false, curve: "P-384" }) }), "SIGNATURE"],
      ["changed words", [good[0], Buffer.from(JSON.stringify({ ...content, quantity: 9 })).toString("base64url"), good[2]].join("."), "SIGNATURE"],
      ["another signature", [good[0], good[1], ours.jws(bought()).split(".")[2]].join("."), "SIGNATURE"],
      ["no signature", [good[0], good[1], ""].join("."), "SIGNATURE"],
      ["a signature of nothing but zeros", [good[0], good[1], Buffer.alloc(64).toString("base64url")].join("."), "SIGNATURE"],
      ["their own signature under our certificates", (() => { const said = `${good[0]}.${good[1]}`;
        return `${said}.${sign("sha256", Buffer.from(said), { key: party("Test Signer").key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`; })(), "SIGNATURE"],
      ["not signed at all", ours.jws(content, { alg: "none", x5c: ours.x5c }), "ALGORITHM"],
      ["another algorithm", ours.jws(content, { alg: "HS256", x5c: ours.x5c }), "ALGORITHM"],
      ["two certificates", ours.jws(content, { alg: "ES256", x5c: ours.x5c.slice(0, 2) }), "ALGORITHM"],
      ["four certificates", ours.jws(content, { alg: "ES256", x5c: [...ours.x5c, ours.x5c[2]] }), "ALGORITHM"],
      ["no certificates", ours.jws(content, { alg: "ES256" }), "ALGORITHM"],
      ["a certificate that is none", ours.jws(content, { alg: "ES256", x5c: ["bm9uZQ==", ours.x5c[1], ours.x5c[2]] }), "CERTIFICATE"],
      ["a number for a certificate", ours.jws(content, { alg: "ES256", x5c: [1, ours.x5c[1], ours.x5c[2]] }), "CERTIFICATE"],
      ["no message", undefined, "FORMAT"], ["two parts", "a.b", "FORMAT"], ["no JSON", "e30.x.y", "ALGORITHM"], ["a list", `${Buffer.from("[]").toString("base64url")}.e30.x`, "FORMAT"],
      ["words that are no JSON", (() => { const said = `${good[0]}.${Buffer.from("no").toString("base64url")}`;
        return `${said}.${sign("sha256", Buffer.from(said), { key: createPrivateKey(ours.signer.key.export({ format: "pem", type: "pkcs8" })), dsaEncoding: "ieee-p1363" }).toString("base64url")}`; })(), "FORMAT"],
    ];
    for (const [what, jws, code] of refused) assert.throws(() => store.purchase(jws), why(code), what);
  });

  it("asks that the certificates were good on the day it was signed, not today", () => {
    const old = apple({ root: ours.root, authority: ours.authority, signer: party("Old Signer", ours.authority, { purpose: SIGNS_RECEIPTS, ca: false, from: "2020-01-01", to: "2022-01-01" }) });
    assert.equal(store.purchase(old.jws(bought({ signedDate: Date.parse("2021-06-01") }))).signedAt, "2021-06-01T00:00:00.000Z");
    assert.throws(() => store.purchase(old.jws(bought())), why("EXPIRED"));
    assert.throws(() => store.purchase(old.jws(bought({ signedDate: Date.parse("2019-06-01") }))), why("EXPIRED"));
    for (const signedDate of [undefined, "2021", -1, 9e15]) assert.throws(() => store.purchase(ours.jws(bought({ signedDate }))), why("DATE"));
  });

  it("takes a purchase of this App alone, and what it says in our words", () => {
    const at = Date.parse("2026-12-20T10:00:00Z");
    assert.deepEqual(store.purchase(ours.jws(bought({ transactionId: "5", originalTransactionId: "4", purchaseDate: at, signedDate: at + 1000, quantity: 3, appAccountToken: OWNER.toUpperCase() }))), {
      store: "APPLE", environment: "PRODUCTION", transactionId: "5", chainId: "4", product: "credits.small", kind: "CREDITS", quantity: 3, accountToken: OWNER, priceMilli: 300000, currency: "JPY",
      storefront: "JPN", purchasedAt: "2026-12-20T10:00:00.000Z", expiresAt: null, revokedAt: null, refundMilli: 0, signedAt: "2026-12-20T10:00:01.000Z" } satisfies StorePurchase);
    const plain = store.purchase(ours.jws(bought({ environment: "Sandbox", originalTransactionId: undefined, quantity: undefined, price: undefined, currency: undefined, storefront: undefined, appAccountToken: "nobody" })));
    assert.deepEqual([plain.environment, plain.chainId === plain.transactionId, plain.quantity, plain.accountToken, plain.priceMilli, plain.currency, plain.storefront], ["SANDBOX", true, 1, null, null, null, null]);
    // How much was given back: all of it where Apple tells no share.
    for (const [revocationPercentage, share] of [[undefined, 100000], [40000, 40000], [100000, 100000], [0, 0], [-1, 100000], ["40", 100000]] as const) {
      const back = store.purchase(ours.jws(bought({ revocationDate: at, revocationPercentage })));
      assert.deepEqual([back.refundMilli, back.revokedAt], [share, "2026-12-20T10:00:00.000Z"]);
    }
    assert.deepEqual(["Auto-Renewable Subscription", "Consumable", "Non-Consumable", "Non-Renewing Subscription", undefined].map(type => store.purchase(ours.jws(bought({ type }))).kind), ["MEMBERSHIP", "CREDITS", null, null, null]);
    assert.throws(() => store.purchase(ours.jws(bought({ bundleId: "com.example.other" }))), why("APP"));
    for (const environment of ["Xcode", "LocalTesting", undefined]) assert.throws(() => store.purchase(ours.jws(bought({ environment }))), why("ENVIRONMENT"));
    for (const wrong of [{ quantity: 0 }, { quantity: 1.5 }, { productId: 7 }, { productId: "" }]) assert.throws(() => store.purchase(ours.jws(bought(wrong))), why("FIELD"));
    assert.throws(() => store.purchase(ours.jws(bought({ purchaseDate: null }))), why("DATE"));
  });

  it("reads a notice with the transaction and the renewal inside it", () => {
    const end = Date.now() + 30 * DAY, content = bought({ productId: "member.month", expiresDate: end - 30 * DAY, type: "Auto-Renewable Subscription" });
    const read = (status: number | undefined, renewal: Record<string, unknown> | undefined, more = {}) =>
      store.notice(notice(ours, "DID_RENEW", content, { ...(status === undefined ? {} : { status }), ...(renewal === undefined ? {} : { renewal }), id: "n1", ...more }));
    const renewed = read(1, { renewalDate: end });
    assert.deepEqual([renewed.event.id, renewed.event.kind, renewed.purchase?.transactionId], ["n1", "DID_RENEW", content.transactionId]);
    assert.deepEqual(renewed.membership, { state: "ACTIVE", product: "member.month", expiresAt: new Date(end).toISOString(), graceUntil: null, autoRenew: true }, "the end of the newest period, not of the one it is about");
    assert.deepEqual([read(1, { productId: "member.year" }).membership?.product, read(1, { productId: undefined }).membership?.product], ["member.year", "member.month"], "the plan they are on now");
    assert.equal(read(1, { autoRenewStatus: 0 }, { subtype: "AUTO_RENEW_DISABLED" }).event.kind, "DID_RENEW.AUTO_RENEW_DISABLED");
    assert.deepEqual([2, 3, 4, 5].map(status => read(status, { gracePeriodExpiresDate: end }).membership?.state), ["EXPIRED", "RETRY", "GRACE", "REVOKED"]);
    assert.equal(read(4, { gracePeriodExpiresDate: end, renewalDate: undefined, autoRenewStatus: undefined }).membership?.graceUntil, new Date(end).toISOString());
    for (const [status, renewal] of [[undefined, {}], [9, {}], [1, undefined]] as const) assert.equal(read(status, renewal).membership, null);
    assert.equal(store.notice(notice(ours, "ONE_TIME_CHARGE", bought(), { status: 1, renewal: {} })).membership, null, "credits are no subscription");
    assert.deepEqual([store.notice(notice(ours, "TEST", null)).purchase, store.notice(notice(ours, "TEST", { environment: "Sandbox", ...bought({ environment: "Sandbox" }) })).purchase?.environment], [null, "SANDBOX"]);
    const summary = { notificationType: "RENEWAL_EXTENSION", subtype: "SUMMARY", notificationUUID: "n2", signedDate: Date.now(), summary: { bundleId: BUNDLE, appAppleId: APP_ID, environment: "Production" } };
    assert.equal(store.notice(ours.jws(summary)).event.kind, "RENEWAL_EXTENSION.SUMMARY");
    for (const [notificationType, place] of [["RESCIND_CONSENT", "appData"], ["UNCLAIM_SEATS", "unclaimInfo"], ["EXTERNAL_PURCHASE_TOKEN", "externalPurchaseToken"]] as const) {
      const told = (bundleId: string) => store.notice(ours.jws({ notificationType, notificationUUID: "n3", signedDate: Date.now(), [place]: { bundleId, appAppleId: APP_ID } }));
      assert.deepEqual([told(BUNDLE).event.kind, told(BUNDLE).purchase], [notificationType, null], "not about a purchase, and taken all the same: refused, Apple would send it five times more");
      assert.throws(() => told("com.example.other"), why("APP"));
    }
    // Somebody else's App, the wrong place, or parts that do not belong together.
    assert.throws(() => store.notice(ours.jws({ ...summary, summary: undefined })), why("APP"));
    for (const data of [{ bundleId: "com.example.other" }, { appAppleId: 1 }, { appAppleId: undefined }]) assert.throws(() => read(1, {}, { data }), why("APP"));
    assert.throws(() => read(1, {}, { data: { environment: "Sandbox", appAppleId: undefined } }), why("ENVIRONMENT"));
    assert.throws(() => read(1, { originalTransactionId: "1" }), why("RENEWAL"));
    assert.throws(() => read(1, { environment: "Sandbox" }), why("RENEWAL"));
    assert.throws(() => store.notice(ours.jws({ ...summary, notificationType: undefined, subtype: undefined })), why("FIELD"));
    assert.throws(() => read(1, {}, { data: { signedTransactionInfo: apple({ root: party("Test Root") }).jws(content) } }), why("CHAIN"), "each part is signed by itself");
  });

  it("is set up by two names in the environment, or not at all", () => {
    const said: string[] = [], log = (message: string) => { said.push(message); };
    assert.equal(appleFromEnvironment({}, log), undefined);
    assert.deepEqual(said, [], "closed is the normal state, and nothing to report");
    assert.ok(appleFromEnvironment({ APPLE_BUNDLE_ID: ` ${BUNDLE} `, APPLE_APP_ID: String(APP_ID) }, log) instanceof AppleStore);
    for (const env of [{ APPLE_BUNDLE_ID: BUNDLE }, { APPLE_APP_ID: "1234567890" }, { APPLE_BUNDLE_ID: BUNDLE, APPLE_APP_ID: "id123" }, { APPLE_BUNDLE_ID: "a b", APPLE_APP_ID: "1234567890" }]) {
      assert.equal(appleFromEnvironment(env, log), undefined);
    }
    assert.equal(said.length, 4);
  });
});

// ---------- the three doors ----------

const billing: Billing = { accountToken: OWNER, products: [], membership: null, owedCredits: 0 };
const submitted: StorePurchase[] = [], notices: unknown[][] = [];
let answerNotice: () => unknown = () => ({ status: "DONE" });
const server: SqlExecutor = { query: async (_sql, values) => { notices.push([...values]); return { rows: [{ payload: answerNotice() }] as never }; } };
const sessions = { resolve: async (token: string) => ({ ownerId: OWNER, owner: {} as OwnerApiPort, ...(token === "agent" ? { agent: { keyId: "k", companionId: "c", scopes: [] } } : {}),
  billing: { billing: async () => billing, submit: async purchase => {
    if (purchase.product === "down") throw new PostgresPersistenceError("DATABASE_UNAVAILABLE", "gone");
    submitted.push(purchase);
    return purchase.product === "strange" ? { status: "NOT_READY", finish: false } : { status: "DONE", finish: true };
  } } } satisfies AuthenticatedOwnerSession) };
const logged: string[] = [], faults: string[] = [], servers: ReturnType<typeof createMobileHttpServer>[] = [];
const open = async (door?: BillingDoor) => {
  const http = createMobileHttpServer(sessions, "supabase-auth", undefined, undefined, false, what => { faults.push(what); }, door);
  servers.push(http);
  const port = await new Promise<number>(resolve => http.listen(0, "127.0.0.1", () => resolve((http.address() as AddressInfo).port)));
  return async (path: string, body?: unknown, options: { token?: string | null; method?: string } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...(options.token === null ? {} : { authorization: `Bearer ${options.token ?? "good"}` }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers, body: await response.json() as Record<string, unknown> & { code?: string } };
  };
};
after(() => { for (const http of servers) { http.closeAllConnections(); http.close(); } });
const door = (limits?: Buckets) => new BillingDoor({ apple: store, server, log: line => { logged.push(line); }, ...(limits === undefined ? {} : { limits }) });

describe("the doors", () => {
  it("are not there while no store is set up", async () => {
    const send = await open();
    assert.deepEqual([(await send("/v0/billing")).body.code, (await send("/v0/billing/apple", { transactions: [ours.jws(bought())] })).body.code], ["ROUTE_NOT_FOUND", "ROUTE_NOT_FOUND"]);
    const stranger = await send("/store/apple", { signedPayload: notice(ours, "TEST", null) }, { token: null });
    assert.deepEqual([stranger.status, stranger.body.code], [404, "ROUTE_NOT_FOUND"]);
    assert.equal((await send("/store/google", {}, { token: null })).status, 401, "nothing else opens without a sign-in");
    assert.deepEqual([submitted.length, notices.length], [0, 0]);
  });

  it("tell a signed-in Owner what is on sale, and book what their App brings", async () => {
    const send = await open(door());
    assert.deepEqual([(await send("/v0/billing")).status, (await send("/v0/billing/?x=1")).body], [200, billing]);
    assert.equal((await send("/v0/billing", undefined, { token: null })).status, 401);
    assert.equal((await send("/v0/billing", undefined, { token: "agent" })).status, 403, "an agent key buys nothing");
    for (const [path, body, method] of [["/v0/billing", {}, "POST"], ["/v0/billing/apple", undefined, "GET"], ["/v0/billing/google", {}, "POST"]] as const) {
      assert.equal((await send(path, body, { method })).status, 404, `${method} ${path}`);
    }
    const good = ours.jws(bought({ transactionId: "900" }));
    const answer = await send("/v0/billing/apple", { transactions: [good, "not signed", ours.jws(bought({ transactionId: "901", productId: "strange" }))] });
    assert.deepEqual([answer.status, answer.body], [200, { items: [{ transactionId: "900", status: "DONE", finish: true }, { transactionId: null, status: "INVALID", finish: false },
      { transactionId: "901", status: "NOT_READY", finish: false }], billing }]);
    assert.deepEqual(submitted.map(p => p.transactionId), ["900", "901"]);
    for (const body of [{}, { transactions: [] }, { transactions: "x" }, { transactions: Array(9).fill(good) }, { transactions: [good], more: 1 }, [good]]) {
      assert.deepEqual([(await send("/v0/billing/apple", body)).body.code], ["INVALID_REQUEST"], JSON.stringify(body).slice(0, 40));
    }
    // Eight of them fit into the 64 KB of a request.
    assert.equal((await send("/v0/billing/apple", { transactions: Array.from({ length: 8 }, () => ours.jws(bought({ appAccountToken: OWNER, filler: "x".repeat(1500) }))) })).status, 200);
    // The database is away: the App hears that, and brings it again.
    assert.equal((await send("/v0/billing/apple", { transactions: [ours.jws(bought({ productId: "down" }))] })).status, 503);
  });

  it("take Apple's notices without a sign-in, and say yes only when it is booked", async () => {
    const send = await open(door()), post = (signedPayload: unknown, more = {}) => send("/store/apple", { signedPayload, ...more }, { token: null });
    notices.length = 0; faults.length = 0;
    const signed = notice(ours, "ONE_TIME_CHARGE", bought({ transactionId: "55" }), { id: "n-55" });
    assert.deepEqual([(await post(signed, { later: true })).status, (notices[0] as [StoreNotice["event"], StorePurchase, null])[0].id, (notices[0]![1] as StorePurchase).transactionId, notices[0]![2]], [200, "n-55", "55", null]);
    answerNotice = () => ({ status: "NOT_READY" });
    assert.deepEqual([(await post(signed)).status, faults], [503, ["POST /store/apple 503 PRODUCT_UNKNOWN"]], "to be sent again, and the operators hear of it");
    answerNotice = () => { throw Object.assign(new Error("gone"), { code: "57P01" }); };
    assert.equal((await post(signed)).status, 503);
    answerNotice = () => ({ status: "DONE" });
    const asked = notices.length;
    for (const body of [undefined, 7, "a.b.c", apple({ root: party("Test Root") }).jws({ notificationType: "TEST" })]) assert.deepEqual([(await post(body)).status, (await post(body)).body.code], [400, "INVALID_SIGNATURE"]);
    assert.deepEqual([notices.length, logged], [asked, []], "a stranger's never gets to the database, nor into the log");
    assert.equal((await post(notice(ours, "TEST", null, { data: { bundleId: "com.example.other" } }))).status, 400);
    assert.deepEqual(logged.map(line => (JSON.parse(line) as { why: string }).why), ["APP"], "Apple's own that is not taken is something to look into");
    assert.equal((await send("/store/apple", undefined, { token: null })).status, 404);
    assert.equal((await send("/store/apple", { signedPayload: "x".repeat(65 * 1024) }, { token: null })).status, 413);
  });

  it("read no more of a stranger's body than a notice may have", async () => {
    await open(door());
    const { port } = servers.at(-1)!.address() as AddressInfo;
    // Neither body ever ends: an answer means that nobody waited for the rest.
    const sent = (headers: Record<string, string>, first: string) => new Promise<number | "cut">(resolve => {
      const asked = request({ host: "127.0.0.1", port, path: "/store/apple", method: "POST", headers }, response => { response.resume(); resolve(response.statusCode!); asked.destroy(); });
      asked.on("error", () => resolve("cut"));
      asked.write(first);
    });
    for (const length of ["100000", "10000000000"]) assert.equal(await sent({ "content-length": length }, "{"), 413);
    assert.ok([413, "cut"].includes(await sent({ "transfer-encoding": "chunked" }, "x".repeat(66 * 1024))));
  });

  it("have a limit of their own for each address", async () => {
    const send = await open(door(new Buckets(3, 0.001))), post = () => send("/store/apple", { signedPayload: notice(ours, "TEST", null) }, { token: null });
    assert.deepEqual([(await post()).status, (await post()).status, (await post()).status], [200, 200, 200]);
    const refused = await post();
    assert.deepEqual([refused.status, refused.body.code, Number(refused.headers.get("retry-after")) > 0], [429, "RATE_LIMITED", true]);
    assert.equal((await send("/v0/billing")).status, 200, "the App's requests are counted elsewhere");
  });
});

it("is described in its own contract, which the checks read", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const yaml = read("contracts/openapi/billing.yaml");
  for (const path of ["/billing:", "/billing/apple:", "/store/apple:"]) assert.ok(yaml.includes(`\n  ${path}`), path);
  assert.match(read("package.json"), /contracts\/openapi\/billing\.yaml/);
  assert.equal(pem(ours.root), ours.pem);
});
