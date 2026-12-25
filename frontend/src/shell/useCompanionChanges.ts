import AsyncStorage from "@react-native-async-storage/async-storage";
import { useState } from "react";
import type { ConnectionInput } from "../../../contracts/chat";
import { forgetOwnActors } from "../community/own-actors";
import type { ClientApi, CompanionIdentity, ProjectionResult } from "../contracts";
import type { useCompanionProvenance } from "../onboarding/companion-provenance";
import { resolveOwnedCompanion } from "../onboarding/companion-setup";
import { clearLocalAgentDraft, readLocalAgentDraft } from "../onboarding/localAgentDraft";
import type { ViewerSensitiveCache } from "../state/cache";
import { meetNewCompanion, popRoute, selectTab, withoutCompanionPages, type NewConnection, type Route } from "../state/navigation";
import { deleteCompanion, savedWords } from "./companion-changes";
import type { useBadges } from "./useBadges";
import type { useCommunity } from "./useCommunity";
import type { useCompanionProfile } from "./useCompanionProfile";
import type { useHomeSelection } from "./useHomeSelection";
import type { useNavigation } from "./useNavigation";
import type { useOwnerProfile } from "./useOwnerProfile";
import type { useRoster } from "./useRoster";

/** One of the user's companions, or the user's picture, was changed: every place that shows it follows, and the next page opens. */
export function useCompanionChanges({ api, cache, ownerId, navigation: { route, setNav, moveFrom, close }, roster, home, owner, community,
  companionProfile, badges, provenance, refreshModes, say, can }: {
  api: ClientApi;
  cache: ViewerSensitiveCache;
  ownerId: string | undefined;
  navigation: ReturnType<typeof useNavigation>;
  roster: ReturnType<typeof useRoster>;
  home: ReturnType<typeof useHomeSelection>;
  owner: ReturnType<typeof useOwnerProfile>;
  community: ReturnType<typeof useCommunity>;
  companionProfile: ReturnType<typeof useCompanionProfile>;
  badges: ReturnType<typeof useBadges>;
  provenance: ReturnType<typeof useCompanionProvenance>;
  refreshModes: () => void;
  say: (message: string) => void;
  can: Parameters<typeof meetNewCompanion>[3];
}) {
  const [removals, setRemovals] = useState(0);

  /** What was read about a companion before is not shown again. */
  function forgetViews() {
    cache.purgeViewerSensitive();
    companionProfile.forget();
    forgetOwnActors(api.community);
  }

  async function saveAvatar(companionId: string | null, avatar: string | null) {
    const save = api.chat?.saveAvatar;
    if (!ownerId || !save) throw new Error("Avatar settings unavailable.");
    const confirmed = await save(companionId, avatar);
    if (confirmed.avatar !== avatar) throw new Error("Avatar change was not confirmed.");
    if (companionId === null) {
      owner.setAvatar(confirmed.avatar);
    } else {
      roster.patch(companionId, { avatar: confirmed.avatar });
      void roster.reload(true);
    }
    community.changed();
  }

  async function remove(companionId: string) {
    const request = api.chat?.deleteCompanion;
    if (!ownerId || !request) return;
    const answer = await deleteCompanion(companionId, request, () => api.ownerCompanions());
    roster.remove(companionId, answer);
    forgetViews();
    community.changed();
    badges.refresh();
    setRemovals(value => value + 1);
    setNav(current => withoutCompanionPages(current, route, companionId));
    if (answer) roster.cancel();
    else void roster.reload(true);
    void AsyncStorage.removeItem(`companion:import-review:v1:${ownerId}:${companionId}`).catch(() => undefined);
    void provenance.remove(companionId).catch(() => undefined);
  }

  /** From the pages that bring a companion over, or give one a new name or a new text. */
  function saved(page: Extract<Route, { type: "bring-companion" }>, companion: CompanionIdentity, approvedFields: string[], connection?: NewConnection, picture?: string) {
    const { companionId, displayName } = companion;
    const before = roster.items.find(item => item.companionId === companionId);
    roster.save({ companionId, displayName, identityId: companion.id, identityVersion: companion.version, approvedFields, status: "ACTIVE", socialReady: false });
    // A new name is no reason to move to another Companion's home.
    if (page.path !== "rename") home.moveIn(companionId);
    savedWords(displayName, { existing: !!page.companionId, connection, publicName: before?.socialReady ? before.displayName : undefined }).forEach(say);
    forgetViews();
    void roster.reload(true);
    refreshModes();
    setNav(current => page.path === "rename" ? popRoute(current) : page.companionId ? selectTab(current, "home")
      : meetNewCompanion(current, companion, connection, can, picture));
  }

  /** TA has a public profile now. `stay`: the page is not done yet. */
  function madePublic(page: Extract<Route, { type: "social-activation" }>, { persona, twin }: ProjectionResult, stay: boolean) {
    roster.patch(page.companionId, { socialReady: true, handle: persona.handle, socialTwinId: twin.id });
    forgetViews();
    community.changed();
    void roster.reload(true);
    if (!stay) close(page);
  }

  /** The user's own program answers for TA from now on. */
  async function agentConnected(page: Extract<Route, { type: "local-agent" }>, name: string) {
    if (!ownerId) return;
    const { companionId } = page;
    const answer = await roster.reload(true);
    if (answer && !resolveOwnedCompanion(answer.items, companionId)) throw new Error("This Companion is no longer available.");
    const draft = await readLocalAgentDraft(ownerId).catch(() => undefined);
    if (draft && "companionId" in draft && draft.companionId === companionId) await clearLocalAgentDraft(ownerId).catch(() => undefined);
    home.select(companionId);
    refreshModes();
    say(`已接入「${name}」`);
    moveFrom(page, current => selectTab(current, "home"));
  }

  /** A model key, or a service of the user's own, is to answer for TA. */
  async function connect(page: Extract<Route, { type: "bring-connection" }>, input: ConnectionInput) {
    const name = roster.find(page.companionId)?.displayName, save = api.chat?.saveConnection;
    if (name === undefined || !save) throw new Error("Connection settings unavailable.");
    const result = await save(page.companionId, input);
    if (result.result === "CONNECTED") {
      refreshModes();
      void roster.reload(true);
      say(`已保存「${name}」的连接`);
      close(page);
    }
    return result;
  }

  return { removals, forgetViews, saveAvatar, remove, saved, madePublic, agentConnected, connect };
}
