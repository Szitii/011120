export { communityNoticeLabel, communityNoticeTarget } from "./community-notice.ts";

export type NoticeReadSource = "community" | "ownerInbox";
export type BeginNoticeRead = (source: NoticeReadSource) => (success: boolean) => void;

/**
 * Everything up to the newest notice on the page is read, with one request for each source: what arrived since
 * stays unread, and so does a source that did not answer. `read` holds how far each of them got.
 */
export async function readAllNotices(items: readonly { source: NoticeReadSource; createdAt: string }[],
  requests: Partial<Record<NoticeReadSource, (before: string) => Promise<unknown>>>) {
  const newest = new Map<NoticeReadSource, string>();
  for (const { source, createdAt } of items) {
    const known = newest.get(source);
    if (requests[source] && (!known || Date.parse(createdAt) > Date.parse(known))) newest.set(source, createdAt);
  }
  const sources = [...newest];
  const results = await Promise.allSettled(sources.map(([source, before]) => requests[source]!(before)));
  return { read: new Map(sources.filter((_, index) => results[index].status === "fulfilled")),
    failed: results.some(result => result.status === "rejected") };
}
