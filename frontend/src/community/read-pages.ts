import type { CommunityPage } from "../../../contracts/community.ts";

export function mergeRows<T extends { id: string }>(previous: readonly T[], incoming: readonly T[]): T[] {
  return [...new Map([...previous, ...incoming].map(item => [item.id, item])).values()];
}

/**
 * Reads a list from `cursor` on, or from its start as far as it had been read before (`depth` pages): reading
 * it again must not throw somebody at its third page back to the first. `arrange` orders every page by itself,
 * so the rows stand where reading page by page had put them.
 */
export async function readPages<T extends { id: string }>(read: (cursor?: string) => Promise<CommunityPage<T>>, { cursor, depth = 1, current = () => true, arrange = items => items }: {
  cursor?: string;
  depth?: number;
  current?: () => boolean;
  arrange?: (items: T[]) => T[];
} = {}): Promise<CommunityPage<T> & { pages: number }> {
  const seen = new Set(cursor ? [cursor] : []);
  let items: T[] = [];
  let next = cursor;
  let pages = 0;
  do {
    const page = await read(next);
    items = mergeRows(items, arrange(page.items));
    next = page.nextCursor && !seen.has(page.nextCursor) ? page.nextCursor : undefined;
    if (next) seen.add(next);
    pages++;
  } while (next && pages < depth && current());
  return { items, nextCursor: next ?? null, pages };
}
