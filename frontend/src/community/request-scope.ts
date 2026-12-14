/** Invalidate requests on route/identity changes, even when transport cancellation fails. */
export class CommunityRequestScope {
  #epoch = 0;
  begin(): () => boolean {
    const epoch = ++this.#epoch;
    return () => epoch === this.#epoch;
  }
  invalidate(): void { this.#epoch += 1; }
}

export type RequestIdentityToken = {
  epoch: number;
  identityKey: string;
  slot?: number;
};

export function formatIdentityKey(viewer: { kind: string; id: string }): string {
  return `${viewer.kind}:${viewer.id}`;
}

export function isRequestTokenValid(
  captured: RequestIdentityToken,
  current: RequestIdentityToken,
): boolean {
  if (captured.epoch !== current.epoch || captured.identityKey !== current.identityKey) {
    return false;
  }
  return captured.slot === undefined || captured.slot === current.slot;
}

/** Tracks both request generation and active identity so late responses from a previous identity are ignored. */
export class IdentityRequestGuard {
  #epoch = 0;
  #slot = 0;
  #identityKey: string;

  constructor(viewer: { kind: string; id: string }) {
    this.#identityKey = formatIdentityKey(viewer);
  }

  get identityKey(): string {
    return this.#identityKey;
  }

  syncIdentity(viewer: { kind: string; id: string }): boolean {
    const nextKey = formatIdentityKey(viewer);
    if (nextKey === this.#identityKey) return false;
    this.#identityKey = nextKey;
    this.#epoch += 1;
    return true;
  }

  invalidate(): void {
    this.#epoch += 1;
  }

  /** Starts a single-slot request (invalidates earlier requests in the same slot). */
  begin(viewer?: { kind: string; id: string }): () => boolean {
    if (viewer) this.syncIdentity(viewer);
    const slot = ++this.#slot;
    const captured: RequestIdentityToken = {
      epoch: this.#epoch,
      identityKey: this.#identityKey,
      slot,
    };
    return () => isRequestTokenValid(captured, {
      epoch: this.#epoch,
      identityKey: this.#identityKey,
      slot: this.#slot,
    });
  }

  /** Captures the current identity & epoch for concurrent operations under the same identity. */
  capture(): () => boolean {
    const captured: RequestIdentityToken = {
      epoch: this.#epoch,
      identityKey: this.#identityKey,
    };
    return () => isRequestTokenValid(captured, {
      epoch: this.#epoch,
      identityKey: this.#identityKey,
    });
  }
}
