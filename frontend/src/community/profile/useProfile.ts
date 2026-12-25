import { useMemo, useRef } from "react";
import type { CommunityProfile } from "../../../../contracts/community.ts";
import { ApiProblemError } from "../../api/errors.ts";
import type { CommunityTarget } from "../../state/navigation";
import { clearPostMedia } from "../PostImage.tsx";
import type { PostRows } from "../post-rows";
import type { CommunityPageState } from "../useCommunityPage";
import { usePageRead, type PageSource } from "../usePageRead";
import { remembered, usePostRows } from "../usePostRows";

const NO_ROWS: PostRows = { items: [], nextCursor: null };

/** Somebody's profile and their posts. The profile is shown as soon as it is there, and it stays when only the posts are refused. */
export function useProfile(page: CommunityPageState, target: Extract<CommunityTarget, { type: "profile" }>) {
  const { client, viewer, store, social, active, ownedCompanion } = page;
  const managedId = ownedCompanion?.companionId;
  const readable = !target.companionId || ownedCompanion?.socialReady === true;
  /** The profile on the page: its further rows are asked for with it. */
  const shown = useRef<CommunityProfile>(undefined);
  const found = useRef(false);
  const last = useRef<{ client: typeof client; key: string }>(undefined);
  const source = useMemo<PageSource<{ profile: CommunityProfile; rows: PostRows }>>(() => ({
    before() {
      const key = JSON.stringify([viewer.kind, viewer.id, target.id, target.companionId, managedId, readable]);
      const same = last.current?.client === client && last.current?.key === key;
      last.current = { key, client };
      if (!same) shown.current = undefined;
      return same ? previous => previous : undefined;
    },
    read: client && readable ? async reading => {
      const { cursor, current } = reading;
      found.current = false;
      const profile = cursor
        ? shown.current
        : await (managedId ? client.profile({ kind: "COMPANION", id: managedId })
          : target.id ? client.profile(viewer, target.id) : reading.own);
      if (!profile || !current()) return;
      found.current = true;
      if (!cursor) {
        shown.current = profile;
        reading.show(previous => ({ profile, rows: previous?.profile.id === profile.id ? previous.rows : NO_ROWS }));
      }
      const rows = await reading.list(cursor => client.feed(viewer, { authorId: profile.id, ...(cursor ? { cursor } : {}) }))
        .catch(error => {
          // A managed account can have a projection that's private to its own identity.
          if (current() && managedId && error instanceof ApiProblemError && (error.status === 403 || error.status === 404)) {
            store.revokeAuthor(profile.id);
            reading.started = store.version();
            clearPostMedia();
            return NO_ROWS;
          }
          throw error;
        });
      if (current() && !managedId) social.heard(profile);
      return { profile, rows };
    } : undefined,
    settle: (next, started) => remembered(store, next, started),
    refused(status) {
      if (target.id && status !== 401) store.revokeAuthor(target.id);
      else store.reset();
      clearPostMedia();
      shown.current = undefined;
      return found.current && status !== 401 ? previous => previous && { ...previous, rows: NO_ROWS } : undefined;
    },
  }), [client, store, social, viewer.kind, viewer.id, target, managedId, readable]);
  const reading = usePageRead(page, source, {
    followed(setData) {
      if (!client || !shown.current) return;
      const { id } = shown.current, { writes } = social;
      void (managedId ? client.profile({ kind: "COMPANION", id: managedId }) : client.profile({ kind: viewer.kind, id: viewer.id }, target.id)).then(profile => {
        // Asked before the last follow: what it says is over, and that follow asked again.
        if (!active.current || writes !== social.writes || shown.current?.id !== id || profile.id !== id) return;
        shown.current = profile;
        setData(previous => previous?.profile.id === id ? { ...previous, profile } : previous);
      }).catch(() => undefined);
    },
  });
  usePostRows(page, reading.setData);
  return reading;
}
