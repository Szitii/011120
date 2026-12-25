import { useEffect, useState } from "react";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import type { CommunityClient } from "../community/client";
import { relationships } from "../community/detailSnapshot";
import { searchErrorMessage, searchQuery, SEARCH_DEBOUNCE_MS } from "../community/search";
import { dmRecipientAllowed } from "./permission";

export function useDmDirectory(community: CommunityClient | undefined, viewer: ActorContext, enabled: boolean, input: string) {
  const query = searchQuery(input);
  const { kind, id } = viewer;
  const [result, setResult] = useState<{
    community: CommunityClient; kind: ActorContext["kind"]; id: string; query: string;
    people: CommunityActor[]; error?: string;
  }>();
  const active = Boolean(enabled && community && query);
  useEffect(() => {
    if (!enabled || !community || !query) return;
    const controller = new AbortController();
    const scope = { community, kind, id, query };
    const timer = setTimeout(() => {
      const actor = { kind, id };
      void Promise.all([relationships(community, actor).own ?? community.profile(actor), community.search(actor, { query, category: "HUMAN" }, controller.signal)])
        .then(([self, page]) => {
          if (controller.signal.aborted) return;
          const people = page.items.flatMap(item =>
            item.type === "ACTOR" && dmRecipientAllowed(enabled, item.actor, self.id) ? [item.actor] : []);
          setResult({ ...scope, people });
        }).catch(error => {
          if (!controller.signal.aborted) setResult({ ...scope, people: [], error: searchErrorMessage(error) });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [community, enabled, id, kind, query]);

  const current = active && result && result.community === community && result.kind === kind &&
    result.id === id && result.query === query ? result : undefined;
  return { query, people: current?.people ?? [], error: current?.error, loading: active && !current };
}
