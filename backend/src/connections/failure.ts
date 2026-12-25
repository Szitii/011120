import type { ConnectionFailure } from "../../../contracts/chat.ts";

/**
 * The Owner's own key or agent gave no usable answer, and why: thrown by a model that answers
 * through one, so the failed reply can tell the Owner it was their side and what to look at. `status`:
 * what it answered with, when it answered with an error.
 */
export class ConnectionFailed extends Error {
  readonly reason: ConnectionFailure;
  readonly status: number | undefined;
  constructor(reason: ConnectionFailure, status?: number) {
    super(`The connection failed: ${reason}.`);
    this.name = "ConnectionFailed";
    this.reason = reason;
    this.status = status;
  }
}
