import { useEffect, useState } from "react";
import type { ActorContext, CommunityProfile } from "../../../../contracts/community";
import { poll } from "../../state/polling";
import type { CommunityClient } from "../client";

/** Who would be publishing, and whether the server lets them. `initial`: the profile as the feed read it. */
export function usePublishPermission(client: CommunityClient, viewer: ActorContext, initial?: CommunityProfile) {
  const [author, setAuthor] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const [permission, setPermission] = useState<"checking" | "ready" | "failed">("checking");
  useEffect(() => {
    let current = true;
    setAuthor(initial?.id === viewer.id ? initial : undefined);
    setPermission("checking");
    void client.profile({ kind: viewer.kind, id: viewer.id }).then(value => {
      if (!current) return;
      setAuthor(value);
      setPermission("ready");
    }).catch(() => { if (current) setPermission("failed"); });
    return () => { current = false; };
  }, [client, viewer.kind, viewer.id, attempt, initial]);
  // Without an answer nothing can be published: it is asked again by itself, and at once when the network is back.
  useEffect(() => {
    if (permission !== "failed") return;
    let current = true;
    const stop = poll(async () => {
      const value = await client.profile({ kind: viewer.kind, id: viewer.id });
      if (!current) return;
      setAuthor(value);
      setPermission("ready");
    }, 5_000, false);
    return () => { current = false; stop(); };
  }, [client, viewer.kind, viewer.id, permission]);
  return { author, permission, checkAgain: () => setAttempt(value => value + 1) };
}
