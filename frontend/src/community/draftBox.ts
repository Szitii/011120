import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PostVisibility } from "../../../contracts/community";
import type { Mention } from "./MentionPicker";
import type { AllowedImageExt, AllowedImageMime } from "./imagePrep";

export const MAX_SAVED_DRAFTS = 20;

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
      paths.add(photo.localPath);
    }
  }
  return paths;
}

function sortDraftsDesc(drafts: readonly SavedPostDraft[]): SavedPostDraft[] {
  return [...drafts]
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
    .slice(0, MAX_SAVED_DRAFTS);
}

function parseSavedDraftList(
  raw: string | null,
  readPhotos: (val: unknown) => DraftPhoto[],
  readMentionsFn: (val: unknown) => Mention[],
  allowedVisibilities: readonly PostVisibility[],
  defaultAccountLabel: string,
): SavedPostDraft[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: SavedPostDraft[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.id !== "string" || typeof rec.text !== "string" || typeof rec.key !== "string") continue;
      if (seen.has(rec.id)) continue;
      seen.add(rec.id);
      const visibility = allowedVisibilities.find(v => v === rec.visibility) ?? "PUBLIC";
      out.push({
        id: rec.id,
        text: rec.text,
        key: rec.key,
        photos: sanitizeDraftPhotos(readPhotos(rec.photos)),
        visibility,
        mentions: readMentionsFn(rec.mentions),
        updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
        accountLabel: typeof rec.accountLabel === "string" && rec.accountLabel ? rec.accountLabel : defaultAccountLabel,
      });
    }
    return sortDraftsDesc(out);
  } catch {
    return [];
  }
}

export async function loadDraftBox(options: {
  boxKey: string;
  legacyKey: string;
  readPhotos: (val: unknown) => DraftPhoto[];
  readMentions: (val: unknown) => Mention[];
  allowedVisibilities: readonly PostVisibility[];
  defaultAccountLabel: string;
}): Promise<SavedPostDraft[]> {
  try {
    const [boxRaw, legacyRaw] = await Promise.all([
      AsyncStorage.getItem(options.boxKey).catch(() => null),
      AsyncStorage.getItem(options.legacyKey).catch(() => null),
    ]);
    let list = parseSavedDraftList(
      boxRaw,
      options.readPhotos,
      options.readMentions,
      options.allowedVisibilities,
      options.defaultAccountLabel,
    );
    if (legacyRaw) {
      try {
        const legacy: unknown = JSON.parse(legacyRaw);
        if (legacy && typeof legacy === "object") {
          const rec = legacy as Record<string, unknown>;
          if (typeof rec.text === "string" && typeof rec.key === "string") {
            const photos = sanitizeDraftPhotos(options.readPhotos(rec.photos));
            const mentions = options.readMentions(rec.mentions);
            if (rec.text.trim() || photos.length > 0 || mentions.length > 0) {
              const migratedId = `legacy-${rec.key}`;
              if (!list.some(d => d.id === migratedId || d.key === rec.key)) {
                const visibility = options.allowedVisibilities.find(v => v === rec.visibility) ?? "PUBLIC";
                list = sortDraftsDesc([
                  {
                    id: migratedId,
                    text: rec.text,
                    key: rec.key,
                    photos,
                    visibility,
                    mentions,
                    updatedAt: new Date().toISOString(),
                    accountLabel: options.defaultAccountLabel,
                  },
                  ...list,
                ]);
                await AsyncStorage.setItem(options.boxKey, JSON.stringify(list)).catch(() => undefined);
              }
            }
          }
        }
        await AsyncStorage.removeItem(options.legacyKey).catch(() => undefined);
      } catch {
        // Ignore malformed legacy draft without throwing.
      }
    }
    return list;
  } catch {
    return [];
  }
}

export async function saveDraftToBox(boxKey: string, entry: SavedPostDraft): Promise<SavedPostDraft[]> {
  let existing: SavedPostDraft[] = [];
  try {
    const raw = await AsyncStorage.getItem(boxKey);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed as SavedPostDraft[];
    }
  } catch {
    existing = [];
  }
  const cleanEntry: SavedPostDraft = {
    ...entry,
    photos: sanitizeDraftPhotos(entry.photos),
    updatedAt: new Date().toISOString(),
  };
  const next = sortDraftsDesc([cleanEntry, ...existing.filter(item => item.id !== entry.id)]);
  await AsyncStorage.setItem(boxKey, JSON.stringify(next));
  return next;
}

export async function deleteDraftFromBox(
  boxKey: string,
  draftId: string,
  currentExtraPhotos: readonly DraftPhoto[] = [],
): Promise<{ next: SavedPostDraft[]; unreferencedPaths: string[] }> {
  let existing: SavedPostDraft[] = [];
  try {
    const raw = await AsyncStorage.getItem(boxKey);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed as SavedPostDraft[];
    }
  } catch {
    existing = [];
  }
  const removed = existing.find(item => item.id === draftId);
  const next = existing.filter(item => item.id !== draftId);
  await AsyncStorage.setItem(boxKey, JSON.stringify(next));
  const stillReferenced = collectReferencedPhotoPaths([
    ...next,
    { photos: [...currentExtraPhotos] },
  ]);
  const unreferencedPaths = removed
    ? removed.photos.map(p => p.localPath).filter(p => !stillReferenced.has(p))
    : [];
  return { next, unreferencedPaths };
}
