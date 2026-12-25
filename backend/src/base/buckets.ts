/** Counting requests: how many somebody may make at once and as time goes by. The limits themselves are in http/limits.ts. */
import { RequestProblem } from "./http.ts";

/** Callers remembered at most, per limit: past it, the one not heard from the longest is forgotten. */
export const MOST_CALLERS = 10_000;

export const tooMany = (seconds: number): RequestProblem =>
  new RequestProblem(429, "RATE_LIMITED", "Too many requests; wait before the next one.", seconds);

/** The first entry of a Map is the one set the longest ago: these maps set an entry anew whenever it is used. */
export const trim = (map: Map<string, unknown>, most: number): void => {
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
