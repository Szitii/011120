import type { PostVisibility } from "../../../contracts/community";
import type { Mention } from "./MentionPicker";
import type { AllowedImageExt, AllowedImageMime } from "./imagePrep";

export const MAX_SAVED_DRAFTS = 20;

export class DraftCapacityError extends Error {
  constructor() {
    super("草稿箱已满，请先删除一篇旧稿再保存。");
  }
}

export type DraftPhoto = {
  localPath: string;
  contentType: AllowedImageMime;
  ext: AllowedImageExt;
  width?: number;
  height?: number;
  storagePath?: string;
  sessionUri?: string;
};

export interface SavedPostDraft {
  id: string;
  text: string;
  key: string;
  photos: DraftPhoto[];
  visibility: PostVisibility;
  mentions: Mention[];
  updatedAt: string;
  accountLabel: string;
}

export function sanitizeDraftPhotos(photos: readonly DraftPhoto[]): DraftPhoto[] {
  return photos.map(({ sessionUri: _sessionUri, ...rest }) => rest);
}

export function collectReferencedPhotoPaths(drafts: readonly Pick<SavedPostDraft, "photos">[]): Set<string> {
  const paths = new Set<string>();
  for (const draft of drafts) {
    for (const photo of draft.photos) {
      paths.add(typeof photo === "string" ? photo : photo.localPath);
    }
  }
  return paths;
}

function sortDraftsDesc(drafts: readonly SavedPostDraft[]): SavedPostDraft[] {
  return [...drafts]
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};
type Draft = Omit<SavedPostDraft, "updatedAt" | "accountLabel">;
type Decoder = {
  readPhotos(value: unknown): DraftPhoto[];
  readMentions(value: unknown): Mention[];
  allowedVisibilities: readonly PostVisibility[];
  defaultAccountLabel: string;
};

// Editors and background publications share the same queue, even across remounts.
const tails = new Map<string, Promise<unknown>>();
function enqueue<T>(owner: string, work: () => Promise<T>): Promise<T> {
  const result = (tails.get(owner) ?? Promise.resolve()).then(work, work);
  tails.set(owner, result);
  const release = () => { if (tails.get(owner) === result) tails.delete(owner); };
  void result.then(release, release);
  return result;
}

export function partitionRestorablePhotos(
  photos: readonly DraftPhoto[],
  existsByPath: ReadonlyMap<string, boolean>,
): { valid: DraftPhoto[]; missingCount: number } {
  const valid: DraftPhoto[] = [];
  let missingCount = 0;
  for (const photo of photos) {
    if (existsByPath.get(photo.localPath) === false) {
      missingCount += 1;
    } else {
      valid.push(photo);
    }
  }
  return { valid, missingCount };
}

export function mergeLegacyDraftIntoBox(
  rows: readonly SavedPostDraft[],
  legacy: Draft | undefined,
  decode: (row: Draft, id: string) => SavedPostDraft,
): { rows: SavedPostDraft[]; changed: boolean } {
  if (!legacy) return { rows: [...rows], changed: false };
  if (rows.some(row => row.key === legacy.key)) {
    return { rows: [...rows], changed: false };
  }
  const existingById = legacy.id ? rows.find(row => row.id === legacy.id) : undefined;
  const migrated = decode(legacy, existingById ? existingById.id : "legacy-" + legacy.key);
  if (!migrated.text.trim() && !migrated.photos.length && !migrated.mentions.length) {
    return { rows: [...rows], changed: false };
  }
  const next = [migrated, ...rows.filter(row => row.id !== migrated.id)];
  return { rows: next, changed: true };
}

export function draftRepository(storage: Storage, owner: string, boxKey: string, legacyKey: string) {
  const run = <T>(work: () => Promise<T>) => enqueue(owner, work);
  async function read(): Promise<SavedPostDraft[]> {
    const raw = await storage.getItem(boxKey);
    if (raw === null) return [];
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
        typeof row.key !== "string" || typeof row.text !== "string" || !Array.isArray(row.photos))) {
      throw new Error("草稿箱格式异常");
    }
    return rows;
  }
  const write = (rows: SavedPostDraft[]) => storage.setItem(boxKey, JSON.stringify(rows));
  const active = async (): Promise<Draft | undefined> => {
    const raw = await storage.getItem(legacyKey);
    if (raw === null) return;
    const entry = JSON.parse(raw);
    if (typeof entry?.text !== "string" || typeof entry.key !== "string") throw new Error("草稿格式异常");
    return entry;
  };
  function loadDraftBox(options: Decoder) {
    return run(async () => {
      let rows = await read();
      const legacy = await active();
      const decode = (row: Draft, id: string): SavedPostDraft => ({
        ...row, id, photos: sanitizeDraftPhotos(options.readPhotos(row.photos)),
        mentions: options.readMentions(row.mentions),
        visibility: options.allowedVisibilities.find(v => v === row.visibility) ?? "PUBLIC",
        accountLabel: options.defaultAccountLabel, updatedAt: new Date().toISOString(),
      });
      if (legacy) {
        const merged = mergeLegacyDraftIntoBox(rows, legacy, decode);
        rows = merged.rows;
        if (merged.changed) {
          await write(rows);
        }
        if (merged.changed || rows.some(row => row.key === legacy.key)) {
          await storage.removeItem(legacyKey);
        } else {
          return sortDraftsDesc(rows);
        }
      }
      return sortDraftsDesc(rows.map(row => ({
        ...decode(row, row.id), updatedAt: row.updatedAt, accountLabel: row.accountLabel || options.defaultAccountLabel,
      })));
    });
  }
  const persist = (draft?: Draft) => run(() => draft
    ? storage.setItem(legacyKey, JSON.stringify({ ...draft, photos: sanitizeDraftPhotos(draft.photos) }))
    : storage.removeItem(legacyKey));

  function saveDraftToBox(entry: SavedPostDraft, releaseActive = false) {
    return run(async () => {
      const rows = await read();
      const next = [{ ...entry, photos: sanitizeDraftPhotos(entry.photos), updatedAt: new Date().toISOString() },
        ...rows.filter(row => row.id !== entry.id)];
      if (next.length > MAX_SAVED_DRAFTS && next.length > rows.length) throw new DraftCapacityError();
      await write(next);
      // Never clear an editor revision created while another upload was outstanding.
      if (releaseActive && (await active())?.key === entry.key) await storage.removeItem(legacyKey);
      return next;
    });
  }

  async function clean(rows: SavedPostDraft[], photos: readonly DraftPhoto[], remove: (path: string) => Promise<void>) {
    const live = await active();
    const refs = collectReferencedPhotoPaths(rows);
    for (const photo of live?.photos ?? []) refs.add(typeof photo === "string" ? photo : photo.localPath);
    for (const photo of photos) {
      if (photo.localPath && !refs.has(photo.localPath)) await remove(photo.localPath).catch(() => undefined);
    }
  }
  const cleanup = (photos: DraftPhoto[], remove: (path: string) => Promise<void>) =>
    run(async () => clean(await read(), photos, remove));

  function deleteDraftFromBox(target: Pick<SavedPostDraft, "id" | "key">, extra: DraftPhoto[], remove: (path: string) => Promise<void>) {
    return run(async () => {
      const rows = await read();
      const match = rows.find(row => row.id === target.id && row.key === target.key);
      if (!match) return { rows, deleted: false };
      const next = rows.filter(row => row !== match);
      await write(next);
      await clean(next, match.photos.filter(p => !extra.some(e => e.localPath === p.localPath)), remove).catch(() => undefined);
      return { rows: next, deleted: true };
    });
  }

  // Only this exact revision may be checkpointed or removed by a late upload.
  function checkpoint(entry: Draft, complete = false, remove?: (path: string) => Promise<void>) {
    return run(async () => {
      const rows = await read();
      const match = rows.find(row => row.id === entry.id && row.key === entry.key);
      if (!match) return false;
      if (complete) {
        const next = rows.filter(row => row !== match);
        await write(next);
        if (remove) await clean(next, entry.photos, remove);
      } else {
        match.photos = sanitizeDraftPhotos(entry.photos);
        await write(rows);
      }
      return true;
    });
  }
  const hasRevision = (draft: Draft) => run(async () =>
    (await read()).some(row => row.id === draft.id && row.key === draft.key));
  return { hasRevision, loadDraftBox, saveDraftToBox, deleteDraftFromBox, persist, cleanup, checkpoint };
}
