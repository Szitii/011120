import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { CommunityPage, CommunityProfile } from "../../../contracts/community.ts";
import { ApiProblemError, safeClientMessage } from "../api/errors.ts";
import { useWhenShown } from "../state/useWhenShown";
import { clearPostMedia } from "./PostImage.tsx";
import { mergeRows, readPages } from "./read-pages";
import { CommunityRequestScope } from "./request-scope.ts";
import type { CommunityPageState } from "./useCommunityPage";

type WithRows = { rows: CommunityPage<{ id: string }> };

/** One reading of a page. */
export interface Reading<D extends WithRows> {
  /** Only the rows from here on. Left out: everything, from the start. */
  cursor?: string;
  /** The page still waits for this answer. */
  current: () => boolean;
  /** When it was asked for: what the store heard since then is newer. */
  started: number;
  /** The viewer's own profile, read along with the first page. */
  own?: Promise<CommunityProfile>;
  /** Reads the rows as far as they had been read; a page further down adds to them. */
  list: <T extends { id: string }>(read: (cursor?: string) => Promise<CommunityPage<T>>) => Promise<CommunityPage<T>>;
  /** Part of the answer is there and need not wait for the rest. */
  show: Dispatch<SetStateAction<D | undefined>>;
}

/** Where a page gets what it shows. Made anew when it is to be read from its start again. */
export interface PageSource<D extends WithRows> {
  /** Left out: there is nothing to read yet. */
  read?: (reading: Reading<D>) => Promise<D | undefined>;
  /** What is shown until the first answer: nothing, if left out. */
  before?: () => SetStateAction<D | undefined>;
  /** The answer counts. What the store knows better is put in, and what others need to know is told. */
  settle?: (next: D, started: number) => D;
  /** 401, 403, 404: what is forgotten, and what may still be shown. Left out: everything goes. */
  refused?: (status: number) => SetStateAction<D | undefined>;
  /** The page does not need the viewer's own profile. */
  withoutOwn?: boolean;
}

/**
 * What a page of the community shows: read when it is first in front, again when posts changed, and row after row further down.
 * `followed`: only somebody was followed, so the page is not read again for it.
 */
export function usePageRead<D extends WithRows>(page: CommunityPageState, source: PageSource<D> | undefined, { first, followed }: {
  first?: () => D | undefined;
  followed?: (setData: Dispatch<SetStateAction<D | undefined>>) => void;
} = {}) {
  const { client, viewer, store, visible, social, tookOwn, active, busyRef, setError, setFailedRead } = page;
  // Kept behind another page, this one asks for nothing.
  const revision = useWhenShown(page.revision, visible);
  const follows = useWhenShown(page.followRevision, visible);
  const [opened, open] = useState(visible);
  if (visible && !opened) open(true);
  const [data, setData] = useState<D | undefined>(first);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshes, countRefresh] = useState(0);
  const scope = useMemo(() => new CommunityRequestScope(), []);
  const pagesRead = useRef(0);

  useEffect(() => () => scope.invalidate(), [scope, viewer.kind, viewer.id]);

  const load = useCallback(async (cursor?: string, retainDepth = false) => {
    const current = scope.begin();
    setFailedRead(undefined);
    setError("");
    setLoading(source?.read !== undefined);
    if (!source?.read) return;
    const own = cursor || source.withoutOwn ? undefined : client?.profile(viewer);
    void own?.then(
      profile => { if (current()) tookOwn(profile); },
      () => { if (current()) tookOwn(); },
    );
    const depth = retainDepth && !cursor ? pagesRead.current : 1;
    const reading: Reading<D> = {
      cursor, current, started: store.version(), own, show: setData,
      list: async read => {
        const { pages, ...rows } = await readPages(read, { cursor, depth, current });
        if (current()) pagesRead.current = cursor ? pagesRead.current + 1 : pages;
        return rows;
      },
    };
    try {
      const answer = await source.read(reading);
      if (!answer || !current() || !store.validRead(reading.started)) return;
      const next = source.settle?.(answer, reading.started) ?? answer;
      setData(previous => cursor && previous
        ? { ...next, rows: { ...next.rows, items: mergeRows(previous.rows.items, next.rows.items) } } : next);
    } catch (e) {
      if (!current() || !store.validRead(reading.started)) return;
      if (e instanceof ApiProblemError && (e.status === 401 || e.status === 403 || e.status === 404)) {
        if (!source.refused) {
          store.reset();
          clearPostMedia();
        }
        setData(source.refused?.(e.status));
      }
      setFailedRead({ cursor });
      setError(safeClientMessage(e).title);
    } finally {
      if (current()) setLoading(false);
    }
  }, [scope, source, store, client, viewer.kind, viewer.id]);

  const seen = useRef({ revision, follows });
  useEffect(() => {
    if (!opened) return;
    seen.current = { revision, follows };
    pagesRead.current = 0;
    setData(source?.before?.());
    void load();
    return () => scope.invalidate();
  }, [load, opened]);

  useEffect(() => {
    const postsChanged = seen.current.revision !== revision;
    if (!postsChanged && seen.current.follows === follows) return;
    seen.current = { revision, follows };
    if (postsChanged) void load(undefined, true);
    else followed?.(setData);
  }, [load, follows, revision]);

  async function refresh() {
    if (busyRef.current || loading || refreshing) return;
    setRefreshing(true);
    countRefresh(value => value + 1);
    social.forget();
    try {
      await load();
    } finally {
      if (active.current) setRefreshing(false);
    }
  }

  return { data, setData, loading, load, refreshing, refreshes, refresh, revision, follows };
}

export type PageRead = Omit<ReturnType<typeof usePageRead<WithRows>>, "setData">;
