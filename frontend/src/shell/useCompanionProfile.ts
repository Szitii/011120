import { useEffect, useRef, useState } from "react";
import { safeClientMessage } from "../api/errors";
import type { LoadState } from "../components/PageStates";
import type { ClientApi, CompanionProfile, IdentityKind } from "../contracts";
import type { ViewerSensitiveCache } from "../state/cache";
import type { Route } from "../state/navigation";

/** The profile of the companion `id` that the page in front shows, when it is not one of the user's own. */
export function useCompanionProfile({ api, cache, ready, viewer, viewerKey, route, id }: {
  api: ClientApi;
  cache: ViewerSensitiveCache;
  /** It is known who this is. */
  ready: boolean;
  viewer: { kind: IdentityKind; id: string } | undefined;
  viewerKey: string;
  route: Route;
  id: string | undefined;
}) {
  const [result, setResult] = useState<{ key: string; state: LoadState<CompanionProfile> }>();
  const key = id ? `${viewerKey}:${id}` : undefined;
  const shown = useRef({ key, request: 0 });
  if (shown.current.key !== key) {
    shown.current.key = key;
    shown.current.request++;
  }

  useEffect(() => {
    if (ready && id) void load(id);
  }, [route.type, route.type === "root" ? route.tab : "", id, viewerKey, api.community, cache.epoch]);

  async function load(id: string) {
    const epoch = cache.epoch;
    const resultKey = `${viewerKey}:${id}`;
    if (shown.current.key !== resultKey) return;
    const request = ++shown.current.request;
    const current = () => epoch === cache.epoch && shown.current.key === resultKey && shown.current.request === request;
    const save = (state: LoadState<CompanionProfile>) => setResult({ key: resultKey, state });
    save({ kind: "loading" });
    try {
      const reader = viewer?.kind === "OWNER" ? undefined : viewer;
      const cacheKey = `profile:${reader ? viewerKey : "OWNER"}:${id}`;
      const value = cache.get<CompanionProfile>(cacheKey) ?? await api.companionProfile(id, reader);
      if (!current()) return;
      cache.set(cacheKey, value);
      save({ kind: "success", value });
    } catch (error) {
      if (current()) save({ kind: "error", ...safeClientMessage(error) });
    }
  }

  const state: LoadState<CompanionProfile> = result && result.key === key ? result.state : { kind: "idle" };
  return {
    state,
    reload() { if (id) void load(id); },
    forget() { setResult(undefined); },
  };
}
