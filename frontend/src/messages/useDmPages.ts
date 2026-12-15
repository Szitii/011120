import { useEffect, useRef, useState } from "react";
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
  const [page, setPage] = useState(empty);
  const load = useRef<(more: boolean) => Promise<void>>(undefined);
  const cache = useRef(empty);

  useEffect(() => {
    if (!client || cache.current.client !== client || cache.current.owner !== owner || cache.current.box !== box) {
      cache.current = empty;
      setPage(empty);
    }
    if (!active || !client) { setPage(cache.current); return; }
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
        cache.current = { ...mergeDmPages(before, result, more), client, owner, box };
      } catch (error) {
        if (!live) return;
        const status = (error as { status?: number } | null)?.status;
        cache.current = { ...(status === 401 || status === 403 ? empty : before), client, owner, box, failed: true };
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
    ...(client && page.client === client && page.owner === owner && page.box === box ? page : empty),
    refresh: () => load.current?.(false),
    more: () => load.current?.(true),
  };
}
