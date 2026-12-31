import type { BeginNoticeRead, NoticeReadSource } from "../messages/notice-read.ts";

export type NoticeCounts = Readonly<Record<NoticeReadSource, number>>;

/**
 * The notices being marked as read right now, under one identity. `change` hears how many there are, to be taken off
 * the numbers at once; `read`, that one of them is read for good; `settled`, that all are answered. Until then new
 * numbers would still count them, so nothing is to be read while `busy`.
 */
export function createNoticeReads(on: {
  begin: () => void;
  change: (counts: NoticeCounts) => void;
  read: (source: NoticeReadSource) => void;
  settled: () => void;
}) {
  const counts = { community: 0, ownerInbox: 0 };
  const busy = () => counts.community + counts.ownerInbox > 0;
  let open = false;
  const refresh = () => { if (open) on.settled(); };
  const begin: BeginNoticeRead = source => {
    if (!open) return () => {};
    on.begin();
    counts[source]++;
    on.change({ ...counts });
    return success => {
      if (!open) return;
      counts[source]--;
      if (success) on.read(source);
      on.change({ ...counts });
      if (!busy()) refresh();
    };
  };
  return { begin, refresh, busy, open() { open = true; }, close() { open = false; } };
}
