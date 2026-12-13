import type { AlbumAttribution, AlbumEntry } from "./store.ts";

export type AlbumPhotoEntry = Extract<AlbumEntry, { kind: "room_snapshot" | "local_photo" }>;
export type AlbumQuoteEntry = Extract<AlbumEntry, { kind: "chat_quote" }>;

export interface AlbumMonthGroup {
  monthKey: string;
  count: number;
  rows: AlbumPhotoEntry[][];
}

export function resolveAlbumAttribution(entry: { createdBy?: AlbumAttribution }): AlbumAttribution {
  if (entry.createdBy?.kind === "COMPANION") {
    return {
      kind: "COMPANION",
      id: entry.createdBy.id,
      name: entry.createdBy.name || "家机",
      avatar: entry.createdBy.avatar ?? null,
    };
  }
  return { kind: "OWNER", name: "你" };
}

export function formatAlbumMonthKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "未知时间";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}.${m}`;
}

export function formatAlbumDotDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10).replace(/-/g, ".");
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}.${m}.${d}`;
}

export function formatAlbumDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || !iso.includes("T")) return formatAlbumDotDate(iso);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${formatAlbumDotDate(iso)} ${hh}:${mm}`;
}

export function shouldListenForScreenshots(routeType: string | undefined, signedIn: boolean): boolean {
  if (!signedIn || !routeType) return false;
  return routeType !== "album";
}

export function groupPhotosByMonth(entries: readonly AlbumEntry[], columns = 3): AlbumMonthGroup[] {
  const photos = entries.filter((item): item is AlbumPhotoEntry => item.kind !== "chat_quote");
  const map = new Map<string, AlbumPhotoEntry[]>();
  for (const photo of photos) {
    const key = formatAlbumMonthKey(photo.createdAt);
    const list = map.get(key) ?? [];
    list.push(photo);
    map.set(key, list);
  }
  const groups: AlbumMonthGroup[] = [];
  for (const [monthKey, list] of map.entries()) {
    const rows: AlbumPhotoEntry[][] = [];
    for (let i = 0; i < list.length; i += columns) {
      rows.push(list.slice(i, i + columns));
    }
    groups.push({ monthKey, count: list.length, rows });
  }
  return groups;
}

export function albumRows(entries: readonly AlbumEntry[], width: number, fontScale: number) {
  const columns = width / Math.max(1, fontScale) < 345 ? 2 : 3;
  return groupPhotosByMonth(entries, columns).flatMap(group => {
    const tracks = Math.min(group.count, columns);
    return group.rows.map((photos, index) => ({
      key: group.monthKey + ":" + photos[0]!.id,
      month: index === 0 ? group.monthKey.replace(/^(\d+)\.(\d+)$/, (_, year, month) => year + "年" + Number(month) + "月") : undefined,
      count: group.count,
      tracks,
      photos,
    }));
  });
}
