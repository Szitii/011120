export function mergeBadgeState<T>(
  previous: { key: string; data: T } | undefined,
  key: string,
  data: T,
): { key: string; data: T } {
  if (previous && previous.key === key && JSON.stringify(previous.data) === JSON.stringify(data)) {
    return previous;
  }
  return { key, data };
}

import type { Badges } from "../../../contracts/chat.ts";

export function unreadFor(rows: Badges["community"] | undefined, kind: "OWNER" | "COMPANION", id?: string) {
  if (!id || !Array.isArray(rows)) return 0;
  const count = rows.find(row => row?.actorKind === kind && row.actorId === id)?.unread;
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
}
