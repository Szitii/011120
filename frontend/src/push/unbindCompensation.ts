export type PendingPushUnbind = {
  installationId: string;
  pushToken?: string;
  baseUrl: string;
  retryCount: number;
  updatedAt: string;
  nextRetryAt: string;
};

type CompensationState = {
  items: PendingPushUnbind[];
  activeBinding?: {
    installationId: string;
    boundAt: string;
  };
  /** Signed out unheard by the server: the phone itself has yet to stop taking notifications. */
  stillListening?: true;
};

export type CompensationStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export const PUSH_UNBIND_COMPENSATION_KEY = "companion:push-unbind-compensation:v1";
export const MAX_PUSH_UNBIND_RETRIES = 5;
const BASE_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 300_000;

export function unbindBackoffMs(retryCount: number): number {
  const clamped = Math.max(0, Math.min(10, retryCount));
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, clamped));
}

function emptyState(): CompensationState {
  return { items: [] };
}

function isValidItem(value: unknown): value is PendingPushUnbind {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.installationId === "string" &&
    row.installationId.length > 0 &&
    typeof row.baseUrl === "string" &&
    row.baseUrl.length > 0 &&
    typeof row.retryCount === "number" &&
    typeof row.updatedAt === "string" &&
    typeof row.nextRetryAt === "string"
  );
}

/**
 * Checks whether a pending unbind was superseded by a newer login binding on the same device.
 */
export function isUnbindSuperseded(
  entry: PendingPushUnbind,
  activeBinding?: CompensationState["activeBinding"],
): boolean {
  if (!activeBinding || activeBinding.installationId !== entry.installationId) return false;
  const boundMs = Date.parse(activeBinding.boundAt);
  const entryMs = Date.parse(entry.updatedAt);
  if (Number.isNaN(boundMs) || Number.isNaN(entryMs)) return true;
  return boundMs >= entryMs;
}

const queueTail: { current: Promise<unknown> } = { current: Promise.resolve() };
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = queueTail.current.then(work, work);
  queueTail.current = next.catch(() => undefined);
  return next;
}

export function createPushUnbindCompensation(storage: CompensationStorage) {
  async function readState(): Promise<CompensationState> {
    const raw = await storage.getItem(PUSH_UNBIND_COMPENSATION_KEY).catch(() => null);
    if (!raw) return emptyState();
    try {
      const parsed = JSON.parse(raw) as Partial<CompensationState>;
      const items = Array.isArray(parsed.items) ? parsed.items.filter(isValidItem) : [];
      const activeBinding =
        parsed.activeBinding &&
        typeof parsed.activeBinding.installationId === "string" &&
        typeof parsed.activeBinding.boundAt === "string"
          ? parsed.activeBinding
          : undefined;
      return { items, activeBinding, ...(parsed.stillListening === true ? { stillListening: true } : {}) };
    } catch {
      return emptyState();
    }
  }

  async function writeState(state: CompensationState): Promise<void> {
    if (state.items.length === 0 && !state.activeBinding && !state.stillListening) {
      await storage.removeItem(PUSH_UNBIND_COMPENSATION_KEY);
      return;
    }
    await storage.setItem(PUSH_UNBIND_COMPENSATION_KEY, JSON.stringify(state));
  }

  return {
    recordFailure(
      input: { installationId: string; pushToken?: string; baseUrl: string },
      nowMs = Date.now(),
    ): Promise<PendingPushUnbind> {
      return serialized(async () => {
        const state = await readState();
        const nowIso = new Date(nowMs).toISOString();
        const nextRetryAt = new Date(nowMs + unbindBackoffMs(0)).toISOString();
        const entry: PendingPushUnbind = {
          installationId: input.installationId,
          ...(input.pushToken ? { pushToken: input.pushToken } : {}),
          baseUrl: input.baseUrl.replace(/\/$/, ""),
          retryCount: 0,
          updatedAt: nowIso,
          nextRetryAt,
        };
        const items = [
          entry,
          ...state.items.filter(item => item.installationId !== input.installationId),
        ];
        // Clear stale activeBinding if this device just logged out and failed to unbind.
        const activeBinding =
          state.activeBinding?.installationId === input.installationId ? undefined : state.activeBinding;
        await writeState({ items, activeBinding, stillListening: true });
        return entry;
      });
    },

    /** Runs `silence` when the phone has yet to stop by itself. Needs no account. False when it has to be tried again. */
    silencePhone(silence: () => Promise<void>): Promise<boolean> {
      return serialized(async () => {
        const { stillListening, ...state } = await readState();
        if (!stillListening) return true;
        try { await silence(); } catch { return false; }
        await writeState(state);
        return true;
      });
    },

    markDeviceBound(installationId: string, nowMs = Date.now()): Promise<void> {
      return serialized(async () => {
        const state = await readState();
        await writeState({
          items: state.items.filter(item => item.installationId !== installationId),
          activeBinding: { installationId, boundAt: new Date(nowMs).toISOString() },
        });
      });
    },

    listPending(): Promise<PendingPushUnbind[]> {
      return serialized(async () => (await readState()).items);
    },

    flush(
      execute: (entry: PendingPushUnbind) => Promise<"done" | "drop" | "retry">,
      options?: { nowMs?: number; force?: boolean },
    ): Promise<{ completed: number; dropped: number; remaining: number }> {
      return serialized(async () => {
        const nowMs = options?.nowMs ?? Date.now();
        const force = options?.force ?? false;
        const state = await readState();
        if (state.items.length === 0) return { completed: 0, dropped: 0, remaining: 0 };

        let completed = 0;
        let dropped = 0;
        const remaining: PendingPushUnbind[] = [];

        for (const entry of state.items) {
          if (isUnbindSuperseded(entry, state.activeBinding) || entry.retryCount >= MAX_PUSH_UNBIND_RETRIES) {
            dropped += 1;
            continue;
          }
          const dueMs = Date.parse(entry.nextRetryAt);
          if (!force && !Number.isNaN(dueMs) && nowMs < dueMs) {
            remaining.push(entry);
            continue;
          }

          let outcome: "done" | "drop" | "retry";
          try {
            outcome = await execute(entry);
          } catch {
            outcome = "retry";
          }

          if (outcome === "done") {
            completed += 1;
          } else if (outcome === "drop" || entry.retryCount + 1 >= MAX_PUSH_UNBIND_RETRIES) {
            dropped += 1;
          } else {
            const nextRetryCount = entry.retryCount + 1;
            remaining.push({
              ...entry,
              retryCount: nextRetryCount,
              updatedAt: new Date(nowMs).toISOString(),
              nextRetryAt: new Date(nowMs + unbindBackoffMs(nextRetryCount)).toISOString(),
            });
          }
        }

        // Re-read activeBinding in case a concurrent login bound the device while execute() ran.
        const latest = await readState();
        const filteredRemaining = remaining.filter(entry => !isUnbindSuperseded(entry, latest.activeBinding));
        await writeState({ ...latest, items: filteredRemaining });
        return { completed, dropped, remaining: filteredRemaining.length };
      });
    },
  };
}
