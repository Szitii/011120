import { inboxAccessDenied } from "../chat/offline";
import { useLayoutEffect, useRef, useState } from "react";
import type { DmList } from "../../../contracts/dms";
import type { DmClient } from "../dms/client";
import { mergeDmPages } from "./mixed-inbox";
import { poll } from "../state/polling";

type Snapshot = DmList & {
  client?: DmClient;
  owner?: string;
  box?: "inbox" | "requests";
  boundary?: DmList["next"];
  failed?: boolean;
  busy?: boolean;
};
const empty: Snapshot = { items: [], next: null };

export function useDmPages(client: DmClient | undefined, owner: string | undefined, active: boolean, box: "inbox" | "requests") {
  function initialPage(): Snapshot {
    const seed = client?.cachedList?.(box);
    return seed ? { ...mergeDmPages(empty, seed, false), client, owner, box } : empty;
  }
  const [page, setPage] = useState(initialPage);
  const load = useRef<(more: boolean) => Promise<boolean | void>>(undefined);
  const cache = useRef(page);

  useLayoutEffect(() => {
    if (!client || cache.current.client !== client || cache.current.owner !== owner || cache.current.box !== box) {
      cache.current = initialPage();
      setPage(cache.current);
    }
    if (!active || !client) { setPage(cache.current); return; }
    let live = true;
    let pending = false;
    let readRefreshPending = false;
    async function read(more: boolean) {
      if (!live || pending || !client) return;
      const before = cache.current;
      if (more && !before.next) return;
      pending = true;
      if (more) setPage({ ...before, busy: true });
      try {
        const result = await client.list(box, more ? before.next ?? undefined : undefined);
        if (!live) return;
        cache.current = { ...mergeDmPages(before, result, more), client, owner, box };
      } catch (error) {
        if (!live) return;
        cache.current = { ...(inboxAccessDenied(error) ? empty : before), client, owner, box, failed: true };
        return false;
      } finally {
        pending = false;
        if (live) {
          setPage(cache.current);
          if (readRefreshPending) {
            readRefreshPending = false;
            void read(false);
          }
        }
      }
    }
    const unsubscribe = client.subscribeRead?.(() => {
      if (!live) return;
      if (pending) readRefreshPending = true;
      else void read(false);
    });
    load.current = read;
    void read(false);
    const stop = poll(() => read(false), 10000, false);
    return () => {
      live = false;
      load.current = undefined;
      stop();
      unsubscribe?.();
    };
  }, [active, client, owner, box]);

  const visible = client && page.client === client && page.owner === owner && page.box === box ? page : empty;
  return {
    ...visible,
    initializing: Boolean(client && active && visible === empty),
    refresh: () => load.current?.(false),
    more: () => load.current?.(true),
  };
}
