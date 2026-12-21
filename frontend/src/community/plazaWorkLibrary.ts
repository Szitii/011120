const WORK_ID = /^[a-z0-9-]{1,80}$/;

export const plazaWorkLibraryKey = (ownerId: string) => `cw:v1:owner:${encodeURIComponent(ownerId)}:plaza:works`;

export function readPlazaWorkLibrary(raw: string | null): ReadonlySet<string> {
  const list: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(list) || !list.every(id => typeof id === "string" && WORK_ID.test(id))) {
    throw new Error("Invalid work library");
  }
  return new Set(list);
}

export function togglePlazaWork(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!WORK_ID.test(id)) throw new Error("Invalid work ID");
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
