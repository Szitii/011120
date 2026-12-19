export type RoomLibraryEntry = {
  workId: string;
  revision: number;
  collected: boolean;
  downloaded: boolean;
  localDigest?: string;
  revoked?: boolean;
};

export type RoomLibraryState = {
  schemaVersion: 1;
  accountId: string;
  entries: RoomLibraryEntry[];
};

export type HomeRequestScope = {
  accountId: string;
  companionId: string;
  generation: number;
};

export function libraryStorageKey(accountId: string): string {
  const clean = accountId.trim();
  if (!clean || /[\p{Cc}:/\s]/u.test(clean)) {
    throw new Error("Invalid accountId for room library");
  }
  return `home:library:v1:${clean}`;
}

export function createEmptyLibrary(accountId: string): RoomLibraryState {
  return { schemaVersion: 1, accountId: accountId.trim(), entries: [] };
}

function sameEntryRef(entry: RoomLibraryEntry, workId: string, revision: number): boolean {
  return entry.workId === workId && entry.revision === revision;
}

export function collectWork(
  state: RoomLibraryState,
  workId: string,
  revision: number,
): RoomLibraryState {
  if (!workId.trim() || !Number.isInteger(revision) || revision < 1) {
    throw new Error("Invalid work reference");
  }
  const existing = state.entries.find(item => sameEntryRef(item, workId, revision));
  if (existing) {
    if (existing.collected || existing.revoked) return state;
    return {
      ...state,
      entries: state.entries.map(item =>
        sameEntryRef(item, workId, revision) ? { ...item, collected: true } : item,
      ),
    };
  }
  return {
    ...state,
    entries: [
      ...state.entries,
      { workId, revision, collected: true, downloaded: false },
    ],
  };
}

export function uncollectWork(
  state: RoomLibraryState,
  workId: string,
  revision: number,
): RoomLibraryState {
  return {
    ...state,
    entries: state.entries
      .map(item => (sameEntryRef(item, workId, revision) ? { ...item, collected: false } : item))
      .filter(item => item.collected || item.downloaded || item.revoked),
  };
}

export function markWorkDownloaded(
  state: RoomLibraryState,
  workId: string,
  revision: number,
  localDigest: string,
): RoomLibraryState {
  const existing = state.entries.find(item => sameEntryRef(item, workId, revision));
  if (existing?.revoked) return state;
  if (existing) {
    return {
      ...state,
      entries: state.entries.map(item =>
        sameEntryRef(item, workId, revision)
          ? { ...item, downloaded: true, localDigest }
          : item,
      ),
    };
  }
  return {
    ...state,
    entries: [
      ...state.entries,
      { workId, revision, collected: false, downloaded: true, localDigest },
    ],
  };
}

export function clearWorkCache(
  state: RoomLibraryState,
  workId: string,
  revision: number,
): RoomLibraryState {
  return {
    ...state,
    entries: state.entries
      .map(item =>
        sameEntryRef(item, workId, revision)
          ? { ...item, downloaded: false, localDigest: undefined }
          : item,
      )
      .filter(item => item.collected || item.downloaded || item.revoked),
  };
}

export function revokeWorkEntry(
  state: RoomLibraryState,
  workId: string,
  revision?: number,
): RoomLibraryState {
  if (revision !== undefined && !state.entries.some(item => sameEntryRef(item, workId, revision))) {
    return { ...state, entries: [...state.entries, { workId, revision, collected: false, downloaded: false, revoked: true }] };
  }
  return {
    ...state,
    entries: state.entries.map(item =>
      item.workId === workId && (revision === undefined || item.revision === revision)
        ? { ...item, revoked: true, downloaded: false, localDigest: undefined }
        : item,
    ),
  };
}

export function encodeRoomLibrary(state: RoomLibraryState): string {
  return JSON.stringify(state);
}

export function parseRoomLibrary(raw: string | null, expectedAccountId: string): RoomLibraryState {
  if (raw === null) return createEmptyLibrary(expectedAccountId);
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid room library");
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== 1 || record.accountId !== expectedAccountId || !Array.isArray(record.entries)) {
    throw new Error("Account mismatch or unsupported room library");
  }
  const seen = new Set<string>();
  const entries: RoomLibraryEntry[] = record.entries.map(item => {
    if (!item || typeof item !== "object") throw new Error("Invalid library entry");
    const entry = item as Record<string, unknown>;
    if (
      typeof entry.workId !== "string"
      || !entry.workId.trim()
      || typeof entry.revision !== "number"
      || !Number.isInteger(entry.revision)
      || entry.revision < 1
      || typeof entry.collected !== "boolean"
      || typeof entry.downloaded !== "boolean"
    ) {
      throw new Error("Malformed library entry");
    }
    const key = `${entry.workId}@${entry.revision}`;
    if (seen.has(key)) throw new Error("Duplicate library entry");
    seen.add(key);
    return {
      workId: entry.workId,
      revision: entry.revision,
      collected: entry.collected,
      downloaded: entry.downloaded,
      ...(typeof entry.localDigest === "string" ? { localDigest: entry.localDigest } : {}),
      ...(typeof entry.revoked === "boolean" ? { revoked: entry.revoked } : {}),
    };
  });
  return { schemaVersion: 1, accountId: expectedAccountId, entries };
}

export function createHomeRequestGuard() {
  let current: HomeRequestScope | undefined;
  let generation = 0;

  return {
    begin(accountId: string, companionId: string): HomeRequestScope {
      generation += 1;
      current = { accountId, companionId, generation };
      return current;
    },
    invalidate() {
      generation += 1;
      current = undefined;
    },
    isCurrent(token: HomeRequestScope): boolean {
      return (
        !!current
        && current.accountId === token.accountId
        && current.companionId === token.companionId
        && current.generation === token.generation
      );
    },
  };
}
