import { useEffect, useRef, useState } from "react";
import type { DmList } from "../../../contracts/dms";
import type { DmClient } from "../dms/client";
import { poll } from "../state/polling";

type Snapshot = DmList & {
  client?: DmClient;
  owner?: string;
  boundary?: DmList["next"];
  failed?: boolean;
  busy?: boolean;
};
const empty: Snapshot = { items: [], next: null };

export function useDmPages(client: DmClient | undefined, owner: string | undefined, active: boolean, box: "inbox" | "requests") {
  const [page, setPage] = useState(empty);
  const load = useRef<(more: boolean) => Promise<void>>(undefined);
  const cache = useRef(empty);

  useEffect(() => {
    if (!client || cache.current.client !== client || cache.current.owner !== owner) {
      cache.current = empty;
      setPage(empty);
    }
    if (!active || !client) return;
    let live = true;
    let pending = false;
    async function read(more: boolean) {
      if (!live || pending || !client) return;
      const before = cache.current;
      if (more && !before.next) return;
      pending = true;
      if (more) setPage({ ...before, busy: true });
      try {
        const result = await client.list(box, more ? before.next ?? undefined : undefined);
        if (!live) return;
        // Keep later pages only while the first page still ends at the same cursor.
        const stable = !more && result.next && result.next.id === before.boundary?.id
          && result.next.at === before.boundary.at;
        const rows = more ? [...before.items, ...result.items]
          : stable ? [...result.items, ...before.items.slice(result.items.length)] : result.items;
        const items = Array.from(new Map(rows.map(item => [item.id, item])).values());
        cache.current = {
          client, owner, items,
          next: stable ? before.next : result.next,
          boundary: more ? before.boundary : result.next,
        };
      } catch (error) {
        if (!live) return;
        const status = (error as { status?: number } | null)?.status;
        cache.current = { ...(status === 401 || status === 403 ? empty : before), client, owner, failed: true };
      } finally {
        pending = false;
        if (live) setPage(cache.current);
      }
    }
    load.current = read;
    const stop = poll(() => read(false), 10000);
    return () => {
      live = false;
      load.current = undefined;
      stop();
    };
  }, [active, client, owner, box]);

  return {
    ...(client && page.client === client && page.owner === owner ? page : empty),
    refresh: () => load.current?.(false),
    more: () => load.current?.(true),
  };
}
