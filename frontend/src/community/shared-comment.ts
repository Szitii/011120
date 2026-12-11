import type { CommunityComment, CommunityPage } from "../../../contracts/community.ts";

const REPLY_LOOKUP_CONCURRENCY = 4;
const MAX_PAGES_PER_THREAD = 10;

type ReadReplies = (rootId: string, cursor?: string) => Promise<CommunityPage<CommunityComment>>;

// ChatShare supplies the comment ID without a parent ID. Search visible reply pages
// in rounds so one deep thread does not hold up every other candidate root.
export async function findSharedCommentRoot(
  roots: readonly CommunityComment[], commentId: string, read: ReadReplies, current: () => boolean,
): Promise<string | undefined> {
  const found = roots.find(root => root.id === commentId);
  if (found) return found.id;
  let threads = roots.filter(root => root.replyCount > 0).map(root => ({
    id: root.id, cursor: undefined as string | undefined, seen: new Set<string>(),
  }));
  while (current() && threads.length) {
    const remaining: typeof threads = [];
    for (let index = 0; index < threads.length && current(); index += REPLY_LOOKUP_CONCURRENCY) {
      const results = await Promise.all(threads.slice(index, index + REPLY_LOOKUP_CONCURRENCY).map(async thread => ({
        thread, page: await read(thread.id, thread.cursor).catch(() => undefined),
      })));
      if (!current()) return;
      for (const { thread, page } of results) {
        if (page?.items.some(item => item.id === commentId)) return thread.id;
        if (page?.nextCursor && !thread.seen.has(page.nextCursor) && thread.seen.size < MAX_PAGES_PER_THREAD - 1) {
          thread.seen.add(page.nextCursor);
          remaining.push({ ...thread, cursor: page.nextCursor });
        }
      }
    }
    threads = remaining;
  }
}
