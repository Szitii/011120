interface Notice {
  id: string;
  readAt?: string | null;
}

export async function readLoadedNotices<T extends Notice>(
  items: readonly T[],
  acknowledge: (item: T) => Promise<T>,
  isCurrent: () => boolean,
  onAcknowledged: (item: T) => void,
): Promise<{ succeeded: number; failed: number }> {
  const unread = items.filter(item => !item.readAt);
  let succeeded = 0;
  let failed = 0;
  for (const item of unread) {
    if (!isCurrent()) break;
    let next: T;
    try {
      next = await acknowledge(item);
    } catch {
      failed++;
      continue;
    }
    succeeded++;
    if (!isCurrent()) break;
    onAcknowledged(next);
  }
  return { succeeded, failed };
}

export { communityNoticeLabel, communityNoticeTarget } from "./community-notice.ts";

export type NoticeReadSource = "community" | "ownerInbox";
export type BeginNoticeRead = (source: NoticeReadSource) => (success: boolean) => void;
