import { useEffect, useRef, useState } from "react";
import { safeClientMessage } from "../api/errors";
import type { LoadState } from "../components/PageStates";
import type { ClientApi, IdentityKind, LifeContinuityCollection, WorldCollection } from "../contracts";
import type { ViewerSensitiveCache } from "../state/cache";
import type { Route } from "../state/navigation";

/**
 * What only the old pages in LegacyRecords.tsx show: the preview's community, and the records of lived moments, which
 * nothing adds to any more. It goes when they go (docs/FEATURE_MAP.md, section 13).
 */
export function useLegacyRecords({ api, cache, ready, viewer, viewerKey, route, home, menuOpen, onWorld }: {
  api: ClientApi;
  cache: ViewerSensitiveCache;
  /** It is known who this is. */
  ready: boolean;
  viewer: { kind: IdentityKind; id: string } | undefined;
  viewerKey: string;
  route: Route;
  home: { companionId: string; companionName: string } | undefined;
  /** The home's menu: it leads to 生活记录 only where there is some, so it reads them too. */
  menuOpen: boolean;
  onWorld: () => void;
}) {
  const [world, setWorld] = useState<LoadState<WorldCollection>>({ kind: "idle" });
  const [life, setLife] = useState<{ key: string; state: LoadState<LifeContinuityCollection> }>();
  const lifeRequest = useRef(0);
  const menuHome = menuOpen ? home : undefined;
  const archiveHome = route.type === "life-archive" ? route.home : menuHome;
  const lifeKey = (route.type === "life-archive" || menuHome) && (!archiveHome || archiveHome.companionId === home?.companionId)
    ? JSON.stringify([viewerKey, archiveHome?.companionId]) : undefined;

  useEffect(() => {
    if (ready && route.type === "root" && route.tab === "world" && !api.community) void loadWorld();
  }, [route.type, route.type === "root" ? route.tab : "", viewerKey, api.community, cache.epoch]);

  useEffect(() => {
    if (!ready || !lifeKey) return;
    void loadLife();
    return () => { lifeRequest.current++; };
  }, [ready, lifeKey, api, cache.epoch]);

  async function loadWorld() {
    const epoch = cache.epoch;
    setWorld({ kind: "loading" });
    try {
      const cached = cache.get<WorldCollection>("world");
      if (cached) {
        if (epoch === cache.epoch) setWorld(cached.items.length ? { kind: "success", value: cached } : { kind: "empty" });
        return;
      }
      const value = await api.worldItems();
      if (epoch !== cache.epoch) return;
      cache.set("world", value);
      setWorld(value.items.length ? { kind: "success", value } : { kind: "empty" });
      onWorld();
    } catch (error) {
      if (epoch !== cache.epoch) return;
      setWorld({ kind: "error", ...safeClientMessage(error) });
    }
  }

  async function loadLife() {
    if (!lifeKey) return;
    const request = ++lifeRequest.current;
    const epoch = cache.epoch;
    const publish = (state: LoadState<LifeContinuityCollection>) => {
      if (request === lifeRequest.current && epoch === cache.epoch) setLife({ key: lifeKey, state });
    };
    publish({ kind: "loading" });
    try {
      const subject = archiveHome ? { kind: "COMPANION" as const, id: archiveHome.companionId }
        : viewer?.kind !== "OWNER" ? viewer : undefined;
      const key = `life-continuity:${viewerKey}`;
      const cached = archiveHome ? undefined : cache.get<LifeContinuityCollection>(key);
      const page = cached ?? await api.lifeContinuity(subject);
      const value = archiveHome ? { ...page, items: page.items.filter(item => item.companion.companionId === archiveHome.companionId) } : page;
      if (!archiveHome && !cached && request === lifeRequest.current && epoch === cache.epoch) cache.set(key, value);
      publish(value.items.length ? { kind: "success", value } : { kind: "empty" });
    } catch (error) {
      publish({ kind: "error", ...safeClientMessage(error) });
    }
  }

  const homeKey = home && JSON.stringify([viewerKey, home.companionId]);
  const lifeState: LoadState<LifeContinuityCollection> = !lifeKey ? { kind: "error", title: "当前小家已不可用。", retry: false }
    : life?.key === lifeKey ? life.state : { kind: "idle" };
  return {
    world, loadWorld, archiveHome, lifeState, loadLife,
    /** This home has records. */
    homeHasLife: life !== undefined && life.key === homeKey && life.state.kind === "success",
    forget() {
      setWorld({ kind: "idle" });
      setLife(undefined);
    },
  };
}
