import { useCallback, useEffect, useRef, useState } from "react";
import type { DiaryEntry, DiaryWriteResult } from "../../../contracts/chat.ts";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { advanceCursor } from "../state/page-cursor";
import { poll } from "../state/polling";
import { useAppIsActive } from "../state/useAppIsActive";
import { mergeDiaryEntries, type DiaryClient } from "./client";
import { shelfMetaOf, writeNotice, type ShelfMeta } from "./diary-status";

/** Pages of older entries read to find the one that was asked for. */
const LOOKUPS = 10;

/**
 * The entries of one Companion's diary while its book is open, and the lines on the covers while it is not:
 * reading page by page, waiting for one that is being written, deleting. `closeMenu` must stay the same function.
 */
export function useDiary({ client, companionId, bookOpen, closeMenu }: {
  client: DiaryClient;
  companionId: string;
  bookOpen: boolean;
  closeMenu: () => void;
}) {
  const lookupCursors = useRef(new Set<string>());
  const writeVersion = useRef(0);

  const [items, setItems] = useState<DiaryEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [generating, setGenerating] = useState(true);
  const announceWrite = useRef(false);
  const [writingElsewhere, setWritingElsewhere] = useState(false);
  const [readError, setReadError] = useState<{ title: string; cursor?: string }>();
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [shelfRetry, setShelfRetry] = useState(0);
  const [shelfMetaMap, setShelfMetaMap] = useState<Record<string, ShelfMeta>>({});
  const session = useRef(0);
  const write = useRef<Promise<DiaryWriteResult> | undefined>(undefined);
  const removed = useRef(new Set<string>());
  const reading = useRef(false);
  const polling = useRef(false);
  const foregroundRead = useRef(0);
  const removing = useRef(false);
  const appActive = useAppIsActive();

  const dropDeniedDiary = useCallback((error: unknown) => {
    if (!(error instanceof ApiProblemError) || ![401, 403, 404].includes(error.status)) return false;
    write.current = undefined;
    announceWrite.current = false;
    setGenerating(false);
    setWritingElsewhere(false);
    setItems([]);
    setCursor(null);
    setShelfMetaMap({});
    closeMenu();
    setNotice("");
    return true;
  }, [closeMenu]);

  const merge = useCallback((incoming: DiaryEntry[], complete = false) => {
    setItems(previous => mergeDiaryEntries(companionId, complete ? [] : previous, incoming, removed.current));
  }, [companionId]);

  const read = useCallback(async (older?: string, mode: "load" | "background" | "refresh" = "load") => {
    const background = mode === "background";
    const pending = background ? polling : reading;
    if (pending.current || (background && reading.current)) return;
    const scope = session.current;
    const observedWrite = writeVersion.current;
    const readRevision = background ? foregroundRead.current : ++foregroundRead.current;
    pending.current = true;
    if (!background) {
      setReadError(undefined);
      if (older) setLoadingOlder(true);
      else if (mode === "refresh") setRefreshing(true);
      else setLoading(true);
    }
    try {
      const page = await client.list(companionId, older);
      if (scope !== session.current || readRevision !== foregroundRead.current) return;
      merge(page.items, !older && !page.nextCursor && observedWrite === writeVersion.current);
      if (!background || (!older && !page.nextCursor)) setCursor(advanceCursor(lookupCursors.current, older, page.nextCursor));
      if (!older && observedWrite === writeVersion.current) setWritingElsewhere(page.writing);
    } catch (error) {
      if (scope !== session.current || readRevision !== foregroundRead.current) return;
      const denied = dropDeniedDiary(error);
      if (denied || !background) setReadError({ title: safeClientMessage(error).title, cursor: denied ? undefined : older });
    } finally {
      if (scope === session.current) {
        pending.current = false;
        if (!background) {
          setLoading(false);
          setLoadingOlder(false);
          setRefreshing(false);
        }
      }
    }
  }, [client, companionId, merge, dropDeniedDiary]);

  // Read-only shelf metadata with per-companion cache so swiping between diaries never flashes loading text.
  useEffect(() => {
    if (bookOpen) return;
    let active = true;
    setShelfMetaMap(prev => (
      prev[companionId]
        ? prev
        : { ...prev, [companionId]: { count: 0, hasMore: false, loading: true } }
    ));
    void client.list(companionId).then(page => {
      if (!active) return;
      const nextMeta = shelfMetaOf(page, companionId, removed.current);
      setShelfMetaMap(prev => ({ ...prev, [companionId]: nextMeta }));
    }).catch(error => {
      if (!active) return;
      dropDeniedDiary(error);
      setShelfMetaMap(prev => ({
        ...prev,
        [companionId]: { ...(prev[companionId] ?? { count: 0, hasMore: false }), loading: false, failed: true },
      }));
    });
    return () => { active = false; };
  }, [bookOpen, client, companionId, shelfRetry, dropDeniedDiary]);

  useEffect(() => {
    if (!bookOpen) {
      setDeleting(false);
      return;
    }
    session.current++;
    setLoadingOlder(false);
    setRefreshing(false);
    void read();
    return () => {
      session.current++;
      reading.current = false;
      polling.current = false;
    };
  }, [bookOpen, read]);

  // A generation check must not restart a page read or reset the reader's position.
  useEffect(() => {
    if (!bookOpen || !generating) return;
    let current = true;
    const userRequested = announceWrite.current;
    const request = write.current ?? client.writeIfDue(companionId);
    write.current = request;
    void request.then(result => {
      if (!current || write.current !== request) return;
      writeVersion.current++;
      setWritingElsewhere(result.status === "WRITING");
      if (result.status === "WRITTEN" && result.entry) merge([result.entry]);
      const said = writeNotice(result, userRequested);
      if (said) setNotice(said);
    }).catch(() => {
      if (current && write.current === request) setNotice("暂时无法确认日记是否写好，已有日记仍可阅读。");
    }).finally(() => {
      if (current && write.current === request) {
        write.current = undefined;
        announceWrite.current = false;
        setGenerating(false);
      }
    });
    return () => { current = false; };
  }, [bookOpen, client, companionId, merge, generating]);

  useEffect(() => {
    if (!bookOpen || !appActive || generating || !writingElsewhere) return;
    let active = true;
    let remaining = 60;
    const stop = poll(async () => {
      await read(undefined, "background");
      if (active && --remaining === 0) {
        stop();
        setWritingElsewhere(false);
        setNotice("日记暂时还未写完，稍后再打开看看。");
      }
    }, 3000, false);
    return () => { active = false; stop(); };
  }, [bookOpen, appActive, generating, read, writingElsewhere]);

  async function remove(id: string) {
    if (removing.current) return;
    const scope = session.current;
    removing.current = true;
    setDeleting(true);
    setNotice("");
    try {
      await client.remove(companionId, id);
      removed.current.add(id);
      setItems(previous => previous.filter(entry => entry.id !== id));
      if (scope !== session.current) return;
      closeMenu();
    } catch (error) {
      if (scope === session.current) setNotice(safeClientMessage(error).title);
    } finally {
      removing.current = false;
      if (scope === session.current) setDeleting(false);
    }
  }

  const writing = generating || writingElsewhere;

  /** The user asked for a new entry, so the answer is told whatever it is. False: one is being written already. */
  function askToWrite() {
    if (writing || announceWrite.current) return false;
    announceWrite.current = true;
    setGenerating(true);
    setNotice("");
    return true;
  }

  function retryShelf() {
    setShelfMetaMap(prev => ({ ...prev, [companionId]: { ...prev[companionId], loading: true, failed: false } }));
    setShelfRetry(attempt => attempt + 1);
  }

  /** Whether an older page is left in which the entry that was asked for may be. */
  const canLookFurther = useCallback(() => Boolean(cursor && !lookupCursors.current.has(cursor)
    && lookupCursors.current.size < LOOKUPS), [cursor]);

  const cachedMeta = shelfMetaMap[companionId];
  const shelfMeta = cachedMeta && (!cachedMeta.loading || items.length === 0)
    ? cachedMeta
    : items.length > 0
      ? { count: items.length, hasMore: Boolean(cursor), latestAt: items[0]?.writtenAt, loading: false }
      : undefined;

  return {
    items, cursor, loading, loadingOlder, refreshing, readError, read, canLookFurther,
    writing, notice, askToWrite,
    deleting, remove,
    /** Goes up when the book is opened or closed: an answer from before says nothing any more. */
    session,
    shelf: { meta: shelfMeta, byId: shelfMetaMap, failed: cachedMeta?.failed === true, retry: retryShelf },
  };
}

export type Diary = ReturnType<typeof useDiary>;
