/**
 * The only way the server calls an address an Owner typed in (their provider's API base or their
 * own agent). It must not become a way into our own network (SSRF):
 *   - https only, port 443, no user:password, query or fragment in the URL;
 *   - every address the name resolves to must be public, checked when the connection is made
 *     (so a name that resolves to a private address later, DNS rebinding, is still refused);
 *     an IP written directly in the URL is checked the same way;
 *   - no redirects are followed, the answer is capped in size and the call in time.
 */
import { Resolver, type lookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  // IPv4-mapped addresses (::ffff:a.b.c.d) are checked against the IPv4 rules above by BlockList itself.
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, prefix, "ipv6");

// IPv6 must also be global unicast (2000::/3): this refuses the old IPv4-compatible (::a.b.c.d)
// and translated (::ffff:0:a.b.c.d) forms and every other special range at once.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

/** A public unicast address: not private, loopback, link-local (cloud metadata), shared, reserved or multicast. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6 && !/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(address) && !globalV6.check(address, "ipv6")) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** The URL if the server may call it, else why not. */
export function checkUrl(raw: string): URL | "INVALID_URL" | "BLOCKED_ADDRESS" {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "INVALID_URL";
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || /\s/.test(raw.trim())
    || (url.port !== "" && url.port !== "443") || raw.length > 500) return "INVALID_URL";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0 && !isPublicAddress(host)) return "BLOCKED_ADDRESS";
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return "BLOCKED_ADDRESS";
  return url;
}

export class BlockedAddressError extends Error {
  constructor() { super("The address is not public."); this.name = "BlockedAddressError"; }
}

type Lookup = typeof lookup;

/**
 * What a name an Owner typed in resolves to, asked over the network directly. dns.lookup would ask in one of four
 * threads that everything else this server looks up shares (sign-in, database, model providers), and holds it for as
 * long as nobody answers. Only when neither kind of address is found is the name not found.
 */
export function resolveWith(resolver: Pick<Resolver, "resolve4" | "resolve6">): Lookup {
  return ((hostname: string, _options: unknown, done: (error: Error | null, addresses: LookupAddress[]) => void) => {
    const found: LookupAddress[] = [];
    let failed: Error | null = null, left = 2;
    const answer = (family: 4 | 6) => (error: Error | null, addresses: string[]) => {
      if (error !== null) failed ??= error;
      else found.push(...addresses.map(address => ({ address, family })));
      left -= 1;
      if (left === 0) done(found.length > 0 ? null : failed, found.sort((a, b) => a.family - b.family));
    };
    resolver.resolve4(hostname, answer(4));
    resolver.resolve6(hostname, answer(6));
  }) as unknown as Lookup;
}
/** Two tries, so that one lost packet does not make a good address unreachable: some seven seconds at most. */
const byNetwork = resolveWith(new Resolver({ timeout: 2_000, tries: 2 }));

/** A lookup that fails unless every address is public; answers in whichever form the caller asked for. */
export function publicLookup(resolve: Lookup = byNetwork): Lookup {
  return ((hostname: string, options: unknown, callback: unknown) => {
    const done = (typeof options === "function" ? options : callback) as (error: Error | null, address?: unknown, family?: number) => void;
    const wanted = (typeof options === "object" && options !== null ? options : {}) as { all?: boolean };
    resolve(hostname, { ...(wanted as object), all: true }, (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => {
      if (error) return done(error);
      if (addresses.length === 0 || addresses.some(entry => !isPublicAddress(entry.address))) return done(new BlockedAddressError());
      if (wanted.all) return done(null, addresses);
      return done(null, addresses[0]!.address, addresses[0]!.family);
    });
  }) as Lookup;
}

export interface PostResult {
  readonly status: number;
  /** The parsed JSON answer, or undefined when it was not JSON. */
  readonly body: unknown;
}

export type PostJson = (url: URL, headers: Record<string, string>, body: unknown, options: { signal: AbortSignal; timeoutMs: number }) => Promise<PostResult>;

/** An answer as it came: the status, its headers (names in lower case) and the body as text. */
export interface RawResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

/**
 * Like PostJson, for a caller that reads the answer itself (headers, or a body that is not one JSON
 * document). `enough`: asked after each piece of a body that arrives as an event stream; true ends
 * the call there with what has come (such a stream may be left open by the other side after it has
 * said everything).
 */
export type PostRaw = (url: URL, headers: Record<string, string>, body: unknown,
  options: { signal: AbortSignal; timeoutMs: number; enough?: (text: string) => boolean }) => Promise<RawResult>;

const MAX_ANSWER_BYTES = 512 * 1024;

/** POSTs JSON to a checked URL through publicLookup. Rejects on a blocked address, timeout, abort or oversized answer. */
export function createPostRaw(resolve: Lookup = byNetwork): PostRaw {
  const lookup = publicLookup(resolve);
  return (url, headers, body, { signal, timeoutMs, enough }) => new Promise<RawResult>((resolvePost, reject) => {
    const payload = Buffer.from(JSON.stringify(body));
    const call = request({
      protocol: "https:", hostname: url.hostname.replace(/^\[|\]$/g, ""), port: 443, path: `${url.pathname}`, method: "POST",
      headers: { accept: "application/json", ...headers, "content-type": "application/json", "content-length": String(payload.length) },
      lookup, signal, timeout: timeoutMs, agent: false,
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      const answered = () => {
        const seen = Object.fromEntries(Object.entries(response.headers).flatMap(([name, value]) =>
          (value === undefined ? [] : [[name.toLowerCase(), Array.isArray(value) ? value.join(", ") : value]])));
        resolvePost({ status: response.statusCode ?? 0, headers: seen, text: Buffer.concat(chunks).toString("utf8") });
      };
      const stream = enough !== undefined && String(response.headers["content-type"] ?? "").includes("text/event-stream");
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_ANSWER_BYTES) { call.destroy(new Error("The answer is too large.")); return; }
        chunks.push(chunk);
        if (stream && enough(Buffer.concat(chunks).toString("utf8"))) { answered(); call.destroy(); }
      });
      response.on("end", answered);
      response.on("error", reject);
    });
    call.on("timeout", () => call.destroy(new Error("The call timed out.")));
    call.on("error", reject);
    call.end(payload);
  });
}

/** The same call, for an answer that is one JSON document. */
export function createPostJson(resolve: Lookup = byNetwork): PostJson {
  const post = createPostRaw(resolve);
  return async (url, headers, body, options) => {
    const answer = await post(url, headers, body, options);
    let parsed: unknown;
    try { parsed = JSON.parse(answer.text); } catch { parsed = undefined; }
    return { status: answer.status, body: parsed };
  };
}
