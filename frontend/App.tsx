import "./src/errors/global-handlers";
import "./src/state/web-back";
import "./src/state/web-keyboard";
import { paintAroundFrame } from "./src/state/web-frame";
import { LegalConsentScreen } from "./src/auth/LegalConsentScreen";
import { useLegalConsent } from "./src/auth/useLegalConsent";
import { ScreenCaptureSaveToast } from "./src/album/ScreenCaptureSaveToast";
import { EdgeSwipeBack } from "./src/state/EdgeSwipeBack";
import { Loading, Centered } from "./src/components/PageStates";
import { createStyles } from "./src/components/page-styles";
import { MyScreen } from "./src/community/my/MyScreen";
import { BirthDateSheet } from "./src/auth/BirthDateSheet";
import { useBirthDate } from "./src/auth/useBirthDate";
import { DmThread } from "./src/dms/DmScreens";
import { createSocialPreview } from "./src/adapters/social-preview";
import { dmEnabled } from "./src/dms/permission";
import { remindersChanged } from "./src/chat/reminders";
import { ReminderQuestion } from "./src/push/ReminderQuestion";
import { PushQuestion } from "./src/push/PushQuestion";
import { SubPageHeader } from "./src/components/SubPageHeader";
import { AgentKeySettings } from "./src/chat/AgentKeySettings";
import { hasCommunityDoor } from "./src/chat/community-door";
import type { HomeChange } from "../contracts/chat";
import { HomeWeekDetail } from "./src/home/HomeRecap";
import { ImportantDaysScreen } from "./src/home/ImportantDaysScreen";
import { HomeMemorySettings } from "./src/chat/MemorySettings";
import { CommunityTransition } from "./src/community/CommunityTransition";
import { CovenantSheet } from "./src/community/CovenantSheet";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAppIsActive } from "./src/state/useAppIsActive";
import { KeptPage } from "./src/state/KeptPage";
import { useFeatures } from "./src/state/useFeatures";
import { useTimeZoneReport } from "./src/state/useTimeZoneReport";
import { UsageReminder } from "./src/state/UsageReminder";
import { ConnectionBanner } from "./src/state/ConnectionBanner";
import { useCompanionProvenance } from "./src/onboarding/companion-provenance";
import { useCompanionModes } from "./src/onboarding/useCompanionModes";
import { BringCompanionScreen } from "./src/onboarding/BringCompanionScreen";
import { useThemedStyles } from "./src/theme/SkinProvider";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "./src/components/SafeArea";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import { createClientBootstrap, type ClientBootstrap } from "./src/adapters";
import { RealApiAdapter } from "./src/adapters/real-api";
import { AccountGate } from "./src/auth/AccountGate";
import type { AccountBinding } from "./src/auth/account-session";
import { lastIdentity } from "./src/auth/last-identity";
import type { LocalDataChoice } from "./src/auth/account-data";
import { CommunityButton, SecondaryHeading } from "./src/components/kit";
import { ChatSettingsScreen } from "./src/chat/ChatSettingsScreen";
import { FeedbackScreen } from "./src/feedback/FeedbackScreen";
import { supportsSupport } from "./src/feedback/support";
import { CreateGroupScreen } from "./src/messages/CreateGroupScreen";
import { ComposePostScreen } from "./src/community/ComposePostScreen";
import { TopGlassToast } from "./src/components/TopGlassToast";
import { CommunityScreen } from "./src/community/CommunityScreen";
import { CommunitySearchScreen } from "./src/community/CommunitySearchScreen";
import { SkillHallScreen } from "./src/community/SkillHallScreen";
import { useHomeAppearance } from "./src/home/useHomeAppearance";
import { CreationPlazaScreen } from "./src/community/CreationPlazaScreen";
import { supportsSkillHall } from "./src/community/skill-hall";
import { AgentDraftsScreen } from "./src/community/AgentDraftsScreen";
import { AgentSettingsScreen } from "./src/community/AgentSettingsScreen";
import { CommunityFollowList, type FollowDirection } from "./src/community/CommunityFollowList";
import { isAgentViewer } from "./src/community/client";
import { COMMUNITY_SUSPENDED, communitySuspended } from "./src/community/social-display";
import { HumanProfileEditor } from "./src/community/HumanProfileEditor";
import type { OwnerCompanionSummary } from "./src/contracts";
import { ViewerSensitiveCache } from "./src/state/cache";
import { ControlsScreen } from "./src/community/VisibilityScreen";
import { SocialActivationScreen } from "./src/community/SocialActivationScreen";
import {
  popRoute,
  openHistoryResult,
  pushFromSettings,
  pushRoute,
  isOwnerPage,
  shellHeader,
  type CommunityTarget,
} from "./src/state/navigation";
import { SkinProvider, useSkin } from "./src/theme/SkinProvider";
import { CHROME } from "./src/theme/layoutTokens";
import { AmbientBackdrop } from "./src/components/AmbientBackdrop";
import type { ProfileContentTab } from "./src/components/ProfileContentHeader";
import { AvatarReadContext, useAvatarReader } from "./src/components/PixelAvatar";
import { useReducedMotion } from "./src/theme/motionTokens";
import { PresetAvatarPicker } from "./src/components/PresetAvatarPicker";
import { FloatingGlassTabs } from "./src/components/FloatingGlassTabs";
import { AppHeader } from "./src/components/AppHeader";
import { DewdropLoader } from "./src/components/DewdropLoader";
import { TabDepthTransition } from "./src/components/TabDepthTransition";
import { ModalDepthProvider, SpatialDepthStage } from "./src/state/modalDepth";
import { PrivateHomeScreen } from "./src/home/PrivateHomeScreen";
import { MessagesHeaderActions } from "./src/messages/MessagesHeaderActions";
import { MessagesScreen } from "./src/messages/MessagesScreen";
import { UnifiedNotices } from "./src/messages/UnifiedNotices";
import { saveChatPreference } from "./src/messages/chat-preferences";
import type { ChatLocalPreference } from "./src/messages/chat-preference-model";
import { hideBlockedDms, hideDmWith } from "./src/messages/hide-dm";
import { NewMessageBanner } from "./src/messages/NewMessageBanner";
import { hasReadReply } from "./src/messages/conversation-summary";
import { ConversationPreview } from "./src/messages/ConversationPreview";
import { AlbumScreen } from "./src/album/AlbumScreen";
import { DiaryScreen } from "./src/diary/DiaryScreen";
import { ChatScreen } from "./src/chat/ChatScreen";
import { ChatHistorySearch } from "./src/chat/ChatHistorySearch";
import { LegalScreen } from "./src/settings/LegalScreen";
import { LicencesScreen } from "./src/settings/LicencesScreen";
import { useCommunityPrivacy } from "./src/community/privacy-preferences";
import { SettingsScreen } from "./src/settings/SettingsScreen";
import { serverAtLeast } from "./src/state/version";
import { AppBoundary, LeaveBrokenPage, PageBoundary } from "./src/errors/ErrorBoundary";
import { setErrorScreen } from "./src/errors/reporter";
import { useErrorReports } from "./src/errors/sender";
import { UpdatePage } from "./src/state/UpdatePage";
import type { ShellAccount } from "./src/shell/account";
import { companionActions } from "./src/shell/companion-actions";
import { ConnectionPage } from "./src/shell/ConnectionPage";
import { EmptyHome } from "./src/shell/EmptyHome";
import { HomeSwitchVeil, useHomeSwitch } from "./src/shell/HomeSwitch";
import { identityLabel } from "./src/shell/identity-label";
import { IdentitySwitcher } from "./src/shell/IdentitySwitcher";
import { WorldScreen, LifeScreen } from "./src/shell/LegacyRecords";
import { RefusedPage } from "./src/shell/RefusedPage";
import { RoomBackdrop } from "./src/shell/RoomBackdrop";
import { communitySideRoute, companionChatRoute, conversationRoute, diaryRoute, draftNoticeRoute, homeChangeRoute, publicProfileRoute } from "./src/shell/routes";
import { SwitchMist, useSwitchMist } from "./src/shell/SwitchMist";
import { useBack } from "./src/shell/useBack";
import { useBadges } from "./src/shell/useBadges";
import { useChatDrafts, type KeptDrafts } from "./src/shell/useChatDrafts";
import { useCommunity } from "./src/shell/useCommunity";
import { useCompanionChanges } from "./src/shell/useCompanionChanges";
import { useCompanionProfile } from "./src/shell/useCompanionProfile";
import { useConversationClients } from "./src/shell/useConversationClients";
import { useHomeRoom } from "./src/shell/useHomeRoom";
import { useHomeSelection } from "./src/shell/useHomeSelection";
import { useIdentity } from "./src/shell/useIdentity";
import { useInbox } from "./src/shell/useInbox";
import { useKeptPages } from "./src/shell/useKeptPages";
import { useLanding } from "./src/shell/useLanding";
import { useLegacyRecords } from "./src/shell/useLegacyRecords";
import { useMessagesHeader } from "./src/shell/useMessagesHeader";
import { useNavigation } from "./src/shell/useNavigation";
import { useNotifications } from "./src/shell/useNotifications";
import { useOwnerProfile } from "./src/shell/useOwnerProfile";
import { usePushTaps } from "./src/shell/usePushTaps";
import { useReadReceiptFlush, useReadReceipts } from "./src/shell/useReadReceipts";
import { useRoster } from "./src/shell/useRoster";
import { useScreenEdges } from "./src/shell/useScreenEdges";
import { useScreenshotOffer } from "./src/shell/useScreenshotOffer";
import { useSheets } from "./src/shell/useSheets";
import { useToasts } from "./src/shell/useToasts";
import { useViewerState } from "./src/shell/useViewerState";
import { useWorldScroll } from "./src/shell/useWorldScroll";

export default function App() {
  return (
    <AppBoundary>
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SkinProvider>
        <StartupShell />
      </SkinProvider>
    </GestureHandlerRootView>
    </AppBoundary>
  );
}

function StartupShell() {
  const { skinHydrated, skin } = useSkin();
  useEffect(() => paintAroundFrame(skin.background[0]), [skin]);
  return <View style={{ flex: 1, backgroundColor: skin.background[0] }}>
    <StatusBar style={skin.isDark ? "light" : "dark"} />
    {skinHydrated && <EdgeSwipeBack><AppShell /></EdgeSwipeBack>}
  </View>;
}

function AppShell() {
  const bootstrap = useMemo(() => {
    try {
      return { value: createClientBootstrap() } as const;
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "Client configuration error",
      } as const;
    }
  }, []);

  if ("error" in bootstrap) {
    return <Centered title="Client configuration required" body={bootstrap.error} />;
  }
  const config = bootstrap.value;
  if (config.dataMode !== "real") return <WorldApp client={config} isMockMode={config.dataMode === "mock"} />;

  return <AccountGate config={config}>
    {(account, onSignOut) => <SignedInWorld key={account.generation}
      baseUrl={config.baseUrl} supabaseUrl={config.supabaseUrl} publishableKey={config.publishableKey}
      account={account} onSignOut={onSignOut} />}
  </AccountGate>;
}

function SignedInWorld({ baseUrl, supabaseUrl, publishableKey, account, onSignOut }: {
  baseUrl: string;
  supabaseUrl: string;
  publishableKey: string;
  account: AccountBinding;
  onSignOut: (localData?: LocalDataChoice) => void;
}) {
  useErrorReports(baseUrl, account.tokens);
  const [covenant, setCovenant] = useState<"write" | "read">();
  const drafts = useRef<KeptDrafts>({});
  useEffect(() => () => drafts.current.store?.outbox.clearAll(), []);
  const legalRefused = useRef<() => void>(undefined);
  const client = useMemo(
    () => ({ api: new RealApiAdapter({ baseUrl, supabaseUrl, publishableKey, session: account.tokens,
      onCovenantRequired: () => setCovenant("write"), onLegalRequired: () => legalRefused.current?.() }) }),
    [baseUrl, supabaseUrl, publishableKey, account],
  );
  const kept = useMemo(() => lastIdentity(AsyncStorage, account.userId), [account.userId]);
  const legal = useLegalConsent(client.api, account.userId);
  legalRefused.current = legal.refused;
  if (legal.gate) return <LegalConsentScreen consent={legal} email={account.email} client={client.api.chat}
    download={() => client.api.exportAccount()} closeAccount={account.closeAccount} onSignOut={onSignOut} />;
  return <>
    <WorldApp
      client={client}

      onOpenCovenant={() => setCovenant("read")}
      isMockMode={false}
      drafts={drafts}
      account={{ signal: account.tokens.signal, generation: account.generation, email: account.email, signOut: onSignOut, updatePassword: account.updatePassword, closeAccount: account.closeAccount, closedElsewhere: account.closedElsewhere, rememberOwner: account.rememberOwner, lastIdentity: kept,
        pendingBirthDate: account.pendingBirthDate, clearPendingBirthDate: account.clearPendingBirthDate,
        accessToken: account.tokens.getToken }}
    />
    {covenant && <CovenantSheet api={client.api} requireAcceptance={covenant === "write"}
      onClose={() => setCovenant(undefined)} />}
  </>;
}

function WorldApp({ client, account, isMockMode, onOpenCovenant, drafts }: {
  onOpenCovenant?: () => void;
  drafts?: React.RefObject<KeptDrafts>;
  client: ClientBootstrap;
  isMockMode: boolean;
  account?: ShellAccount;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin } = useSkin();
  const [cache] = useState(() => new ViewerSensitiveCache());
  const navigation = useNavigation();
  const { nav, setNav, route, leaveBroken, open, openFrom, openCommunity, goTo, toTab, moveFrom, close } = navigation;
  const roster = useRoster(client.api, account?.lastIdentity);
  const reducedMotion = useReducedMotion();
  const sheets = useSheets();
  const switcherOpen = sheets.front === "identity";
  const homeSwitcherOpen = sheets.front === "home";
  const mist = useSwitchMist();
  const appActive = useAppIsActive();
  const identity = useIdentity({ client, account, cache, roster, sheets, mist, active: appActive,
    onLeave(to) {
      if (to !== "OWNER" && isOwnerPage(route)) toTab();
      legacy.forget();
      companionProfile.forget();
    },
    onSwitched({ activeSubject }, to) {
      toTab();
      toasts.greet(`${activeSubject.kind}:${activeSubject.id}`, to === "COMPANION" ? "已切换至家机视角" : "已切换至用户视角");
    } });
  const { id: identityId, subject, viewer, viewerKey, ownerId, authenticatedOwner, unconfirmed, scopeKey: identityScopeKey } = identity;
  const community = useCommunity({ api: client.api, identity, generation: account?.generation });
  const worldScroll = useWorldScroll(identityId);
  const edges = useScreenEdges();

  // Set while drawing, not after: the page may break before any effect runs.
  setErrorScreen(route.type === "root" ? route.tab : route.type);
  const listTemplates = useMemo(() => client.api.listPersonaTemplates?.bind(client.api), [client.api]);
  const communityPrivacy = useCommunityPrivacy(authenticatedOwner, viewer);
  const agentViewer = isAgentViewer(viewer) ? viewer : undefined;
  const canUseChat = viewer?.kind === "OWNER" && !identity.switching && !!client.api.chat;
  const avatarCompanion = route.type === "avatar-settings" && route.companionId
    ? roster.find(route.companionId) : undefined;
  const controlledCompanion = route.type === "controls" ? roster.items.find(item => item.companionId === route.companionId) : undefined;
  const editingOwnerProfile = route.type === "edit-human-profile"
    || (route.type === "avatar-settings" && nav.stack.at(-2)?.type === "edit-human-profile");
  const companionProvenance = useCompanionProvenance(ownerId);
  const home = useHomeSelection(identity, roster);
  const { companion: homeCompanion, scope: homeScope, scopeKey: homeScopeKey } = home;
  const worldVisible = route.type === "root" && route.tab === "world";
  const communitySearchVisible = route.type === "community-search";
  const { chat: keptChat, targets: communityTargets, search: communitySearchRoute, skillHall: skillHallRoute, plaza: creationPlazaRoute,
    follows: followsRoute, notices: noticesRoute, settings: settingsRoute } = useKeptPages(navigation, viewer);
  const chatRoute = keptChat?.route;
  const skillHallClient = ownerId && supportsSkillHall(client.api.chat) ? client.api.chat : undefined;
  /** Nobody lives here yet: the empty pages lead to bringing somebody. */
  const noCompanion = Boolean(ownerId) && !isMockMode && roster.state.kind === "empty" && !homeScope;
  const homeAppearance = useHomeAppearance(homeScope);
  const diaryClient = viewer?.kind === "OWNER" && !identity.switching ? client.api.diary : undefined;
  const profileTarget = route.type === "community-target" && route.target.type === "profile" ? route.target : undefined;
  const managedBy = (target: CommunityTarget) => ownerId && target.type === "profile" && target.companionId
    ? roster.find(target.companionId)
    : undefined;
  const managedCompanion = profileTarget && managedBy(profileTarget);
  const profileId = profileTarget?.companionId && !managedCompanion ? profileTarget.companionId
    : route.type === "root" && route.tab === "my" && viewer?.kind === "COMPANION" ? viewer.id
    : undefined;
  const toasts = useToasts(viewerKey);
  const [myContentTab = "posts", setMyContentTab] = useViewerState<ProfileContentTab>(viewerKey);
  const homeVisible = route.type === "root" && route.tab === "home";
  const room = useHomeRoom(homeVisible, homeScopeKey);
  const { chooseLook } = room;
  const homeSwitch = useHomeSwitch(homeCompanion?.companionId, home.select);
  useEffect(() => {
    sheets.hide("home");
  }, [homeVisible, homeScope?.ownerId, homeScope?.companionId]);
  const { modes: companionModes, refreshModes } = useCompanionModes(client.api.chat, ownerId,
    roster.all.map(item => item.companionId).join(","), appActive && (switcherOpen || homeSwitcherOpen || route.type === "bring-companion"
      || route.type === "local-agent" || route.type === "chat-settings" || (route.type === "root" && route.tab === "my")));
  const localAgentTarget = route.type === "local-agent" ? roster.find(route.companionId) : undefined;
  const connectionTarget = route.type === "bring-connection" ? roster.find(route.companionId) : undefined;

  const preview = useMemo(() => isMockMode ? createSocialPreview() : undefined, [isMockMode]);
  const { localChat, localDms } = useConversationClients({ chat: client.api.chat, dms: client.api.dms ?? preview?.dms, identity, signal: account?.signal });
  const chatDrafts = useChatDrafts({ outer: drafts, ownerId: authenticatedOwner, signal: account?.signal, active: appActive,
    chat: localChat, onStorageError: toasts.say });
  const avatarMedia = client.api.community;
  const avatarStorage = avatarMedia?.uploadPostMedia && avatarMedia.deletePostMedia
    ? { uploadPostMedia: avatarMedia.uploadPostMedia, deletePostMedia: avatarMedia.deletePostMedia } : undefined;
  const avatarReader = useAvatarReader(authenticatedOwner, viewerKey, avatarMedia?.readAvatar);
  const owner = useOwnerProfile({ community: client.api.community, ownerId: authenticatedOwner, ready: appActive && !unconfirmed,
    knownAvatar: subject?.kind === "OWNER" ? subject.presentation.avatar : undefined });
  const ownerName = identityLabel(identity.value, owner.name);
  const activeCompanion = roster.items.find(item => subject?.kind === "COMPANION" ? item.companionId === subject.id
    : subject?.kind === "SOCIAL_TWIN" && item.socialTwinId === subject.id);
  const activeAvatar = subject?.kind === "OWNER" ? owner.avatar
    : activeCompanion ? activeCompanion.avatar ?? null : subject?.presentation.avatar;
  const composeAvatar = activeAvatar ?? community.author?.avatar;
  const previousRoute = nav.stack.at(-2);
  const composingFromFeed = route.type === "compose-post" && previousRoute?.type === "root" && previousRoute.tab === "world";
  const settingsViewer = route.type === "agent-settings" && route.companionId && ownerId
    ? { kind: "COMPANION" as const, id: route.companionId } : agentViewer;
  const { value: features, pending: featuresPending, notice: featureLoadNotice, retry: retryFeatures, refresh: refreshFeatures }
    = useFeatures(client.api, authenticatedOwner, appActive);
  const knowsNewRequests = serverAtLeast(features?.version, "0.11.0");
  useTimeZoneReport(account ? client.api.chat?.saveOwnerTimeZone : undefined, appActive && !!authenticatedOwner && !unconfirmed && knowsNewRequests);
  const targetCommunity = client.api.community ?? (profileTarget?.companionId ? undefined : preview?.community);
  const dmsEnabled = Boolean(localDms && dmEnabled(features?.userDms, viewer?.kind, isMockMode) && !identity.switching);
  const { notifications, pushStatus, reminderNotices, isChatMuted, receiveChatPreferences }
    = useNotifications({ account, chat: client.api.chat, ownerId: authenticatedOwner, active: appActive, features, roster });
  const tappedPush = usePushTaps({ signedIn: Boolean(account && authenticatedOwner), active: appActive, identity, features, navigation,
    covered: !!sheets.front || mist.visible });
  const landed = useLanding(navigation, identity, roster, tappedPush);
  const birth = useBirthDate(account ? client.api.chat : undefined, appActive && !!authenticatedOwner && !unconfirmed,
    account?.pendingBirthDate, account?.clearPendingBirthDate);
  const openBirthday = ownerId && account && client.api.chat?.ownerBirthDate && client.api.chat?.saveOwnerBirthDate
    ? () => sheets.show("birthday") : undefined;

  const groupCreateEnabled = features?.groupChatCreate === true;
  const groupSendEnabled = features?.groupChatSend === true;
  const connectionsEnabled = features?.connections === true;
  const screenshot = useScreenshotOffer(route, identity, roster, home);
  const messagesHeader = useMessagesHeader(route);
  const { receipts: readReceipts, chats: pendingChatReads, dms: pendingDmReads } = useReadReceipts(ownerId);
  const forwardTargets = { chat: localChat, dms: dmsEnabled ? localDms : undefined,
    directory: dmsEnabled ? client.api.community : undefined,
    viewer,
    owned: roster.items, groups: groupSendEnabled };
  const { inbox, preview: conversationPreview, unread: chatCount, banner } = useInbox({ chat: localChat, ownerId, active: appActive, route,
    isMuted: isChatMuted, readHere: pendingChatReads, directBanners: notifications.value?.messages });
  const badges = useBadges({ api: client.api, active: appActive, identity, chats: chatCount, dmsEnabled,
    actorId: subject?.kind === "SOCIAL_TWIN" ? activeCompanion?.companionId : identityId });
  // What a blocked person wrote leaves the list with them, and the community pages behind this one read again.
  const hideBlocked = useCallback(async (personId?: string) => {
    community.changed();
    if (!ownerId || !localDms || !dmsEnabled || !readReceipts || !(personId || knowsNewRequests)) return;
    const deps = { client: localDms, readReceipts, hide: (key: string, patch: ChatLocalPreference) => saveChatPreference(ownerId, key, patch) };
    await (personId ? hideDmWith(personId, deps) : hideBlockedDms(deps));
    badges.refresh();
  }, [ownerId, localDms, dmsEnabled, readReceipts, badges.refresh, community.changed, knowsNewRequests]);
  const refreshChatBadges = useCallback(() => {
    badges.refresh();
    void inbox.refresh();
  }, [inbox.refresh, badges.refresh]);
  const supportClient = supportsSupport(client.api.chat) ? client.api.chat : undefined;
  useReadReceiptFlush({ receipts: readReceipts, active: appActive, ownerId: authenticatedOwner, signal: account?.signal,
    chat: localChat ?? client.api.chat, dms: dmsEnabled ? localDms : undefined, onChats: refreshChatBadges, onOthers: badges.refresh });
  const legacy = useLegacyRecords({ api: client.api, cache, ready: identity.state.kind === "success", viewer, viewerKey, route,
    home: homeScope && homeCompanion && { companionId: homeScope.companionId, companionName: homeCompanion.displayName },
    menuOpen: homeSwitcherOpen, onWorld: worldScroll.restore });
  const companionProfile = useCompanionProfile({ api: client.api, cache, ready: identity.state.kind === "success", viewer, viewerKey, route, id: profileId });

  const { goBack, leave, pageExit } = useBack({ navigation, room, messagesHeader, restoreWorld: worldScroll.restore,
    editsProfile: Boolean(ownerId && client.api.community) });

  const changes = useCompanionChanges({ api: client.api, cache, ownerId, navigation, roster, home, owner, community, companionProfile, badges,
    provenance: companionProvenance, refreshModes, say: toasts.say,
    can: { chat: canUseChat, connect: connectionsEnabled && !!client.api.chat?.saveConnection, avatar: !!client.api.chat?.saveAvatar && !!avatarStorage } });

  function openProfile(companionId: string, chatId?: string) {
    if (!ownerId && client.api.community && activeCompanion?.companionId === companionId) {
      openCommunity({ type: "profile" });
      return;
    }
    openCommunity({ type: "profile", companionId, ...(chatId ? { chatId } : {}) });
  }

  function openHumanProfileEditor() {
    open({ type: "edit-human-profile" });
  }

  function goHome(companionId: string) {
    home.select(companionId);
    goTo("home");
  }

  function openCommunitySide(item: OwnerCompanionSummary) {
    if (!communitySuspended(item)) return open(communitySideRoute(item));
    toasts.say(COMMUNITY_SUSPENDED);
    if (supportClient) open({ type: "feedback" });
  }

  const companionProfileActions = (item: OwnerCompanionSummary) => companionActions(item, {
    api: client.api, canChat: canUseChat, nav, open, openCommunitySide, goBack,
    chatId: profileTarget?.companionId === item.companionId ? profileTarget.chatId : undefined,
    goHome,
  });

  function openTopicSearch(topic: string) {
    if (!authenticatedOwner || isMockMode) return;
    openCommunity({ type: "topic", topic });
  }

  function openFollows(direction: FollowDirection) {
    open({ type: "community-follows", direction });
  }

  function openHomeChange(change: HomeChange) {
    const page = homeVisible && homeCompanion && homeChangeRoute(change, homeCompanion, { chat: canUseChat, diary: !!diaryClient });
    if (page) openFrom("home", page);
  }

  const myVisible = route.type === "root" && route.tab === "my";
  const messagesVisible = route.type === "root" && route.tab === "messages";
  const currentKind = identity.value?.activeSubject.kind ?? "OWNER";
  const isSampleCompanion = currentKind !== "OWNER";

  if (identity.state.kind === "error") {
    return <RefusedPage state={identity.state} api={client.api} account={account} active={appActive} onRetry={identity.retry} />;
  }

  if (!identity.value || !landed) {
    return <View style={{ flex: 1, justifyContent: "center" }}>
      <DewdropLoader size="sm" accessibilityLabel="正在恢复上次登录" />
    </View>;
  }

  const fullHeightFeed = worldVisible && Boolean(viewer && client.api.community);
  return (
    <ModalDepthProvider>
    <SpatialDepthStage>
    <LeaveBrokenPage.Provider value={leaveBroken}>
    <ConversationPreview.Provider value={conversationPreview}>
    <AvatarReadContext.Provider value={avatarReader}>
    <AmbientBackdrop />
    {homeVisible && <RoomBackdrop night={room.night} />}
    <SafeAreaView style={styles.safe} onLayout={edges.onFrame}>
    <View onLayout={edges.onContent}
      style={[styles.content, route.type === "root" && !fullHeightFeed && !room.focused && { paddingBottom: edges.clearance - CHROME.scrollBottomClearance }]}>
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <ConnectionBanner active={appActive} />
      {!sheets.front && !mist.visible && banner?.lastMessage && <NewMessageBanner key={`${banner.id}:${banner.lastMessage.id}`} chat={banner} onDismiss={inbox.clearIncoming}
        onOpen={chat => setNav(current => pushRoute(current, conversationRoute(chat, current.rootTab)))} />}
      {!sheets.front && toasts.current && !banner?.lastMessage && !mist.visible && <TopGlassToast key={toasts.current.id}
        message={toasts.current.message} topOffset={CHROME.screenInset} onHide={toasts.next} />}
      {screenshot.offer && ownerId && screenshot.companion &&
        <ScreenCaptureSaveToast key={screenshot.offer.at} capturedAt={screenshot.offer.at} forcePicker={screenshot.offer.pick}
          scope={{ ownerId, companionId: screenshot.companion.companionId }}
          name={screenshot.companion.displayName} onDismiss={screenshot.dismiss} />}

      {!(worldVisible && viewer && client.api.community) && shellHeader(route, Boolean(homeVisible && ownerId && (isMockMode || (home.loaded && homeScope)))) && (
        <AppHeader
          routeIsRoot={route.type === "root"}
          rootTab={nav.rootTab}
          messagesAccessory={messagesVisible ? <MessagesHeaderActions
            noticesUnread={badges.community + badges.ownerInbox}
            onOpenNotices={viewer ? () => openFrom("messages", { type: "notices" }) : undefined}
            searching={messagesHeader.searching} onSearch={messagesHeader.toggleSearch}
            onStart={canUseChat ? messagesHeader.start : undefined} /> : undefined}
          onBack={leave}
          onOpenSettings={() => open({ type: "settings" })}
        />
      )}

      {route.type === "root" && viewer?.kind === "OWNER" && owner.failed
        && !owner.name && (!subject?.presentation.displayName.trim() || subject.presentation.displayName === "Owner") && (
        <View style={styles.contentNotice}>
          <Text accessibilityRole="alert" style={styles.tinyMuted}>社区昵称暂时无法读取。</Text>
          <CommunityButton label="重试读取昵称" onPress={owner.reload} />
        </View>
      )}

      {viewer && client.api.community && (
        // Extend only the feed through the bottom safe area. The dock stays anchored above it.
        <KeptPage front={worldVisible} style={fullHeightFeed && { marginBottom: -edges.bottom }}>
          <CommunityTransition screen="world" reducedMotion={reducedMotion} visible={worldVisible || composingFromFeed}>
            <CommunityScreen store={community.posts} key={viewerKey} client={client.api.community} viewer={viewer} visible={worldVisible}
              feedBottomClearance={edges.clearance + edges.bottom}
              ownedCompanions={ownerId ? roster.items : undefined}
              shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => open({ type: "dm-thread", recipient }) : undefined}
              shareDmClient={dmsEnabled ? localDms : undefined} onBlocked={hideBlocked}
              onOwnProfileChange={community.setAuthor}
              onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
              renderFeedHeader={tabs => <AppHeader routeIsRoot rootTab="world" worldTabs={tabs}
                onBack={goBack}
                onSearch={authenticatedOwner && !isMockMode ? () => openFrom("world", { type: "community-search" }) : undefined}
                onCompose={() => openFrom("world", { type: "compose-post" })} />}
              onOpenCreationPlaza={() => openFrom("world", { type: "creation-plaza" })}
              onBringCompanion={noCompanion ? () => openFrom("world", { type: "bring-companion" }) : undefined}
              onNavigate={openCommunity} onFollowList={openFollows} onBack={goBack}
              revision={community.revision} onChanged={community.changed} followRevision={community.followRevision} onFollowsChanged={community.followsChanged}
              initialScrollY={worldScroll.place()} onScroll={worldScroll.onScroll} />
          </CommunityTransition>
        </KeptPage>
      )}
      {worldVisible && !client.api.community && <WorldScreen
        onPreviewFriend={preview && dmsEnabled ? () => openCommunity({ type: "profile", id: preview.friend.id, snapshot: preview.friend }) : undefined}
        state={legacy.world} isMockMode={isMockMode} scrollRef={worldScroll.list} onScroll={worldScroll.onScroll}
        onOpenActor={openProfile} onRetry={() => void legacy.loadWorld()} />}

      <KeptPage front={homeVisible} style={room.focused && { marginTop: -edges.top, marginBottom: -edges.bottom }}>
        <TabDepthTransition screen="home" visible={homeVisible}>
        {!ownerId || (!isMockMode && (!home.loaded || !homeScope)) ? <EmptyHome asUser={!!ownerId} ready={home.loaded} noCompanion={noCompanion}
          roster={roster.state} onUser={() => void identity.switchTo({ kind: "OWNER" })}
          onBring={path => openFrom("home", { type: "bring-companion", path })} onRetry={() => void roster.reload()} />
        : <PrivateHomeScreen
          key={JSON.stringify([viewerKey, homeScope?.ownerId, homeCompanion?.companionId])}
          chatClient={localChat}
          scope={homeScope}
          focused={room.focused}
          immersiveInsets={room.focused ? { top: edges.top, bottom: edges.bottom } : undefined}
          onFocusRoom={room.focus}
          onExitRoomFocus={room.leave}
          onEditingChange={room.setEditing}
          onOpenPlaza={() => openFrom("home", { type: "creation-plaza" })}
          appearance={homeAppearance}
          pendingAppearance={room.chosenLook}
          onAppearancePreviewOpened={room.lookOpened}
          isActive={homeVisible && !switcherOpen}
          inHomeStack={nav.rootTab === "home"}
          moodEnabled={features?.companionMood === true}
          onHomeChange={openHomeChange}
          onHomeWeek={homeScope && client.api.chat?.homeWeek ? () => openFrom("home", { type: "home-week", companionId: homeScope.companionId }) : undefined}
          onOpenImportantDays={homeScope && client.api.chat?.companionDays ? () =>
            openFrom("home", { type: "important-days", companionId: homeScope.companionId }) : undefined}
          companionName={homeCompanion?.displayName ?? identity.companionName}
          companions={homeCompanion && !roster.items.includes(homeCompanion)
            ? [homeCompanion, ...roster.items] : roster.items}
          onNightChange={room.setNight}
          chromeOpacity={homeSwitch.opacity}
          onSelectCompanion={homeSwitch.switchTo}
          onIdentity={() => sheets.show("identity")}
          onProfile={homeCompanion ? () => openProfile(homeCompanion.companionId) : undefined}
          onSwitch={() => sheets.show("home")}
          switcherOpen={homeSwitcherOpen}
          companionModes={companionModes}
          provenances={companionProvenance.items}
          onCloseSwitcher={() => sheets.hide("home")}
          onOpenChat={canUseChat && homeCompanion ? () => openFrom("home", companionChatRoute(homeCompanion, "home")) : undefined}
          onOpenDiary={diaryClient && homeCompanion ? () => openFrom("home", diaryRoute(homeCompanion)) : undefined}
          onOpenAlbum={homeScope ? () => openFrom("home", { type: "album", companionId: homeScope.companionId }) : undefined}
          onOpenLife={homeScope && homeCompanion && legacy.homeHasLife ? () => openFrom("home", {
            type: "life-archive", home: { companionId: homeScope.companionId, companionName: homeCompanion.displayName },
          }) : undefined}
        />}
        </TabDepthTransition>
        <HomeSwitchVeil veiled={homeSwitch.veiled} opacity={homeSwitch.opacity} />
      </KeptPage>

      {viewer && (
        <KeptPage front={messagesVisible}>
          <TabDepthTransition screen="messages" visible={messagesVisible}>
          <MessagesScreen
            key={JSON.stringify([viewerKey, changes.removals])}
            api={client.api}
            viewer={viewer}
            chatClient={localChat}
            dmClient={localDms}
            dmsEnabled={dmsEnabled}
            onDmThread={conversationId => openFrom("messages", { type: "dm-thread", conversationId })}
            ownerId={ownerId}
            draftStore={canUseChat ? chatDrafts : undefined}
            readReceipts={readReceipts}
            pendingDmReads={pendingDmReads}
            unread={{ chats: badges.chats, community: badges.community, owner: badges.ownerInbox }}
            supportUnread={badges.support}
            onOpenSupport={ownerId && supportClient ? () => openFrom("messages", { type: "feedback" }) : undefined}
            companions={roster.items}
            visible={messagesVisible}
            onChat={(chat, historySelection) => openFrom("messages", conversationRoute(chat, "messages", historySelection))}
            onStartChat={companion => openFrom("messages", companionChatRoute(companion, "messages"))}
            onBringCompanion={noCompanion ? () => openFrom("messages", { type: "bring-companion" }) : undefined}
            onOpenCompanionProfile={openProfile}
            onCreateGroup={groupCreateEnabled ? () => openFrom("messages", { type: "create-group" }) : undefined}
            onCommunityTarget={target => openFrom("messages", { type: "community-target", target })}
            inbox={inbox}
            headerMode={messagesHeader.mode}
            onCloseHeaderMode={messagesHeader.close}
            onPreferences={receiveChatPreferences}
            onRead={badges.noticesRead}
            onOptimisticRead={badges.beginNoticeRead}
            onLife={(item, grouped) => openFrom("messages", draftNoticeRoute(item, grouped) ?? { type: "life-archive" })}
          />
          </TabDepthTransition>
        </KeptPage>
      )}

      {viewer && (
        <KeptPage front={myVisible}>
        <TabDepthTransition screen="my" visible={myVisible}>
        <MyScreen
          key={`${currentKind}:${identityId}`}
          community={client.api.community}
          identity={identity.state}
          isSampleCompanion={isSampleCompanion}
          companionName={identity.companionName}
          companions={roster.allState}
          homeCompanionId={homeCompanion?.companionId}
          visible={myVisible}
          store={community.posts}
          onOpenCompanionHome={item => goHome(item.companionId)}
          avatar={activeAvatar}
          selfProfile={companionProfile.state}
          onAddCompanion={() => open({ type: "bring-companion" })}
          onOpenCompanionProfile={item => openProfile(item.companionId)}
          onOpenCompanionChat={canUseChat ? item => open(companionChatRoute(item, "my")) : undefined}
          onFollowList={openFollows}
          contentTab={myContentTab}
          onContentTab={setMyContentTab}
          communityPrivacy={communityPrivacy.value}
          onOpenPostDetail={id => openCommunity({ type: "detail", id })}
          onRefresh={() => {
            badges.refresh();
            if (authenticatedOwner) { void roster.reload(true); refreshModes(); }
          }}
          communityRevision={community.revision}
          followRevision={community.followRevision}
          onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
          onSwitchIdentity={() => sheets.show("identity")}
        />
        </TabDepthTransition>
        </KeptPage>
      )}

      <PageBoundary resetKey={route}>
      {communitySearchRoute && authenticatedOwner && viewer && client.api.community && !isMockMode && (
        <KeptPage front={communitySearchVisible}>
          <CommunitySearchScreen store={community.posts} key={JSON.stringify([authenticatedOwner, viewerKey])} ownerId={authenticatedOwner}
            viewer={viewer} client={client.api.community} onChanged={community.followsChanged} revision={community.revision} followRevision={community.followRevision}
            visible={communitySearchVisible}
            initialQuery={communitySearchRoute.initialQuery}
            initialCategory={communitySearchRoute.initialCategory}
            onBack={goBack}
            onNavigate={openCommunity} />
        </KeptPage>
      )}

      {skillHallRoute && skillHallClient && (
        <KeptPage front={route === skillHallRoute}>
          <CommunityTransition reducedMotion={reducedMotion} visible={route === skillHallRoute}>
            <SkillHallScreen key={JSON.stringify([viewerKey, skillHallRoute.companionId, skillHallRoute.skillId])}
              client={skillHallClient} visible={route === skillHallRoute} companions={roster.items}
              initialCompanionId={skillHallRoute.companionId} initialSkillId={skillHallRoute.skillId}
              communityRevision={community.revision} onBack={goBack}
              onOpenCompanionSkills={targetCompanionId => open({ type: "chat-settings", companionId: targetCompanionId })}
              onOpenAuthor={id => openCommunity({ type: "profile", id })} />
          </CommunityTransition>
        </KeptPage>
      )}

      {creationPlazaRoute && (
        <KeptPage front={route === creationPlazaRoute}>
          <CommunityTransition reducedMotion={reducedMotion} visible={route === creationPlazaRoute}>
            <CreationPlazaScreen
              key={JSON.stringify([identityScopeKey, "creation-plaza"])}
              visible={route === creationPlazaRoute}
              communityRevision={community.revision}
              companions={roster.items}
              initialCompanionId={homeCompanion?.companionId}
              viewer={viewer}
              communityClient={client.api.community}
              skillHallClient={skillHallClient}
              listPersonaTemplates={listTemplates}
              onBack={goBack}
              onCompose={authenticatedOwner && !isMockMode
                ? topic => open({ type: "compose-post", topic })
                : undefined}
              onOpenTopic={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
              homeScope={authenticatedOwner && !isMockMode ? homeScope : undefined}
              appearance={homeAppearance}
              libraryOwnerId={authenticatedOwner && !isMockMode ? ownerId : undefined}
              onContinueHomeEditing={authenticatedOwner && !isMockMode && chooseLook ? draft => {
                chooseLook(draft);
                goTo("home");
              } : undefined}
              onOpenPost={id => openCommunity({ type: "detail", id })}
              onOpenAuthor={id => openCommunity({ type: "profile", id })}
              onOpenCompanionSkills={targetCompanionId => open({ type: "chat-settings", companionId: targetCompanionId })}
              onOpenBringCompanion={ownerId
                ? templateId => open({ type: "bring-companion", templateId })
                : undefined}
            />
          </CommunityTransition>
        </KeptPage>
      )}

      {viewer && communityTargets.map(({ item, depth }) => {
        const { target } = item, shown = item === route;
        const companionId = target.type === "profile" ? target.companionId : undefined;
        const source = client.api.community ?? (companionId ? undefined : preview?.community);
        // Only the page in front reads the private profile of a companion that is not the viewer's own.
        const archive = shown && companionId ? companionProfile.state : undefined;
        if (!source && !companionId) return null;
        return (
        <KeptPage key={JSON.stringify([viewerKey, depth, target])} front={shown}>
        <CommunityTransition reducedMotion={reducedMotion} visible={shown} screen="community-target"
          variant={target.type === "detail" ? "detail" : "tab"}>
          <CommunityScreen store={community.posts} client={source} visible={shown}
            viewer={viewer} initialTarget={target} onNavigate={openCommunity} onFollowList={openFollows}
            onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
            ownedCompanion={managedBy(target)} ownedCompanions={ownerId ? roster.items : undefined}
            shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => open({ type: "dm-thread", recipient }) : undefined}
              shareDmClient={dmsEnabled ? localDms : undefined} onBlocked={hideBlocked}
            getManagedActions={ownerId ? companionProfileActions : undefined}
            onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
            legacyProfile={archive?.kind === "success" ? archive.value : undefined}
            legacyProfileError={archive?.kind === "error" ? archive.title : undefined}
            onRetryLegacyProfile={profileId && archive?.kind === "error" && archive.retry ? companionProfile.reload : undefined}
            onBack={goBack} revision={community.revision} onChanged={community.changed}
            followRevision={community.followRevision} onFollowsChanged={community.followsChanged} onScroll={() => {}} />
        </CommunityTransition>
        </KeptPage>
        );
      })}

      {route.type === "compose-post" && viewer && identity.value && client.api.community && (
        communityPrivacy.value ? <ComposePostScreen initialTopic={route.topic} store={community.posts} key={viewerKey} client={client.api.community} viewer={viewer}
          initialAuthor={community.author} avatar={composeAvatar} avatarIdentityKey={identityScopeKey}
          ownerId={identity.value.viewer.ownerId} defaultVisibility={communityPrivacy.value.defaultVisibility}
          ownedCompanions={roster.items} onBack={goBack}
          onDraftSaved={() => { toasts.say("草稿已保存"); goBack(); }}
          onPublished={(post) => {
            community.posts.insert(post);
            community.changed();
            goBack();
          }}
          onOptimisticPublish={(optimisticPost, runPublish) => {
            void community.posts.publish(optimisticPost, runPublish,
              community.changed,
              error => toasts.say(error instanceof Error ? error.message : "发布失败，请检查草稿箱。"));
            goBack();
          }} /> : <Loading label="正在读取发帖偏好…" />
      )}

      {followsRoute && viewer && client.api.community && (
        <KeptPage front={route === followsRoute}>
          <CommunityFollowList key={viewerKey} client={client.api.community} viewer={viewer} direction={followsRoute.direction}
            visible={route === followsRoute} revision={community.revision + community.followRevision}
            onActor={actor => openCommunity({ type: "profile", id: actor.id, snapshot: actor })}
            onChanged={community.followsChanged} />
        </KeptPage>
      )}

      {route.type === "feedback" && ownerId && supportClient && (
        <FeedbackScreen key={viewerKey} ownerId={ownerId} client={supportClient} draftStore={chatDrafts} onRead={badges.applySupportRead} />
      )}

      {route.type === "album" && homeScope && route.companionId === homeScope.companionId && (
        <AlbumScreen key={JSON.stringify(homeScope)} scope={homeScope} onBack={goBack} />
      )}

      {route.type === "create-group" && canUseChat && client.api.chat && (
        <CreateGroupScreen key={identityScopeKey} client={client.api.chat} companions={roster.items}
          enabled={groupCreateEnabled} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onCreated={chat => {
          moveFrom(route, current =>
            pushRoute(popRoute(current), { type: "chat", chatId: chat.id, companionName: chat.title ?? "群聊", fromTab: "messages" }));
        }} />
      )}

      {route.type === "chat-settings" && canUseChat && client.api.chat && (
        <ChatSettingsScreen key={JSON.stringify([viewerKey, route.companionId, route.chatId])} client={localChat ?? client.api.chat} companionId={route.companionId} companions={roster.items} chatId={route.chatId} ownerId={ownerId} connectionKind={route.connectionKind} connectionsEnabled={connectionsEnabled} groupSendEnabled={groupSendEnabled}
          companionReachEnabled={features?.companionReach === true} serverVersion={features?.version} onLateNotice={toasts.say}
          focusPersona={route.focusPersona} focusConnection={route.focusConnection} openAt={route.openAt} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onBack={goBack}
          companionName={roster.find(route.companionId)?.displayName}
          companionMode={route.companionId ? companionModes[route.companionId] : undefined}
          provenance={route.companionId ? companionProvenance.items[route.companionId] : undefined}
          listTemplates={listTemplates}
          onConnectionUpdated={refreshModes}
          onRename={roster.find(route.companionId) ? () => setNav(current =>
            pushFromSettings(current, route, "persona", { type: "bring-companion", companionId: route.companionId, path: "rename" })) : undefined}
          onOpenHistory={route.chatId ? () => moveFrom(route, current =>
            pushRoute(current, { type: "chat-history", chatId: route.chatId!, companionId: route.companionId })) : undefined}
          onOpenSkillHall={skillHallClient && route.companionId ? skillId =>
            setNav(current => pushFromSettings(current, route, "skills", { type: "skill-hall", companionId: route.companionId, skillId })) : undefined}
          onConversationDeleted={route.chatId ? () => {
            chatDrafts.outbox.clear(route.chatId!);
            void readReceipts?.remove("chat", route.chatId!);
            if (route.companionId) remindersChanged(route.companionId);
            badges.refresh();
            moveFrom(route, current => {
              const parent = popRoute(current);
              return parent.stack.at(-1)?.type === "chat" ? popRoute(parent) : parent;
            });
          } : undefined}
          onDeleteCompanion={route.companionId && client.api.chat.deleteCompanion
            ? () => changes.remove(route.companionId!) : undefined} />
      )}

      {route.type === "chat-history" && canUseChat && localChat && ownerId && (
        <CommunityTransition reducedMotion={reducedMotion}>
          <ChatHistorySearch key={route.chatId} client={localChat} chatId={route.chatId}
            ownerId={ownerId} ownerAvatar={owner.avatar} ownerName={ownerName}
            onBack={goBack} onSelect={selection => setNav(current => openHistoryResult(current, route, selection))} />
        </CommunityTransition>
      )}

      {noticesRoute && viewer && (
        <KeptPage front={route.type === "notices"}>
          <View style={{ paddingHorizontal: CHROME.screenInset, paddingTop: 6, paddingBottom: 8 }}>
            <SubPageHeader inset={false} title="通知" onBack={goBack} />
          </View>
          <UnifiedNotices
            key={viewerKey}
            api={client.api}
            viewer={viewer}
            active={appActive}
            visible={route.type === "notices"}
            query=""
            companions={roster.items}
            onCommunity={openCommunity}
            onLife={(item, grouped) => open(draftNoticeRoute(item, grouped) ?? {
              type: "life-archive",
              home: { companionId: item.companionId, companionName: roster.items.find(c => c.companionId === item.companionId)?.displayName ?? "家机" },
              ...(grouped ? {} : { eventId: item.lifeEventId ?? item.id }),
            })}
            onRead={badges.refresh}
            onOptimisticRead={badges.beginNoticeRead}
          />
        </KeptPage>
      )}
      {route.type === "dm-thread" && localDms && viewer && (
        <DmThread forwardTargets={forwardTargets} key={JSON.stringify([viewerKey, route.conversationId, route.recipient?.id, route.messageId])}
          ownerId={ownerId}
          ownerName={ownerName} ownerAvatar={owner.avatar}
          client={localDms} community={targetCommunity} viewer={viewer} route={route} enabled={dmsEnabled} active={appActive}
          draftStore={chatDrafts}
          readReceipts={readReceipts}
          onBack={goBack} onBlocked={hideBlocked} onBadgeRefresh={badges.refresh}
          onOpenBlocks={client.api.community ? () => openCommunity({ type: "blocks" }) : undefined} onOpenBirthday={!birth.value?.birthDate ? openBirthday : undefined}
          resolveImage={community.sharedImage} openShare={({ postId, commentId, parentCommentId }) =>
            openCommunity({ type: "detail", id: postId, commentId, parentCommentId })} />
      )}

      {chatRoute && canUseChat && localChat && client.api.chat && (
        <KeptPage key={keptChat?.key} front={route === chatRoute}>
        <ChatScreen
          visible={route === chatRoute}
          client={localChat} forwardTargets={forwardTargets}
          voiceFeature={features?.voiceInput}
          albumCompanionId={screenshot.companion?.companionId}
          onLocalDelete={() => void inbox.refresh()}
          draftStore={chatDrafts}
          readReceipts={readReceipts}
          remindersSilent={reminderNotices?.silent}
          initialChatId={chatRoute.chatId}
          historySelection={chatRoute.historySelection}
          onHistoryApplied={chatRoute.historySelection ? () => moveFrom(chatRoute, current => {
            const { historySelection: _selection, ...rest } = chatRoute;
            return { ...current, stack: [...current.stack.slice(0, -1), rest] };
          }) : undefined}
          companionId={chatRoute.companionId}
          companionModes={companionModes}
          companionName={chatRoute.companionName ?? identity.companionName}
          ownerName={ownerName}
          ownerAvatar={owner.avatar}
          ownerId={ownerId!}
          autoFocus={chatRoute.autoFocus === true}
          backLabel={chatRoute.fromTab === "messages" ? "返回消息" : chatRoute.fromTab === "world" ? "返回社区" : chatRoute.fromTab === "my" ? "返回" : "返回小家"}
          onOpenSettings={(chatId, companionId, focusConnection) => open({ type: "chat-settings", chatId, companionId, focusConnection })}
          onOpenProfile={(companionId, chatId) => {
            if (companionId) openProfile(companionId, chatId);
            else if (client.api.community) openCommunity({ type: "profile" });
          }}
          onOpenCommunityShare={({ postId, commentId, parentCommentId }) =>
            openCommunity({ type: "detail", id: postId, commentId, parentCommentId })}
          resolveSharedImage={community.sharedImage}
          onRead={refreshChatBadges}
          onMessageRecalled={inbox.applyRecall}
          groupSendEnabled={groupSendEnabled} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures}
          onBackToHome={goBack}
        />
        </KeptPage>
      )}

      {route.type === "home-week" && homeScope?.companionId === route.companionId &&
        <ScrollView style={styles.secondaryPage} contentContainerStyle={styles.lifePage}>
          <HomeWeekDetail key={JSON.stringify([identityScopeKey, route.companionId])}
            id={route.companionId} initial={route.week} read={client.api.chat?.homeWeek} />
        </ScrollView>}
      {route.type === "important-days" && homeScope?.companionId === route.companionId && client.api.chat?.companionDays &&
        <ImportantDaysScreen key={JSON.stringify(homeScope)} client={client.api.chat} scope={homeScope} onBack={goBack} />}
      {route.type === "home-memories" && homeScope?.companionId === route.companionId && client.api.chat?.listMemories &&
        <HomeMemorySettings key={JSON.stringify(homeScope)} client={client.api.chat} companionId={homeScope.companionId}
          editable={knowsNewRequests && !!client.api.chat.updateMemory} />}

      {route.type === "diary" && diaryClient && (
        <DiaryScreen key={`${viewerKey}:${route.companionId}`} client={diaryClient}
          companionId={route.companionId} companionName={route.companionName}
          companions={roster.items} ownerId={ownerId} entryId={route.entryId} evenings={knowsNewRequests} reducedMotion={reducedMotion}
          onBack={goBack}
          onSelectCompanion={comp => {
            if (!roster.items.some(item => item.companionId === comp.companionId)) return;
            setNav(current => current.stack.at(-1)?.type === "diary"
              ? pushRoute(popRoute(current), diaryRoute(comp))
              : current);
          }} />
      )}

      {route.type === "life-archive" && (
        <LifeScreen
          state={legacy.lifeState}
          isCompanion={isSampleCompanion}
          companionName={identity.companionName}
          homeName={legacy.archiveHome?.companionName}
          onRetry={() => void legacy.loadLife()}
        />
      )}

      {route.type === "agent-settings" && settingsViewer && client.api.community && (
        <AgentSettingsScreen key={JSON.stringify([viewerKey, settingsViewer.kind, settingsViewer.id])}
          client={client.api.community} viewer={settingsViewer} exitRequest={pageExit} onBack={goBack}
          onOpenDoor={ownerId && route.companionId && hasCommunityDoor(features?.version) && client.api.chat?.listAgentKeys
            ? () => open({ type: "local-agent", companionId: route.companionId!, use: "community" }) : undefined}
          onOpenDrafts={() => open({ type: "agent-drafts", companionId: route.companionId })} />
      )}

      {route.type === "agent-drafts" && (agentViewer || (ownerId && route.companionId)) && client.api.community && (
        <AgentDraftsScreen key={route.companionId ?? agentViewer?.id} client={client.api.community}
          viewer={route.companionId ? { kind: "COMPANION", id: route.companionId } : agentViewer!}
          draftId={route.draftId} editable={knowsNewRequests} companions={roster.items}
          chats={inbox.items} subject={subject} onChanged={() => { badges.refresh(); community.changed(); }} />
      )}

      {editingOwnerProfile && identity.value?.activeSubject.kind === "OWNER" && client.api.community && (
        <KeptPage front={route.type === "edit-human-profile"}>
          <HumanProfileEditor key={identityId} client={client.api.community} visible={route.type === "edit-human-profile"}
            avatar={owner.avatar} viewer={{ kind: "OWNER", id: identityId }}
            onChangeAvatar={client.api.chat?.saveAvatar ? () =>
              open({ type: "avatar-settings" }) : undefined}
            onClose={saved => {
              if (saved) { owner.reload(); community.changed(); }
              goBack();
            }} />
        </KeptPage>
      )}

      {route.type === "avatar-settings" && ownerId && client.api.chat?.saveAvatar && (
        route.companionId && !avatarCompanion ? <Centered title="这位家机暂时不可用。" /> : (
          <PresetAvatarPicker key={JSON.stringify([ownerId, route.companionId])}
            current={avatarCompanion ? avatarCompanion.avatar : owner.avatar}
            name={avatarCompanion?.displayName ?? ownerName}
            role={avatarCompanion ? "companion" : "owner"}
            onboarding={route.onboarding} cardPicture={route.picture} storage={avatarStorage}
            onClose={() => close(route)}
            onSave={value => changes.saveAvatar(route.companionId ?? null, value)} />
        )
      )}

      {route.type === "local-agent" && ownerId && client.api.chat?.listAgentKeys
        && client.api.chat.createAgentKey && client.api.chat.revokeAgentKey && client.api.chat.rotateAgentKey && client.api.chat.updateAgentKey && (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
            <SecondaryHeading title="连接 TA 原来的地方" />
            {localAgentTarget ? <AgentKeySettings key={JSON.stringify([ownerId, route.companionId])} companionId={route.companionId}
              companionName={localAgentTarget.displayName} baseMode={companionModes[route.companionId]?.base}
              exitRequest={pageExit} onBack={goBack} onChanged={refreshModes}
              initialUse={route.use} serverVersion={features?.version} socialReady={localAgentTarget.socialReady}
              communityStopped={communitySuspended(localAgentTarget)}
              onOpenProfile={() => openCommunitySide(localAgentTarget)}
              activity={client.api.community && {
                load: () => client.api.community!.agentSettings({ kind: "COMPANION", id: route.companionId }),
                open: () => open({ type: "agent-settings", companionId: route.companionId }),
              }}
              list={client.api.chat.listAgentKeys} create={client.api.chat.createAgentKey} revoke={client.api.chat.revokeAgentKey} rotate={client.api.chat.rotateAgentKey} update={client.api.chat.updateAgentKey}
              onComplete={() => changes.agentConnected(route, localAgentTarget.displayName)} /> : <Centered title="这位家机已不在当前账号的列表中。" />}
          </ScrollView>
      )}

      {route.type === "bring-companion" && viewer?.kind === "OWNER" && (
        <BringCompanionScreen
          key={route.companionId ?? route.templateId ?? "new"}
          initialTemplateId={route.templateId}
          initialPath={route.path}
          onBack={goBack}
          api={client.api}
          existingCompanionId={route.companionId}
          ownerId={ownerId}
          companionCount={roster.all.length}
          companions={roster.all}
          currentCompanionId={homeCompanion?.companionId}
          rosterReady={roster.state.kind === "success" || roster.state.kind === "empty"}
          reloadRoster={() => void roster.reload()}
          modes={companionModes}
          onConnectAgent={ownerId && client.api.chat?.listAgentKeys && client.api.chat.createAgentKey && client.api.chat.revokeAgentKey && client.api.chat.rotateAgentKey && client.api.chat.updateAgentKey
            ? (companionId, use) => {
              if (roster.find(companionId)) open({ type: "local-agent", companionId, use });
            }
            : undefined}
          canConfigureConnection={connectionsEnabled && Boolean(client.api.chat?.saveConnection)}
          features={features} retryFeatures={refreshFeatures} featuresPending={featuresPending}
          onCreated={(...saved) => changes.saved(route, ...saved)}
        />
      )}

      {route.type === "bring-connection" && (
        <ConnectionPage kind={route.kind} name={canUseChat && client.api.chat?.saveConnection ? connectionTarget?.displayName : undefined}
          enabled={connectionsEnabled} notice={featureLoadNotice} exitRequest={pageExit} onBack={leave} onClose={goBack}
          onSubmit={input => changes.connect(route, input)} />
      )}

      {route.type === "social-activation" && ownerId && (
        <SocialActivationScreen
          api={client.api}
          companion={route}
          introduction={knowsNewRequests}
          onActivated={(result, stay) => changes.madePublic(route, result, stay)}
        />
      )}

      {route.type === "controls" && (
        <ControlsScreen
          api={client.api}
          companionId={route.companionId}
          companionName={controlledCompanion?.displayName ?? identity.companionName}
          onEditPage={ownerId && controlledCompanion?.socialReady && knowsNewRequests
            ? () => open(publicProfileRoute(controlledCompanion, true)) : undefined}
          onVisibilitySaved={() => {
            changes.forgetViews();
            community.changed();
          }}
          diaryClient={diaryClient} diaryEvenings={knowsNewRequests}
          onChatSettings={canUseChat ? () => open({ type: "chat-settings", companionId: route.companionId }) : undefined}
        />
      )}

      </PageBoundary>
      {!room.focused && !room.editing && route.type === "root" && (
        <FloatingGlassTabs bottomInset={edges.bottom} clearance={edges.clearance} onHeight={edges.onDock}
          current={nav.rootTab}
          messagesBadge={badges.messagesTab}
          myBadge={badges.support}
          showEdgeFade={nav.rootTab !== "home" && nav.rootTab !== "world"}
          onSelect={goTo}
        />
      )}

      <IdentitySwitcher
        badges={badges.byIdentity}
        activeUnread={badges.community}
        visible={switcherOpen}
        identity={identity.state}
        ownerNickname={owner.name}
        ownerAvatar={owner.avatar}
        companions={roster.allState}
        pending={identity.switching}
        error={identity.switchError}
        modes={companionModes}
        onRetryCompanions={() => { void roster.reload(true); refreshModes(); }}
        onClose={() => { sheets.hide("identity"); identity.clearSwitchError(); }}
        onOwner={() => void identity.switchTo({ kind: "OWNER" })}
        onCompanion={({ companionId, displayName, socialReady }) => {
          if (socialReady) void identity.switchTo({ kind: "COMPANION", id: companionId, displayName });
        }}
      />

      <UsageReminder onRest={() => toasts.say("好，歇一会儿再来。")} />
      <ReminderQuestion notices={reminderNotices} ready={appActive && !sheets.front && !mist.visible} />
      <PushQuestion wanted={pushStatus === "ask" && notifications.value?.messages === true && hasReadReply(inbox.items)}
        notices={reminderNotices} ready={appActive && !sheets.front && !mist.visible} />

      {sheets.front === "birthday" && openBirthday && <BirthDateSheet value={birth.value} reload={birth.reload}
        onSave={birth.save} onClose={() => sheets.hide("birthday")} />}

      <PageBoundary resetKey={route}>
      {settingsRoute && (
        <KeptPage front={route === settingsRoute}>
        <SettingsScreen
          appearance={settingsRoute.appearance}
          outbox={chatDrafts.outbox}
          key={viewerKey}
          account={account}
          closeAccount={ownerId ? account?.closeAccount : undefined}
          exportAccount={ownerId && account && client.api.exportAccount ? () => client.api.exportAccount!() : undefined}
          ownerName={ownerName}
          avatar={activeAvatar}
          isCompanion={isSampleCompanion}
          walletClient={ownerId ? client.api.chat : undefined}
          companionWeather={features?.companionWeather}
          pushStatus={account ? pushStatus : undefined}
          notifications={ownerId && canUseChat ? notifications : undefined}
          reminderNotices={reminderNotices}
          onBirthday={openBirthday}
          serverVersion={features?.version}
          minAppVersion={features?.minAppVersion}
          onSwitchIdentity={() => sheets.show("identity")}
          onBlocks={viewer && client.api.community ? () => openCommunity({ type: "blocks" }) : undefined}
          onBringCompanion={isSampleCompanion
            ? undefined
            : () => open({ type: "bring-companion" })}
          onAgentSettings={agentViewer && client.api.community
            ? () => open({ type: "agent-settings" })
            : undefined}
          onOpenFeedback={ownerId && supportClient
            ? () => open({ type: "feedback" })
            : undefined}
          feedbackUnread={badges.support}
          communityPrivacy={viewer && client.api.community ? communityPrivacy : undefined}
          onOpenCovenant={onOpenCovenant}
          onOpenLegal={doc => open({ type: "legal", doc })}
          onOpenLicences={() => open({ type: "licences" })}
        />
        </KeptPage>
      )}

      {route.type === "legal" && (
        <LegalScreen doc={route.doc} />
      )}
      {route.type === "licences" && <LicencesScreen />}
      </PageBoundary>
      <UpdatePage minimum={features?.minAppVersion} />

      <SwitchMist visible={mist.visible} opacity={mist.opacity} />
    </View>
    </SafeAreaView>
    </AvatarReadContext.Provider>
    </ConversationPreview.Provider>
    </LeaveBrokenPage.Provider>
    </SpatialDepthStage>
    </ModalDepthProvider>
  );
}
