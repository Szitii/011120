import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { Badges } from "../../../contracts/chat";
import { CommunityRequestScope } from "../community/request-scope";
import type { ClientApi } from "../contracts";
import { privateUnreadCount } from "../dms/permission";
import { badgeNumbers, mergeBadgeState, withNoticeRead } from "../state/badges";
import { poll } from "../state/polling";
import { createNoticeReads, type NoticeCounts } from "./notice-reads";
import type { useIdentity } from "./useIdentity";

const POLL_MS = 12_000;

/** The unread numbers: read again every few seconds while the app is in front, and right after something was read here. */
export function useBadges({ api, active, identity: { subject, scopeKey, authenticatedOwner, ownerId }, actorId, chats, dmsEnabled }: {
  api: ClientApi;
  active: boolean;
  identity: Pick<ReturnType<typeof useIdentity>, "subject" | "scopeKey" | "authenticatedOwner" | "ownerId">;
  /** Under whom the community counts the active identity's notices. */
  actorId: string | undefined;
  /** Counted from the conversation list, which knows what is muted. */
  chats: number | undefined;
  dmsEnabled: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [last, setLast] = useState<{ key: string; data: Badges }>();
  const requests = useMemo(() => new CommunityRequestScope(), []);
  const refresh = useCallback(() => {
    requests.invalidate();
    setRevision(value => value + 1);
  }, [requests]);
  const applySupportRead = useCallback((unread?: number) => {
    if (unread === undefined) return refresh();
    requests.invalidate();
    setLast(previous => previous?.key === scopeKey ? { ...previous, data: { ...previous.data, support: unread } } : previous);
  }, [requests, scopeKey, refresh]);

  const actorKind = subject?.kind === "OWNER" ? "OWNER" : "COMPANION";
  const [reading, setReading] = useState<{ reads: object; counts: NoticeCounts }>();
  const reads = useMemo(() => {
    const reads: ReturnType<typeof createNoticeReads> = createNoticeReads({
      begin: () => requests.invalidate(),
      change: counts => setReading({ reads, counts }),
      read: source => setLast(previous => previous?.key === scopeKey
        ? { key: scopeKey, data: withNoticeRead(previous.data, source, actorKind, actorId) } : previous),
      settled: refresh,
    });
    return reads;
  }, [authenticatedOwner, scopeKey, actorKind, actorId, api, refresh, requests]);
  useLayoutEffect(() => {
    reads.open();
    return reads.close;
  }, [reads]);

  useLayoutEffect(() => {
    const read = api.chat?.badges;
    if (!active || !subject || !read) return;
    let polling = false;
    const stop = poll(async () => {
      if (polling || reads.busy()) return;
      polling = true;
      const isCurrent = requests.begin();
      try {
        const data = await read();
        if (isCurrent()) setLast(previous => mergeBadgeState(previous, scopeKey, data));
      } catch { return false; }
      finally { polling = false; }
    }, POLL_MS);
    return () => {
      stop();
      requests.invalidate();
    };
  }, [active, scopeKey, revision, api, requests, reads]);

  const data = last?.key === scopeKey ? last.data : undefined;
  return {
    /** Every identity's own, for the page where they are switched. */
    byIdentity: data?.community,
    ...badgeNumbers(data, { actorKind, actorId, chats, direct: privateUnreadCount(dmsEnabled, data), asUser: !!ownerId,
      reading: reading?.reads === reads ? reading.counts : undefined }),
    refresh, applySupportRead,
    /** For a list of notices: one is being marked as read. */
    beginNoticeRead: reads.begin,
    /** For a list of notices: they were read, unless another identity has taken over since. */
    noticesRead: reads.refresh,
  };
}
