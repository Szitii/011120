import { useEffect, useRef, useState } from "react";
import type { CommunityClient } from "../community/client";
import { createFreshness, OWN_DETAILS_MS } from "../state/freshness";

/** The user's own name and picture, as the community has them. `knownAvatar`: the one that came with the identity. */
export function useOwnerProfile({ community, ownerId, ready, knownAvatar }: {
  community: CommunityClient | undefined;
  ownerId: string | undefined;
  /** The app is in front, and the server has said who this is. */
  ready: boolean;
  knownAvatar: string | null | undefined;
}) {
  const [last, setLast] = useState<{ id: string; name?: string; avatar: string | null }>();
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [freshness] = useState(() => createFreshness(OWN_DETAILS_MS));
  const request = useRef(0);
  const reload = () => setRevision(value => value + 1);

  useEffect(() => {
    if (!ready || !ownerId || !community || freshness.holds(community, ownerId, revision)) return;
    const id = ++request.current;
    setFailure(undefined);
    void community.profile({ kind: "OWNER", id: ownerId }).then(profile => {
      if (id !== request.current) return;
      freshness.mark(community, ownerId, revision);
      setLast({ id: ownerId, name: profile.displayName.trim(), avatar: profile.avatar });
    }).catch(() => {
      if (id === request.current) setFailure(ownerId);
    });
    return () => { request.current++; };
  }, [ready, ownerId, community, revision]);

  const own = last?.id === ownerId ? last : undefined;
  return {
    name: own?.name,
    avatar: own ? own.avatar : knownAvatar,
    failed: ownerId !== undefined && failure === ownerId,
    reload,
    /** Just saved: shown at once, then read again. */
    setAvatar(avatar: string | null) {
      if (!ownerId) return;
      request.current++;
      setLast(previous => ({ id: ownerId, name: previous?.id === ownerId ? previous.name : undefined, avatar }));
      reload();
    },
  };
}
