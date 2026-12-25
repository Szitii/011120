/**
 * How much one caller may ask of this server. Everything here is in memory, bounded in size and lost
 * on a restart: these limits are there so that nobody can crowd the others out, not to count anything.
 * They count requests, whatever each costs; how much of the database one Owner may hold at once is
 * limited where it is asked (CONNECTIONS_OF_ONE in persistence/postgres/client.ts).
 *
 * What the app needs, from its pollers (frontend/src/state/polling.ts and who uses it): with a reply on
 * the way, a phone asks for that chat every 1.5 seconds, the chat list every 4, the badges every 12 and
 * the agent keys every 15, each only after the last one was answered. That is 64 requests a minute, 80
 * with the private messages open; opening the app adds a burst of a few dozen. Ten a second with 600 at
 * once is seven phones at their busiest. A local agent asks some 25 times a minute (its long poll takes
 * 20 seconds).
 */
import { isIP } from "node:net";
import type { IncomingMessage } from "node:http";
import { sha256 } from "../companion-import/canonical.ts";
import { ApiAuthenticationError, OwnerSessionError, RequestProblem, type AuthenticatedOwnerSession } from "./types.ts";

/** Callers remembered at most, per limit: past it, the one not heard from the longest is forgotten. */
const MOST_CALLERS = 10_000;

const tooMany = (seconds: number): RequestProblem =>
  new RequestProblem(429, "RATE_LIMITED", "Too many requests; wait before the next one.", seconds);

/** The first entry of a Map is the one set the longest ago: these maps set an entry anew whenever it is used. */
const trim = (map: Map<string, unknown>, most: number): void => {
  while (map.size > most) map.delete(map.keys().next().value!);
};

/** Per caller: `size` requests at once, and `perSecond` more as time goes by. */
export class Buckets {
  readonly #size: number;
  readonly #perSecond: number;
  readonly #most: number;
  readonly #now: () => number;
  readonly #left = new Map<string, { left: number; at: number }>();

  constructor(size: number, perSecond: number, most = MOST_CALLERS, now: () => number = () => performance.now()) {
    this.#size = size;
    this.#perSecond = perSecond;
    this.#most = most;
    this.#now = now;
  }

  /** Takes one, or refuses the request (429) when there is none. */
  take(who: string): void {
    const now = this.#now(), was = this.#left.get(who);
    const left = was === undefined ? this.#size : Math.min(this.#size, was.left + (now - was.at) / 1000 * this.#perSecond);
    this.#left.delete(who);
    this.#left.set(who, { left: left < 1 ? left : left - 1, at: now });
    trim(this.#left, this.#most);
    if (left < 1) throw tooMany(Math.ceil((1 - left) / this.#perSecond));
  }

  giveBack(who: string): void {
    const was = this.#left.get(who);
    if (was !== undefined) was.left = Math.min(this.#size, was.left + 1);
  }

  get callers(): number { return this.#left.size; }
}

/** Whose requests a session's are: the Owner's from all their devices, or one agent key's. */
export const callerOf = (session: AuthenticatedOwnerSession): string =>
  session.agent === undefined ? session.ownerId : `agent:${session.agent.keyId}`;

/**
 * Reading a whole file and keeping an import (up to 256 KB each, for good): what costs far more than
 * anything else a caller can ask for, and the database sets no limit on. Every other thing that can be
 * made or sent has one there.
 */
const COSTLY = /^\/v0\/(?:companion-imports(?:\/[a-z-]+)?|chat-logs\/speakers)$/;

export class RequestLimits {
  readonly #callers: Buckets;
  readonly #unsigned: Buckets;
  readonly #unknown: Buckets;
  readonly #costly: Buckets;
  /** Whom each sign-in seen lately belonged to, by its hash: their requests are counted as theirs, wherever they come from. */
  readonly #known = new Map<string, string>();

  constructor(callers = new Buckets(600, 10), unsigned = new Buckets(120, 1), costly = new Buckets(20, 1 / 300), unknown = new Buckets(600, 10)) {
    this.#callers = callers;
    this.#unsigned = unsigned;
    this.#unknown = unknown;
    this.#costly = costly;
  }

  /**
   * Who a request is from. Asking that is itself work (a call to Supabase, or a query), so it is only asked
   * within a limit: the caller's own for a sign-in that was good before, otherwise one of the address's two.
   * Requests without any sign-in have the small one. A sign-in not seen before has the large one, which gets
   * its request back once the sign-in turns out to be good (or cannot be checked now, which is not the
   * caller's doing). So an address that runs out of unsigned requests still lets its people in: a mobile
   * network has many behind one address, and to this server each of them is new again whenever the app
   * refreshes the sign-in (about every hour) and after a restart. Made-up sign-ins do use up the large one:
   * while somebody sends more than that from an address, only those already known behind it get through.
   */
  async session(token: string | undefined, address: string | undefined,
    resolve: (token: string) => Promise<AuthenticatedOwnerSession>): Promise<AuthenticatedOwnerSession> {
    if (token === undefined) {
      if (address !== undefined) this.#unsigned.take(address);
      throw new ApiAuthenticationError("AUTHENTICATION_REQUIRED");
    }
    const hash = sha256(token);
    const known = this.#known.get(hash);
    if (known !== undefined) this.#callers.take(known);
    else if (address !== undefined) this.#unknown.take(address);
    let session: AuthenticatedOwnerSession;
    try {
      session = await resolve(token);
    } catch (error) {
      if (error instanceof ApiAuthenticationError) this.#known.delete(hash);
      if (error instanceof OwnerSessionError && error.code === "SERVICE_UNAVAILABLE" && known === undefined && address !== undefined) {
        this.#unknown.giveBack(address);
      }
      throw error;
    }
    const who = callerOf(session);
    this.#known.delete(hash);
    this.#known.set(hash, who);
    trim(this.#known, MOST_CALLERS);
    if (known === undefined) {
      if (address !== undefined) this.#unknown.giveBack(address);
      this.#callers.take(who);
    }
    return session;
  }

  /** One request without a sign-in from this address, where none is asked for. */
  unsigned(address: string): void { this.#unsigned.take(address); }

  /** The tighter limit on what is costly. */
  costly(who: string, method: string, pathname: string): void {
    if (method === "POST" && COSTLY.test(pathname)) this.#costly.take(who);
  }
}

/** Request bodies in memory at once over the whole server (it has 512 MB), and announced by one caller. The largest single one is 4.5 MB. */
const MAX_HELD_BYTES = 64 * 1024 * 1024;
const MAX_HELD_BY_ONE = 12 * 1024 * 1024;
/** A message is this small: it goes through also while a few callers fill the room with files that never end. */
const SMALL_BYTES = 64 * 1024;

/** Bodies one caller may have on the way or in work at once: a phone has a few, and each is a request that stays open until all of it has come. */
const MAX_BODIES_OF_ONE = 32;

/** The room one body has: `arrived` counts what came of it, or refuses it when the server is full; `free` gives all of it back, once. */
export interface BodyShare { arrived(bytes: number): void; free(): void }

/**
 * What a caller says it will send counts against that caller at once, and against the whole server only as it
 * comes in: room that is only spoken for is room for the others.
 */
export class BodyRoom {
  readonly #most: number;
  readonly #mostByOne: number;
  #held = 0;
  readonly #by = new Map<string, { bytes: number; bodies: number }>();

  constructor(most = MAX_HELD_BYTES, mostByOne = MAX_HELD_BY_ONE) {
    this.#most = most;
    this.#mostByOne = mostByOne;
  }

  /** Room for a body that will have so many bytes, or a refusal. */
  take(who: string, bytes: number): BodyShare {
    const mine = this.#by.get(who) ?? { bytes: 0, bodies: 0 };
    if (mine.bytes + bytes > this.#mostByOne || mine.bodies >= MAX_BODIES_OF_ONE) throw tooMany(5);
    mine.bytes += bytes;
    mine.bodies += 1;
    this.#by.set(who, mine);
    let here = 0, given = false;
    return {
      arrived: more => {
        if (here + more > SMALL_BYTES && this.#held + more > this.#most) throw new RequestProblem(503, "SERVICE_UNAVAILABLE", "The service is busy; try again in a moment.");
        here += more;
        this.#held += more;
      },
      free: () => {
        if (given) return;
        given = true;
        this.#held -= here;
        mine.bytes -= bytes;
        mine.bodies -= 1;
        if (mine.bodies === 0) this.#by.delete(who);
      },
    };
  }

  get held(): number { return this.#held; }
}

/** Of a body nobody will read, this much is let in, for so long, and from so many at once. The app sends text files of up to 8 MB, to be told that they are too long. */
const LEFT_BYTES = 10 * 1024 * 1024, LEFT_MS = 30_000, LEFT_AT_ONCE = 4;
/** How long the others have to read their answer, and a small body to come after it. */
const LAST_WORD_MS = 2_000;

/**
 * The rest of a body whose request is answered already: refused at the door, or too long. A connection broken off in
 * the middle of an upload takes the answer with it, and an app cannot tell that from no network, so the rest is read
 * and dropped. All of it still goes through the memory, and nobody has to sign in to send some: beyond a few at once
 * nothing more is read, and the connection ends once the caller had a moment to read the answer.
 */
export class Leftovers {
  #now = 0;

  /** To be called when the answer is ready, before it is sent. */
  drop(request: IncomingMessage): void {
    const { headers, socket } = request;
    if (request.complete || request.destroyed || (headers["content-length"] === undefined && headers["transfer-encoding"] === undefined)) return;
    // A small one takes no place: it crowds nobody.
    const bytes = Number(headers["content-length"] ?? LEFT_BYTES), counted = bytes > SMALL_BYTES;
    let left = LEFT_BYTES, reading = !counted || (bytes <= LEFT_BYTES && this.#now < LEFT_AT_ONCE);
    if (reading && counted) this.#now += 1;
    const cut = (): void => { socket.destroy(); };
    let timer = setTimeout(cut, reading && counted ? LEFT_MS : LAST_WORD_MS);
    const notReading = (): void => {
      if (reading && counted) this.#now -= 1;
      reading = false;
    };
    // The connection's end, not the request's: once it is answered, a request is told nothing of a caller who leaves.
    const over = (): void => { clearTimeout(timer); notReading(); socket.off("close", over); };
    socket.once("close", over);
    // Listening is what keeps Node from reading it all by itself once the answer is out.
    request.on("error", () => undefined).once("end", over).on("data", (piece: Buffer) => {
      if (!reading || (left -= piece.length) >= 0) return;
      notReading();
      request.pause();
      clearTimeout(timer);
      timer = setTimeout(cut, LAST_WORD_MS);
    });
    if (reading) request.resume(); else request.pause();
  }

  /**
   * The same before the answer is made, for a caller who is signed in: some phones stop listening once an upload is cut
   * short, and tell the person that there is no network instead of what the answer says. Over at once where nothing more
   * is read, and at the latest when the request may take no longer (requestTimeout of the server).
   */
  async outlast(request: IncomingMessage): Promise<void> {
    if (request.complete || request.destroyed || Number(request.headers["content-length"] ?? LEFT_BYTES) > LEFT_BYTES || this.#now >= LEFT_AT_ONCE) return;
    this.#now += 1;
    await new Promise<void>(resolve => { request.once("end", resolve).once("close", resolve).resume(); });
    this.#now -= 1;
  }
}

/** One after another, and nobody twice: whole chat exports, each of which takes a process and its memory for a second or more. */
export class Line {
  readonly #in = new Set<string>();
  #last: Promise<void> = Promise.resolve();

  /**
   * Waits until those before are done; refused (429) to who is in the line already. What it returns lets the next one in.
   * Who hangs up (`gone`) waits no longer, and may come back at once: a phone that lost its connection tries again.
   */
  async turn(who: string, gone: AbortSignal): Promise<() => void> {
    if (this.#in.has(who)) throw tooMany(5);
    this.#in.add(who);
    const before = this.#last;
    let next = (): void => undefined, over = false;
    this.#last = new Promise(resolve => { next = resolve; });
    const left = Promise.withResolvers<void>(), leave = (): void => { left.resolve(); };
    if (gone.aborted) leave(); else gone.addEventListener("abort", leave, { once: true });
    await Promise.race([before, left.promise]);
    gone.removeEventListener("abort", leave);
    return () => {
      if (over) return;
      over = true;
      this.#in.delete(who);
      void before.then(next);
    };
  }
}

/** One caller's address: an IPv4 address, or the /64 network of an IPv6 one (a single line is given all of it). */
function network(address: string): string | undefined {
  const plain = address.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  if (isIP(plain) === 4) return plain;
  if (isIP(plain) !== 6 || plain.includes("%")) return undefined;
  const [head = "", tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split("::");
  const left = head === "" ? [] : head.split(":"), right = tail ? tail.split(":") : [];
  return [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right].slice(0, 4).join(":");
}

/**
 * Where a request came from. Behind Fly's proxy the connection is the proxy's own, and Fly-Client-IP is
 * what the proxy says of the caller; anywhere else that header is the caller's own words, and so is not
 * read. A request with anything but one address in it counts as from the proxy itself.
 */
export function addressOf(request: IncomingMessage, behindFly: boolean): string {
  const told = behindFly ? request.headersDistinct["fly-client-ip"] : undefined;
  return (told?.length === 1 ? network(told[0]!) : undefined) ?? network(request.socket.remoteAddress ?? "") ?? "unknown";
}
