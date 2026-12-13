import type { CommunityFollow, CommunityPage } from "../../../contracts/community.ts";

export type Friends = { rows: CommunityFollow[]; seen: Set<string>; cursor?: string };

export function mergeFriends(previous: Friends, page: CommunityPage<CommunityFollow>): Friends {
  const cursor = page.nextCursor ?? undefined;
  if (cursor && previous.seen.has(cursor)) throw new Error("Repeated followers cursor");
  const seen = new Set(previous.seen);
  if (cursor) seen.add(cursor);
  const rows = new Map(previous.rows.map(row => [row.actor.id, row]));
  for (const row of page.items) {
    if (row.following) rows.set(row.actor.id, row);
    else rows.delete(row.actor.id);
  }
  return { rows: [...rows.values()], seen, cursor };
}
