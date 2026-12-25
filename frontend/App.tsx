import "./src/errors/global-handlers";
import "./src/state/web-back";
import { cachedPhotoStorage } from "./src/chat/photoStorage";
import { AgeAccessScreen } from "./src/auth/AgeAccessScreen";
import { LegalConsentScreen } from "./src/auth/LegalConsentScreen";
import { useLegalConsent } from "./src/auth/useLegalConsent";
import * as ScreenCapture from "expo-screen-capture";
import { CAPTURE_WINDOW_MS } from "./src/album/screenshot";
import { ScreenCaptureSaveToast } from "./src/album/ScreenCaptureSaveToast";
import { shouldListenForScreenshots } from "./src/album/album-layout";
import { poll } from "./src/state/polling";
import { EdgeSwipeBack } from "./src/state/EdgeSwipeBack";
import { type LoadState, createStyles, WorldScreen, LifeScreen, MyScreen, Loading, Centered, ErrorState, identityLabel } from "./src/ShellScreens";
import { BirthDateSheet } from "./src/auth/BirthDateSheet";
import { useBirthDate } from "./src/auth/useBirthDate";
import { DmThread } from "./src/dms/DmScreens";
import { createSocialPreview } from "./src/adapters/social-preview";
import { dmEnabled, privateUnreadCount } from "./src/dms/permission";
import { mergeBadgeState, resolveMessagesTabBadge, unreadFor } from "./src/state/badges";
import { resumeRegistration } from "./src/auth/birth-date";
import { deferPushNavigation, localReminderDestination, openPushDestination, pushDestination } from "./src/push/destination";
import { useReminderDelivery, useReminderNotices } from "./src/push/useReminderNotices";
import { remindersChanged } from "./src/chat/reminders";
import { ReminderQuestion } from "./src/push/ReminderQuestion";
import { PushQuestion } from "./src/push/PushQuestion";
import { createFreshness, OWN_DETAILS_MS } from "./src/state/freshness";
import { usePreferences } from "./src/push/usePreferences";
import { File as ExpoFile } from "expo-file-system";
import { readMediaBytes } from "./src/community/imagePrep";
import { usePushRegistration, usePushResponses, usePushUnbindCompensation } from "./src/push/usePush";
import { SubPageHeader } from "./src/components/SubPageHeader";
import type { BeginNoticeRead, NoticeReadSource } from "./src/messages/notice-read";
import { AgentKeySettings } from "./src/chat/AgentKeySettings";
import { hasCommunityDoor } from "./src/chat/community-door";
import type { HomeChange } from "../contracts/chat";
import { HomeWeekDetail } from "./src/home/HomeRecap";
import { ImportantDaysScreen } from "./src/home/ImportantDaysScreen";
import { HomeMemorySettings } from "./src/chat/MemorySettings";
import { CommunityTransition } from "./src/community/CommunityTransition";
import { CovenantSheet } from "./src/community/CovenantSheet";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CommunityRequestScope } from "./src/community/request-scope";
import {
  applyPendingReadToChats,
  createReadReceiptStore,
  type PendingReadReceipt,
} from "./src/chat/readReceiptCompensation";
import { hasConnectionIssue, subscribeToConnectionStatus } from "./src/state/connection-status";
import { createChatDraftStore } from "./src/chat/draftStore";
import type { Badges } from "../contracts/chat";
import { useAppIsActive } from "./src/state/useAppIsActive";
import { KeptPage } from "./src/state/KeptPage";
import { useFeatures } from "./src/state/useFeatures";
import { useTimeZoneReport } from "./src/state/useTimeZoneReport";
import { UsageReminder } from "./src/state/UsageReminder";
import { ConnectionBanner } from "./src/state/ConnectionBanner";
import { ConnectionForm } from "./src/onboarding/ConnectionForm";
import { companionModeLabel, resolveOwnedCompanion, updateSavedCompanion, type CompanionModes } from "./src/onboarding/companion-setup";
import { useCompanionProvenance } from "./src/onboarding/companion-provenance";
import { useCompanionModes } from "./src/onboarding/useCompanionModes";
import { clearLocalAgentDraft, readLocalAgentDraft } from "./src/onboarding/localAgentDraft";
import { BringCompanionScreen } from "./src/onboarding/BringCompanionScreen";
import { useThemedStyles } from "./src/theme/SkinProvider";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Animated,
  Easing,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { KeyboardSafeFormView } from "./src/components/KeyboardSafeFormView";
import { SafeAreaView } from "./src/components/SafeArea";
import { Pressable } from "./src/components/TouchTarget";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import { createClientBootstrap, type ClientBootstrap } from "./src/adapters";
import { ageGateFor, ApiProblemError, isSuspended, RealApiAdapter, safeClientMessage } from "./src/adapters/real-api";
import { AccountGate } from "./src/auth/AccountGate";
import type { AccountBinding } from "./src/auth/account-session";
import { lastIdentity, type LastIdentity } from "./src/auth/last-identity";
import { SuspendedScreen } from "./src/auth/SuspendedScreen";
import type { LocalDataChoice } from "./src/auth/account-data";
import type { CommunityProfile } from "../contracts/community";
import { clearPostMedia, CommunityButton, SecondaryHeading } from "./src/community/components";
import { ChatSettingsScreen } from "./src/chat/ChatSettingsScreen";
import { FeedbackScreen } from "./src/feedback/FeedbackScreen";
import { supportsSupport } from "./src/feedback/support";
import { CreateGroupScreen } from "./src/messages/CreateGroupScreen";
import { ComposePostScreen } from "./src/community/ComposePostScreen";
import { createPostStore } from "./src/community/postReactionStore";
import { TopGlassToast } from "./src/components/TopGlassToast";
import { CommunityScreen, type ManagedProfileActions } from "./src/community/CommunityScreen";
import { CommunitySearchScreen } from "./src/community/CommunitySearchScreen";
import { SkillHallScreen } from "./src/community/SkillHallScreen";
import { useHomeAppearance } from "./src/home/useHomeAppearance";
import type { RoomAppearanceDraft } from "./src/home/roomAppearanceDraft";
import { CreationPlazaScreen } from "./src/community/CreationPlazaScreen";
import { supportsSkillHall } from "./src/community/skill-hall";
import { AgentDraftsScreen } from "./src/community/AgentDraftsScreen";
import { AgentSettingsScreen } from "./src/community/AgentSettingsScreen";
import { CommunityFollowList, type FollowDirection } from "./src/community/CommunityFollowList";
import { isAgentViewer } from "./src/community/client";
import { forgetOwnActors } from "./src/community/own-actors";
import { COMMUNITY_SUSPENDED, communitySuspended } from "./src/community/social-display";
import { HumanProfileEditor } from "./src/community/HumanProfileEditor";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { LifeEventInboxItem } from "./src/contracts";
import type {
  ActiveIdentityContext,
  CompanionProfile,
  LifeContinuityCollection,
  OwnerCompanionCollection,
  OwnerCompanionSummary,
  WorldCollection,
} from "./src/contracts";
import { ViewerSensitiveCache } from "./src/state/cache";
import {
  ControlsScreen,
  SocialActivationScreen,
} from "./src/stage1-surfaces";
import {
  initialNavigationState,
  popRoute,
  openHistoryResult,
  pushFromSettings,
  pushRoute,
  leaveBrokenPage,
  meetNewCompanion,
  shellHeader,
  scrollKey,
  selectTab,
  type NavigationState,
  type RootTab,
  type Route,
  type CommunityTarget,
} from "./src/state/navigation";
import { SkinProvider, useSkin } from "./src/theme/SkinProvider";
import { CHROME } from "./src/theme/layoutTokens";
import { AmbientBackdrop } from "./src/components/AmbientBackdrop";
import { type ProfileContentTab } from "./src/components/ProfileContentHeader";
import { LiquidGlassSurface } from "./src/components/LiquidGlassSurface";
import { BottomSheet } from "./src/components/BottomSheet";
import { AvatarReadContext, useAvatarReader } from "./src/components/PixelAvatar";
import { StableAvatar } from "./src/components/StableAvatar";
import { useReducedMotion } from "./src/theme/motionTokens";
import { PresetAvatarPicker } from "./src/components/PresetAvatarPicker";
import { FloatingGlassTabs } from "./src/components/FloatingGlassTabs";
import { AppHeader } from "./src/components/AppHeader";
import { DewdropLoader } from "./src/components/DewdropLoader";
import { TabDepthTransition } from "./src/components/TabDepthTransition";
import { hapticImpactMedium } from "./src/utils/haptics";
import { ModalDepthProvider, SpatialDepthStage } from "./src/state/modalDepth";
import { PrivateHomeScreen } from "./src/home/PrivateHomeScreen";
import { MessagesHeaderActions, MessagesScreen } from "./src/messages/MessagesScreen";
import { UnifiedNotices } from "./src/messages/UnifiedNotices";
import { saveChatPreference, type ChatPreferenceMap } from "./src/messages/chat-preferences";
import { mutedChats, type ChatLocalPreference } from "./src/messages/chat-preference-model";
import { hideBlockedDms, hideDmWith } from "./src/messages/hide-dm";
import { NewMessageBanner } from "./src/messages/NewMessageBanner";
import { chatUnreadTotal, hasReadReply, isCurrentConversation } from "./src/messages/conversation-summary";
import { withLocalMessages, withLocalDms } from "./src/chat/localMessages";
import { ConversationPreview } from "./src/messages/ConversationPreview";
import { useConversationInbox } from "./src/messages/useConversationInbox";
import { AlbumScreen } from "./src/album/AlbumScreen";
import { DiaryScreen } from "./src/diary/DiaryScreen";
import { ChatScreen } from "./src/chat/ChatScreen";
import { ChatHistorySearch } from "./src/chat/ChatHistorySearch";
import { LegalScreen } from "./src/settings/LegalScreen";
import { LicencesScreen } from "./src/settings/LicencesScreen";
import { useCommunityPrivacy } from "./src/community/privacy-preferences";
import { SettingsScreen } from "./src/settings/SettingsScreen";
import { serverAtLeast } from "./src/settings/version";
import { AppBoundary, LeaveBrokenPage, PageBoundary } from "./src/errors/ErrorBoundary";
import { setErrorScreen } from "./src/errors/reporter";
import { useErrorReports } from "./src/errors/sender";
import { UpdatePage } from "./src/state/UpdatePage";

/** How long a start waits for the server before it shows what this phone kept. */
const LAST_IDENTITY_WAIT_MS = 3_000;

const rosterState = (value: OwnerCompanionCollection, unconfirmed?: true): LoadState<OwnerCompanionCollection> =>
  value.items.length ? { kind: "success", value, unconfirmed } : { kind: "empty" };
/** The server's answer is still to come, and asking again may bring it. */
const isWaiting = (state: LoadState<unknown>) => state.kind === "error" ? state.retry : state.kind === "success" && !!state.unconfirmed;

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
  return <View style={{ flex: 1, backgroundColor: skin.background[0] }}>
    <StatusBar style={skin.isDark ? "light" : "dark"} />
    {skinHydrated && <EdgeSwipeBack><AppShell /></EdgeSwipeBack>}
  </View>;
}

/** How many of the last community pages stay drawn behind the one in front. */
const KEPT_TARGETS = 3;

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

function RoomBackdrop({ night }: { night: boolean }) {
  const { ui, skin } = useSkin();
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(night ? 1 : 0)).current;
  useEffect(() => {
    const toValue = night ? 1 : 0;
    if (reduced) return opacity.setValue(toValue);
    const fade = Animated.timing(opacity, { toValue, duration: 200, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [night, reduced, opacity]);
  const [start, middle, end] = ui.background;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
    opacity: Animated.multiply(opacity, 0.24),
  }]}>
    <AmbientBackdrop colors={skin.isDark ? [start, start, middle] : [middle, end, end]} />
  </Animated.View>;
}

/** What is being written and sent. The consent page takes the place of WorldApp for a while, and this has to outlast it. */
interface KeptDrafts { ownerId?: string; store?: ReturnType<typeof createChatDraftStore>; onPersistenceError?: () => void }

function WorldApp({ client, account, isMockMode, onOpenCovenant, drafts }: {
  onOpenCovenant?: () => void;
  drafts?: React.RefObject<KeptDrafts>;
  client: ClientBootstrap;
  isMockMode: boolean;
  account?: {
    generation: number;
    email?: string;
    signal: AbortSignal;
    signOut: (localData?: LocalDataChoice) => void;
    updatePassword?: AccountBinding["updatePassword"];
    closeAccount?: AccountBinding["closeAccount"];
    closedElsewhere?: AccountBinding["closedElsewhere"];
    rememberOwner?: AccountBinding["rememberOwner"];
    lastIdentity?: ReturnType<typeof lastIdentity>;
    pendingBirthDate?: AccountBinding["pendingBirthDate"];
    clearPendingBirthDate?: AccountBinding["clearPendingBirthDate"];
    accessToken?: () => Promise<string>;
  };
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui } = useSkin();
  const [cache] = useState(() => new ViewerSensitiveCache());
  const [initialNav] = useState(initialNavigationState);
  const [nav, setNav] = useState<NavigationState>(initialNav);
  const [landingResolved, resolveLanding] = useState(false);
  const [identity, setIdentity] = useState<LoadState<ActiveIdentityContext>>({ kind: "loading" });
  const [identityRevision, setIdentityRevision] = useState(0);
  const [world, setWorld] = useState<LoadState<WorldCollection>>({ kind: "idle" });
  const [profileResult, setProfileResult] = useState<{ key: string; state: LoadState<CompanionProfile> }>();
  const [life, setLife] = useState<{ key: string; state: LoadState<LifeContinuityCollection> }>();
  const lifeRequest = useRef(0);
  const [ownerCompanions, setOwnerCompanions] = useState<LoadState<OwnerCompanionCollection>>({ kind: "idle" });
  const reducedMotion = useReducedMotion();
  const [identitySwitchPending, setIdentitySwitchPending] = useState(false);
  const identitySwitchBusy = useRef(false);
  const [identitySwitchError, setIdentitySwitchError] = useState<string>();
  type Sheet = "identity" | "home" | "birthday";
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const showSheet = useCallback((sheet: Sheet) => {
    setSheets(queue => queue.includes(sheet) ? queue : [...queue, sheet]);
  }, []);
  const hideSheet = useCallback((sheet: Sheet) => {
    setSheets(queue => queue.includes(sheet) ? queue.filter(item => item !== sheet) : queue);
  }, []);
  const switcherOpen = sheets[0] === "identity";
  const homeSwitcherOpen = sheets[0] === "home";
  const birthSheet = sheets[0] === "birthday";
  const [identityMistVisible, setIdentityMistVisible] = useState(false);
  const identityMistAnim = useRef(new Animated.Value(0)).current;
  const [companionDisplayName, setCompanionDisplayName] = useState("我的家机");
  const [communityRevision, setCommunityRevision] = useState(0);
  const invalidateCommunity = useCallback(() => setCommunityRevision(value => value + 1), []);
  const [followRevision, setFollowRevision] = useState(0);
  const followsChanged = useCallback(() => setFollowRevision(value => value + 1), []);
  const [companionDeleteRevision, setCompanionDeleteRevision] = useState(0);
  const localAgentBack = useRef<(() => void) | null>(null);
  const bringConnectionBack = useRef<(() => void) | null>(null);
  const agentSettingsBack = useRef<(() => void) | null>(null);
  const offsets = useRef<Record<string, number>>({});
  const [frameHeight, setFrameHeight] = useState(0);
  const [safeTopInset, setSafeTopInset] = useState(0);
  const [safeBottomY, setSafeBottomY] = useState(0);
  const bottomInset = safeBottomY ? Math.max(0, frameHeight - safeBottomY) : 0;
  const [dockHeight, setDockHeight] = useState(0);
  const clearance = Math.max(CHROME.scrollBottomClearance, dockHeight + CHROME.floatingDockBottom + CHROME.sectionGap);
  const [createdHome, setCreatedHome] = useState<OwnerCompanionSummary>();
  const [selectedHomeCompanionId, setSelectedHomeCompanionId] = useState<string>();
  const ownerCompanionsRequest = useRef(0);
  const ownIdentity = useRef<ActiveIdentityContext>(undefined);
  const stopWatching = useRef<() => void>(undefined);
  const worldScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const route = nav.stack[nav.stack.length - 1] ?? {
    type: "root" as const,
    tab: "world" as const,
  };
  // Set while drawing, not after: the page may break before any effect runs.
  setErrorScreen(route.type === "root" ? route.tab : route.type);
  const leaveBroken = useCallback(() => setNav(leaveBrokenPage), []);
  const identityValue = identity.kind === "success" ? identity.value : undefined;
  /** Opened with what the phone kept: the server has not said yet who this is. */
  const unconfirmed = identity.kind === "success" && !!identity.unconfirmed;
  const identityId = identityValue?.activeSubject.id ?? "anonymous";
  const subject = identityValue?.activeSubject;
  const viewer = useMemo(() => subject && { kind: subject.kind, id: subject.id }, [subject?.kind, subject?.id]);
  const listTemplates = useMemo(() => client.api.listPersonaTemplates?.bind(client.api), [client.api]);
  const communityPrivacy = useCommunityPrivacy(identityValue?.viewer.ownerId, viewer);
  const agentViewer = isAgentViewer(viewer) ? viewer : undefined;
  const canUseChat = viewer?.kind === "OWNER" && !identitySwitchPending && !!client.api.chat;
  const viewerKind = viewer?.kind;
  const viewerId = viewer?.id;
  const resolveSharedImage = useCallback(async (postId: string, path: string) => {
    const community = client.api.community;
    if (!community?.postMediaSource || !viewerKind || !viewerId) return;
    const detail = await community.detail({ kind: viewerKind, id: viewerId }, postId);
    if (detail.post.media?.some(media => media.kind === "IMAGE" && media.path === path)) {
      return community.postMediaSource(path);
    }
  }, [client.api.community, viewerKind, viewerId]);
  const availableCompanions = ownerCompanions.kind === "success" ? ownerCompanions.value.items : [];
  const avatarCompanion = route.type === "avatar-settings" && route.companionId
    ? availableCompanions.find(item => item.companionId === route.companionId)
      ?? (createdHome?.companionId === route.companionId ? createdHome : undefined) : undefined;
  const controlledCompanion = route.type === "controls" ? availableCompanions.find(item => item.companionId === route.companionId) : undefined;
  const editingOwnerProfile = route.type === "edit-human-profile"
    || (route.type === "avatar-settings" && nav.stack.at(-2)?.type === "edit-human-profile");
  const ownerId = viewer?.kind === "OWNER" && !identitySwitchPending ? identityValue?.viewer.ownerId : undefined;
  const companionProvenance = useCompanionProvenance(ownerId);
  const homeSelectionKey = identityValue?.viewer.ownerId ? `companion:home-selected:v1:${identityValue.viewer.ownerId}` : undefined;
  const homeSelectionTouched = useRef(false);
  const [homeSelectionLoaded, setHomeSelectionLoaded] = useState(false);
  useEffect(() => {
    if (!homeSelectionKey) return;
    let current = true;
    void AsyncStorage.getItem(homeSelectionKey).then(val => {
      if (current && val && !homeSelectionTouched.current) setSelectedHomeCompanionId(val);
    }).catch(() => undefined).finally(() => { if (current) setHomeSelectionLoaded(true); });
    return () => { current = false; };
  }, [homeSelectionKey]);
  const selectHomeCompanion = useCallback((companionId: string) => {
    if (!ownerId || (createdHome?.companionId !== companionId
      && !availableCompanions.some(item => item.companionId === companionId))) return;
    homeSelectionTouched.current = true;
    setSelectedHomeCompanionId(companionId);
    if (homeSelectionKey) void AsyncStorage.setItem(homeSelectionKey, companionId).catch(() => undefined);
  }, [homeSelectionKey, ownerId, availableCompanions, createdHome?.companionId]);
  const rosterUnconfirmed = unconfirmed || (ownerCompanions.kind === "success" && !!ownerCompanions.unconfirmed);
  const homeCompanion = ownerId ? (
    availableCompanions.find(item => item.companionId === selectedHomeCompanionId)
    ?? (createdHome?.companionId === selectedHomeCompanionId ? createdHome : undefined)
    ?? availableCompanions[0]
    ?? createdHome
  ) : undefined;
  useEffect(() => {
    // Only the server's list says that the chosen companion is gone.
    if (!homeSelectionLoaded || !ownerId || !homeSelectionKey || rosterUnconfirmed
      || (ownerCompanions.kind !== "success" && ownerCompanions.kind !== "empty")) return;
    const next = homeCompanion?.companionId;
    if (selectedHomeCompanionId === next) return;
    setSelectedHomeCompanionId(next);
    void (next ? AsyncStorage.setItem(homeSelectionKey, next) : AsyncStorage.removeItem(homeSelectionKey)).catch(() => undefined);
  }, [homeSelectionLoaded, ownerId, homeSelectionKey, rosterUnconfirmed, ownerCompanions.kind, homeCompanion?.companionId, selectedHomeCompanionId]);
  const worldVisible = route.type === "root" && route.tab === "world";
  const communitySearchVisible = route.type === "community-search";
  const communitySearchInStack = nav.stack.some(item => item.type === "community-search");
  const activeCommunitySearchRoute = nav.stack
    .filter((item): item is Extract<Route, { type: "community-search" }> => item.type === "community-search")
    .at(-1);
  const skillHallRoute = nav.stack.filter(item => item.type === "skill-hall").at(-1);
  const creationPlazaRoute = nav.stack.filter(item => item.type === "creation-plaza").at(-1);
  const skillHallClient = ownerId && supportsSkillHall(client.api.chat) ? client.api.chat : undefined;
  // Kept while pages opened from it lie on top: where the person was reading and the pictures chosen are still there.
  // One that was never in front yet (a new Companion's, below the pages that set it up) is not opened by that.
  const chatRoute = nav.stack.filter(item => item.type === "chat").at(-1);
  const chatKey = chatRoute && JSON.stringify([viewer?.kind, viewer?.id, chatRoute.chatId, chatRoute.companionId]);
  const shownChat = useRef<string>(undefined);
  if (route === chatRoute || !chatRoute) shownChat.current = chatKey;
  const homeScope = ownerId && homeCompanion ? { ownerId, companionId: homeCompanion.companionId } : undefined;
  /** Nobody lives here yet: the empty pages lead to bringing somebody. */
  const noCompanion = Boolean(ownerId) && !isMockMode && ownerCompanions.kind === "empty" && !homeScope;
  const homeAppearance = useHomeAppearance(homeScope);
  const diaryClient = viewer?.kind === "OWNER" && !identitySwitchPending ? client.api.diary : undefined;
  const profileTarget = route.type === "community-target" && route.target.type === "profile" ? route.target : undefined;
  const managedBy = (target: CommunityTarget) => ownerId && target.type === "profile" && target.companionId
    ? availableCompanions.find(item => item.companionId === target.companionId)
      ?? (createdHome?.companionId === target.companionId ? createdHome : undefined)
    : undefined;
  const managedCompanion = profileTarget && managedBy(profileTarget);
  // The pages behind the one in front stay drawn, so that going back finds the place and the words that were left there.
  const communityTargets = nav.stack.flatMap((item, depth) => item.type === "community-target" ? [{ item, depth }] : []).slice(-KEPT_TARGETS);
  const followsRoute = nav.stack.filter(item => item.type === "community-follows").at(-1);
  const noticesOpen = nav.stack.some(item => item.type === "notices");
  const settingsRoute = nav.stack.filter(item => item.type === "settings").at(-1);
  const profileId = profileTarget?.companionId && !managedCompanion ? profileTarget.companionId
    : route.type === "root" && route.tab === "my" && viewer?.kind === "COMPANION" ? viewer.id
    : undefined;
  const viewerKey = `${viewer?.kind}:${identityId}`;
  const [communityAuthor, setCommunityAuthor] = useState<{ viewerKey: string; profile?: CommunityProfile }>();
  const syncCommunityAuthor = useCallback((profile?: CommunityProfile) => {
    setCommunityAuthor({ viewerKey, profile });
  }, [viewerKey]);
  const [notices, setNotices] = useState<{ scope: string; message: string; id: number }[]>([]);
  const sequence = useRef(0);
  const enqueue = useCallback((message: string) => {
    const item = { scope: viewerKey, message, id: ++sequence.current };
    setNotices(current => current.some(n => n.scope === viewerKey && n.message === message) ? current
      : [...current.filter(n => n.scope === viewerKey), item]);
  }, [viewerKey]);
  const nextNotice = useCallback(() => setNotices(list => list.slice(1)), []);
  useLayoutEffect(() => setNotices(list => list.filter(n => n.scope === viewerKey)), [viewerKey]);
  const notice = notices[0]?.scope === viewerKey ? notices[0] : undefined;
  const feedAuthor = communityAuthor?.viewerKey === viewerKey ? communityAuthor.profile : undefined;
  const [myContentSelection, setMyContentSelection] = useState<{ viewerKey: string; tab: ProfileContentTab }>();
  const myContentTab = myContentSelection?.viewerKey === viewerKey ? myContentSelection.tab : "posts";
  // Read with the home's menu too: it leads to 生活记录 only where there is some.
  const menuHome = homeSwitcherOpen && homeScope && homeCompanion ? { companionId: homeScope.companionId, companionName: homeCompanion.displayName } : undefined;
  const archiveHome = route.type === "life-archive" ? route.home : menuHome;
  const lifeKey = (route.type === "life-archive" || menuHome) && (!archiveHome || archiveHome.companionId === homeScope?.companionId)
    ? JSON.stringify([viewerKey, archiveHome?.companionId]) : undefined;
  const homeVisible = route.type === "root" && route.tab === "home";
  const homeLayoutScopeKey = homeScope && JSON.stringify([homeScope.ownerId, homeScope.companionId]);
  const [focusedHomeKey, setFocusedHomeKey] = useState<string>();
  const [homeEditing, setHomeEditing] = useState(false);
  const homeFocused = homeVisible && !!homeLayoutScopeKey && focusedHomeKey === homeLayoutScopeKey;
  useEffect(() => {
    setFocusedHomeKey(key => homeVisible && key === homeLayoutScopeKey ? key : undefined);
  }, [homeVisible, homeLayoutScopeKey]);
  const [pendingHomeAppearance, setPendingHomeAppearance] = useState<{ scope: string; draft: RoomAppearanceDraft }>();
  useEffect(() => {
    setPendingHomeAppearance(current => current?.scope === homeLayoutScopeKey ? current : undefined);
  }, [homeLayoutScopeKey]);
  const [roomNight, setRoomNight] = useState(skin.isDark);
  const homeOpacity = useRef(new Animated.Value(1)).current;
  const reduceHomeMotion = useReducedMotion();
  const [switchingHome, setSwitchingHome] = useState(false);
  useEffect(() => () => homeOpacity.stopAnimation(), [homeOpacity]);
  const switchHome = (id: string) => {
    if (switchingHome || id === homeCompanion?.companionId) return;
    if (reduceHomeMotion) return selectHomeCompanion(id);
    setSwitchingHome(true);
    Animated.timing(homeOpacity, { toValue: 0.48, duration: 90, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      selectHomeCompanion(id);
      Animated.timing(homeOpacity, { toValue: 1, duration: 110, useNativeDriver: true })
        .start(() => setSwitchingHome(false));
    });
  };
  useEffect(() => {
    hideSheet("home");
  }, [homeVisible, homeScope?.ownerId, homeScope?.companionId]);
  const appActive = useAppIsActive();
  const rosterForSetup = useMemo(() => {
    const items = ownerCompanions.kind === "success" ? ownerCompanions.value.items : [];
    return createdHome && !resolveOwnedCompanion(items, createdHome.companionId) ? [...items, createdHome] : items;
  }, [createdHome, ownerCompanions]);
  const { modes: companionModes, refreshModes } = useCompanionModes(client.api.chat, ownerId,
    rosterForSetup.map(item => item.companionId).join(","), appActive && (switcherOpen || homeSwitcherOpen || route.type === "bring-companion"
      || route.type === "local-agent" || route.type === "chat-settings" || (route.type === "root" && route.tab === "my")));
  const localAgentTarget = route.type === "local-agent" ? resolveOwnedCompanion(rosterForSetup, route.companionId) : undefined;
  const connectionTarget = route.type === "bring-connection" ? resolveOwnedCompanion(rosterForSetup, route.companionId) : undefined;

  const authenticatedOwner = identityValue?.viewer.ownerId;
  const checkOutboxFile = useCallback(async (uri: string) => {
    if (!uri) return false;
    if (Platform.OS === "web") {
      if (uri.startsWith("data:")) return true;
      try {
        const res = await fetch(uri);
        return res.ok;
      } catch {
        return false;
      }
    }
    try {
      const file = new ExpoFile(uri);
      return file.exists && file.size > 0;
    } catch {
      return false;
    }
  }, []);
  const ownDrafts = useRef<KeptDrafts>({});
  const kept = (drafts ?? ownDrafts).current;
  useLayoutEffect(() => {
    kept.onPersistenceError = authenticatedOwner ? () => enqueue("本机未能保存待发消息，重启后可能丢失。请保留原文并检查存储空间。") : undefined;
  }, [kept, authenticatedOwner, enqueue]);
  const chatDrafts = useMemo(() => {
    if (!authenticatedOwner) return createChatDraftStore();
    if (!kept.store || kept.ownerId !== authenticatedOwner) {
      kept.ownerId = authenticatedOwner;
      kept.store = createChatDraftStore({ ownerId: authenticatedOwner, storage: AsyncStorage, fileExists: checkOutboxFile, signal: account?.signal,
        onPersistenceError: () => kept.onPersistenceError?.() });
    }
    return kept.store;
  }, [kept, authenticatedOwner, checkOutboxFile, account?.signal]);
  useEffect(() => { if (!appActive) void chatDrafts.saveDrafts(); }, [appActive, chatDrafts]);
  const posts = useMemo(() => createPostStore(
    JSON.stringify([authenticatedOwner, viewerKey, account?.generation]), viewerKey,
  ), [authenticatedOwner, viewerKey, account?.generation, client.api]);
  useLayoutEffect(() => () => {
    posts.reset();
    clearPostMedia();
  }, [posts]);
  const avatarMedia = client.api.community;
  const avatarStorage = avatarMedia?.uploadPostMedia && avatarMedia.deletePostMedia
    ? { uploadPostMedia: avatarMedia.uploadPostMedia, deletePostMedia: avatarMedia.deletePostMedia } : undefined;
  const avatarReader = useAvatarReader(authenticatedOwner, viewerKey, avatarMedia?.readAvatar);
  const [ownerProfile, setOwnerProfile] = useState<{ id: string; name?: string; avatar: string | null }>();
  const ownProfile = ownerProfile?.id === authenticatedOwner ? ownerProfile : undefined;
  const ownerNickname = ownProfile?.name;
  const ownerAvatar = ownProfile ? ownProfile.avatar : subject?.kind === "OWNER" ? subject.presentation.avatar : undefined;
  const activeCompanion = availableCompanions.find(item => subject?.kind === "COMPANION" ? item.companionId === subject.id
    : subject?.kind === "SOCIAL_TWIN" && item.socialTwinId === subject.id);
  const activeAvatar = subject?.kind === "OWNER" ? ownerAvatar
    : activeCompanion ? activeCompanion.avatar ?? null : subject?.presentation.avatar;
  const identityScopeKey = JSON.stringify([authenticatedOwner, viewerKey]);
  const composeAvatar = activeAvatar ?? feedAuthor?.avatar;
  const previousRoute = nav.stack.at(-2);
  const composingFromFeed = route.type === "compose-post" && previousRoute?.type === "root" && previousRoute.tab === "world";
  const settingsViewer = route.type === "agent-settings" && route.companionId && ownerId
    ? { kind: "COMPANION" as const, id: route.companionId } : agentViewer;
  const [profileRevision, reloadOwnerProfile] = useState(0);
  const ownerProfileRequest = useRef(0);
  const [ownerProfileFailure, setOwnerProfileFailure] = useState<string>();
  const [ownerProfileRead] = useState(() => createFreshness(OWN_DETAILS_MS));
  useEffect(() => {
    const community = client.api.community;
    if (!appActive || unconfirmed || !authenticatedOwner || !community || ownerProfileRead.holds(community, authenticatedOwner, profileRevision)) return;
    const request = ++ownerProfileRequest.current;
    setOwnerProfileFailure(undefined);
    void community.profile({ kind: "OWNER", id: authenticatedOwner }).then(profile => {
      if (request !== ownerProfileRequest.current) return;
      ownerProfileRead.mark(community, authenticatedOwner, profileRevision);
      setOwnerProfile({ id: authenticatedOwner, name: profile.displayName.trim(), avatar: profile.avatar });
    }).catch(() => {
      if (request === ownerProfileRequest.current) setOwnerProfileFailure(authenticatedOwner);
    });
    return () => { ownerProfileRequest.current++; };
  }, [appActive, unconfirmed, authenticatedOwner, client.api, profileRevision]);
  const { value: features, error: featureError, pending: featuresPending, refresh: refreshFeatures } = useFeatures(client.api, authenticatedOwner, appActive);
  const knowsNewRequests = serverAtLeast(features?.version, "0.11.0");
  useTimeZoneReport(account ? client.api.chat?.saveOwnerTimeZone : undefined, appActive && !!authenticatedOwner && !unconfirmed && knowsNewRequests);
  const featureLoadNotice = featureError ? `无法确认功能状态。${featureError.title}` : featuresPending ? "正在确认功能状态…" : undefined;
  const retryFeatures = featureError?.retry ? refreshFeatures : undefined;
  const preview = useMemo(() => isMockMode ? createSocialPreview() : undefined, [isMockMode]);
  const dmClient = client.api.dms ?? preview?.dms;
  const dms = useMemo(() => dmClient && authenticatedOwner
    ? withLocalDms(dmClient, authenticatedOwner, AsyncStorage, account?.signal) : undefined, [dmClient, authenticatedOwner, account?.signal]);
  const targetCommunity = client.api.community ?? (profileTarget?.companionId ? undefined : preview?.community);
  const dmsEnabled = Boolean(dms && dmEnabled(features?.userDms, viewer?.kind, isMockMode) && !identitySwitchPending);
  const notifications = usePreferences(authenticatedOwner);
  const [chatPreferences, receiveChatPreferences] = useState<ChatPreferenceMap>();
  const isChatMuted = useCallback((id: string) => chatPreferences?.[id]?.muted === true, [chatPreferences]);
  const pushStatus = usePushRegistration(account ? client.api.chat : undefined, features?.push, appActive, notifications.value,
    mutedChats(chatPreferences, features?.version));
  usePushUnbindCompensation(appActive, async () => {
    if (!account?.accessToken) return undefined;
    return account.accessToken().catch(() => undefined);
  });
  const reminderCompanions = useMemo(() => ownerCompanions.kind === "success" ? ownerCompanions.value.items
    : ownerCompanions.kind === "empty" ? [] : undefined, [ownerCompanions]);
  const reminderNotices = useReminderNotices({ client: client.api.chat, ownerId: account ? authenticatedOwner : undefined,
    companions: reminderCompanions, active: appActive, signal: account?.signal,
    delivery: useReminderDelivery(notifications.value?.messages, pushStatus) });
  const [pendingPush, setPendingPush] = useState<unknown>();
  useLayoutEffect(() => {
    if (landingResolved || !identityValue) return;
    if (nav === initialNav && !pendingPush && ownerId) {
      if (ownerCompanions.kind === "loading" || ownerCompanions.kind === "idle") {
        // A slow roster must not trap the user behind startup or steal focus later.
        const fallback = setTimeout(() => resolveLanding(true), 1200);
        return () => clearTimeout(fallback);
      }
      // Without a Companion too: the home is the page that says how to bring one.
      if (ownerCompanions.kind !== "error") setNav(current => current === initialNav ? selectTab(current, "home") : current);
    }
    resolveLanding(true);
  }, [landingResolved, identityValue, nav, initialNav, pendingPush, ownerId, ownerCompanions.kind]);
  const requestedPushOwner = useRef(false);
  usePushResponses(Boolean(account && authenticatedOwner), data => {
    requestedPushOwner.current = false;
    setPendingPush(data);
  });
  const birth = useBirthDate(account ? client.api.chat : undefined, appActive && !!authenticatedOwner && !unconfirmed,
    account?.pendingBirthDate, account?.clearPendingBirthDate);
  const openBirthday = ownerId && account && client.api.chat?.ownerBirthDate && client.api.chat?.saveOwnerBirthDate
    ? () => showSheet("birthday") : undefined;

  const groupCreateEnabled = features?.groupChatCreate === true;
  const groupSendEnabled = features?.groupChatSend === true;
  const connectionsEnabled = features?.connections === true;
  const [messagesHeaderMode, setMessagesHeaderMode] = useState<"search" | "start">();
  const screenshotTarget = route.type === "chat"
    ? availableCompanions.find(item => item.companionId === route.companionId)
      ?? (createdHome && createdHome.companionId === route.companionId ? createdHome : undefined)
    : homeCompanion;
  const screenshotId = screenshotTarget?.companionId;
  const [capture, setCapture] = useState<{ at: number; target: string; pick: boolean }>();
  const lastCapture = useRef(0);
  const captureContext = route.type === "chat" ? route.chatId : route.type === "root" ? route.tab
    : route.type === "dm-thread" ? route.conversationId ?? route.recipient?.id : undefined;
  const captureKey = JSON.stringify([identityScopeKey, screenshotId, route.type, captureContext]);
  const dismissCapture = useCallback(() => setCapture(undefined), []);
  const canCapture = Platform.OS !== "web" && homeSelectionLoaded &&
    (route.type === "chat" || route.type === "dm-thread" ||
      (route.type === "root" && (route.tab === "home" || route.tab === "world"))) &&
    shouldListenForScreenshots(route.type, Boolean(ownerId && screenshotId));
  useEffect(() => {
    setCapture(undefined);
    if (!canCapture) return;
    const sub = ScreenCapture.addScreenshotListener(() => {
      const at = Date.now();
      const pick = at - lastCapture.current <= CAPTURE_WINDOW_MS;
      lastCapture.current = at;
      setCapture({ at, target: captureKey, pick });
    });
    return () => sub.remove();
  }, [canCapture, captureKey]);
  const closeMessagesHeader = useCallback(() => setMessagesHeaderMode(undefined), []);
  useEffect(() => {
    if (route.type !== "root" || route.tab !== "messages") closeMessagesHeader();
  }, [closeMessagesHeader, route]);
  const currentConversation = route.type === "chat" ? route : undefined;
  const localChat = useMemo(() => {
    if (!ownerId || !client.api.chat) return;
    const local = withLocalMessages(client.api.chat, ownerId, AsyncStorage, account?.signal);
    if (local.imageStorage) local.imageStorage = cachedPhotoStorage(local.imageStorage, ownerId, account?.signal);
    return local;
  }, [client.api.chat, ownerId, account?.signal]);
  const readReceipts = useMemo(() => (ownerId ? createReadReceiptStore(AsyncStorage, ownerId) : undefined), [ownerId]);
  const [pendingReadsState, setPendingReadsState] = useState<{ owner?: string; items: readonly PendingReadReceipt[] }>({ items: [] });
  useLayoutEffect(() => {
    if (!readReceipts || !ownerId) {
      setPendingReadsState({ owner: ownerId, items: [] });
      return;
    }
    let mounted = true;
    const unsubscribe = readReceipts.subscribe(items => {
      if (mounted) setPendingReadsState({ owner: ownerId, items });
    });
    void readReceipts.list().then(items => {
      if (mounted) setPendingReadsState({ owner: ownerId, items });
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [ownerId, readReceipts]);
  const pendingReads = useMemo(
    () => (pendingReadsState.owner === ownerId ? pendingReadsState.items : []),
    [ownerId, pendingReadsState],
  );
  const pendingChatReadMap = useMemo(() => {
    const map = new Map<string, PendingReadReceipt>();
    for (const item of pendingReads) if (item.kind === "chat") map.set(item.conversationId, item);
    return map;
  }, [pendingReads]);
  const pendingDmReadMap = useMemo(() => {
    const map = new Map<string, PendingReadReceipt>();
    for (const item of pendingReads) if (item.kind === "dm") map.set(item.conversationId, item);
    return map;
  }, [pendingReads]);
  const forwardTargets = { chat: localChat, dms: dmsEnabled ? dms : undefined,
    directory: dmsEnabled ? client.api.community : undefined,
    viewer,
    owned: availableCompanions, groups: groupSendEnabled };
  const rawInbox = useConversationInbox(localChat, ownerId, appActive, currentConversation, isChatMuted);
  const displayedInboxItems = useMemo(
    () => (rawInbox.items ? applyPendingReadToChats(rawInbox.items, pendingChatReadMap) : undefined),
    [rawInbox.items, pendingChatReadMap],
  );
  const inbox = useMemo(
    () => ({ ...rawInbox, items: displayedInboxItems }),
    [rawInbox, displayedInboxItems],
  );
  const conversationPreview = useMemo(() => localChat
    ? { items: inbox.items, error: inbox.error, read: localChat.listChats } : undefined,
    [localChat, inbox.items, inbox.error]);
  useEffect(() => {
    if (!appActive || !localChat || !authenticatedOwner) return;
    void chatDrafts.restoreOutbox(localChat, readMediaBytes, error => safeClientMessage(error).title);
  }, [appActive, chatDrafts, localChat, authenticatedOwner]);
  const banner = inbox.incoming && (!inbox.incoming.direct || notifications.value?.messages) && !isCurrentConversation(inbox.incoming, currentConversation) ? inbox.incoming : undefined;
  const chatCount = useMemo(() => inbox.items ? chatUnreadTotal(inbox.items, isChatMuted) : undefined, [inbox.items, isChatMuted]);
  const [badgeRevision, setBadgeRevision] = useState(0);
  const [badgeState, setBadgeState] = useState<{ key: string; data: Badges }>();
  const badgeRequests = useMemo(() => new CommunityRequestScope(), []);
  const refreshBadges = useCallback(() => {
    badgeRequests.invalidate();
    setBadgeRevision(value => value + 1);
  }, [badgeRequests]);
  const applySupportRead = useCallback((unread?: number) => {
    if (unread === undefined) return refreshBadges();
    badgeRequests.invalidate();
    setBadgeState(previous => previous?.key === identityScopeKey
      ? { ...previous, data: { ...previous.data, support: unread } } : previous);
  }, [badgeRequests, identityScopeKey, refreshBadges]);
  // What a blocked person wrote leaves the list with them, and the community pages behind this one read again.
  const hideBlocked = useCallback(async (personId?: string) => {
    invalidateCommunity();
    if (!ownerId || !dms || !dmsEnabled || !readReceipts || !(personId || knowsNewRequests)) return;
    const deps = { client: dms, readReceipts, hide: (key: string, patch: ChatLocalPreference) => saveChatPreference(ownerId, key, patch) };
    await (personId ? hideDmWith(personId, deps) : hideBlockedDms(deps));
    refreshBadges();
  }, [ownerId, dms, dmsEnabled, readReceipts, refreshBadges, invalidateCommunity, knowsNewRequests]);
  const refreshChatBadges = useCallback(() => {
    refreshBadges();
    void inbox.refresh();
  }, [inbox.refresh, refreshBadges]);
  const [pendingNoticeReads, setPendingNoticeReads] = useState<{
    scope: object; counts: Record<NoticeReadSource, number>;
  }>();
  const actorKind = subject?.kind === "OWNER" ? "OWNER" : "COMPANION";
  const actorId = subject?.kind === "SOCIAL_TWIN" ? activeCompanion?.companionId : identityId;
  const refreshNoticeBadges = useMemo(() => {
    const scope = { active: false, counts: { community: 0, ownerInbox: 0 } };
    const refresh = () => { if (scope.active) refreshBadges(); };
    const begin: BeginNoticeRead = source => {
      if (!scope.active) return () => {};
      badgeRequests.invalidate();
      scope.counts[source]++;
      setPendingNoticeReads({ scope, counts: { ...scope.counts } });
      return success => {
        if (!scope.active) return;
        scope.counts[source]--;
        if (success) {
          setBadgeState(previous => {
            if (previous?.key !== identityScopeKey) return previous;
            const data = previous.data;
            return { key: identityScopeKey, data: source === "ownerInbox"
              ? { ...data, ownerInbox: Math.max(0, (data.ownerInbox ?? 0) - 1) }
              : { ...data, community: (data.community ?? []).map(row => row?.actorKind === actorKind && row.actorId === actorId
                ? { ...row, unread: Math.max(0, row.unread - 1) } : row) } };
          });
        }
        setPendingNoticeReads({ scope, counts: { ...scope.counts } });
        if (!scope.counts.community && !scope.counts.ownerInbox) refresh();
      };
    };
    return { scope, refresh, begin };
  }, [authenticatedOwner, identityScopeKey, actorKind, actorId, client.api, refreshBadges, badgeRequests]);
  useLayoutEffect(() => {
    refreshNoticeBadges.scope.active = true;
    return () => { refreshNoticeBadges.scope.active = false; };
  }, [refreshNoticeBadges]);
  useLayoutEffect(() => {
    const badges = client.api.chat?.badges;
    if (!appActive || !subject || !badges) return;
    let polling = false;
    async function loadBadges() {
      if (!badges || polling || refreshNoticeBadges.scope.counts.community
        || refreshNoticeBadges.scope.counts.ownerInbox) return;
      polling = true;
      const isCurrent = badgeRequests.begin();
      try {
        const data = await badges();
        if (isCurrent()) setBadgeState(prev => mergeBadgeState(prev, identityScopeKey, data));
      } catch { return false; }
      finally { polling = false; }
    }
    const stop = poll(loadBadges, 12000);
    return () => {
      stop();
      badgeRequests.invalidate();
    };
  }, [appActive, identityScopeKey, badgeRevision, client.api, badgeRequests, refreshNoticeBadges]);
  const badgeData = badgeState?.key === identityScopeKey ? badgeState.data : undefined;
  const pendingNotices = pendingNoticeReads?.scope === refreshNoticeBadges.scope ? pendingNoticeReads.counts : undefined;
  const communityTotal = unreadFor(badgeData?.community, actorKind, actorId);
  const communityUnread = Math.max(0, communityTotal - (pendingNotices?.community ?? 0));
  const chatsUnread = ownerId ? (chatCount ?? badgeData?.chats ?? 0) : 0;
  const ownerInboxUnread = ownerId ? Math.max(0, (badgeData?.ownerInbox ?? 0) - (pendingNotices?.ownerInbox ?? 0)) : 0;
  const accountStanding = useMemo(() => client.api instanceof RealApiAdapter ? client.api.accountStanding.bind(client.api) : undefined, [client.api]);
  const supportClient = supportsSupport(client.api.chat) ? client.api.chat : undefined;
  const feedbackUnread = ownerId ? (badgeData?.support ?? 0) : 0;
  const privateUnread = privateUnreadCount(dmsEnabled, badgeData);
  const messagesBadge = resolveMessagesTabBadge(chatsUnread + privateUnread + feedbackUnread, communityUnread + ownerInboxUnread);
  useEffect(() => {
    if (!appActive || !readReceipts || !authenticatedOwner) return;
    let mounted = true;
    let flushing = false;
    const flushNow = () => {
      if (!mounted || flushing || hasConnectionIssue() || account?.signal.aborted) return;
      flushing = true;
      void readReceipts.flush({
        signal: account?.signal,
        chatClient: localChat ?? client.api.chat,
        dmClient: dmsEnabled ? dms : undefined,
      }).then(kinds => {
        if (!mounted || !kinds.size) return;
        if (kinds.has("chat")) refreshChatBadges();
        else refreshBadges();
      }).finally(() => {
        flushing = false;
      });
    };
    flushNow();
    const unsubscribe = subscribeToConnectionStatus(() => {
      if (!hasConnectionIssue()) flushNow();
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [appActive, authenticatedOwner, account?.signal, client.api.chat, dms, dmsEnabled, localChat, readReceipts, refreshBadges, refreshChatBadges]);
  const profileKey = profileId ? `${viewerKey}:${profileId}` : undefined;
  const detailScope = useRef({ profileKey, profileRequest: 0 });
  if (detailScope.current.profileKey !== profileKey) {
    detailScope.current.profileKey = profileKey;
    detailScope.current.profileRequest++;
  }
  const profile: LoadState<CompanionProfile> = profileResult && profileResult.key === profileKey
    ? profileResult.state : { kind: "idle" };

  useEffect(() => {
    let active = true;
    setIdentity({ kind: "loading" });
    void loadIdentityOwner(() => active);
    return () => {
      active = false;
      stopWatching.current?.();
      ownerCompanionsRequest.current++;
      cache.purgeViewerSensitive();
    };
  }, [client, identityRevision]);
  // What the pages read without a network has failed. With the server's answer they read again.
  useEffect(() => unconfirmed ? invalidateCommunity : undefined, [unconfirmed, invalidateCommunity]);
  // A start that got no answer goes on asking by itself: for who this is, then for the companions.
  const identityWaiting = isWaiting(identity);
  const rosterWaiting = identity.kind === "success" && isWaiting(ownerCompanions);
  useEffect(() => {
    if (!appActive || identitySwitchPending || (!identityWaiting && !rosterWaiting)) return;
    let active = true;
    const stop = poll(identityWaiting ? () => loadIdentityOwner(() => active) : async () => !!await loadOwnerCompanions(true), 5_000, false);
    return () => { active = false; stop(); };
  }, [client, appActive, identitySwitchPending, identityWaiting, rosterWaiting]);

  useEffect(() => {
    if (identity.kind !== "success") return;
    if (route.type === "root" && route.tab === "world" && !client.api.community) void loadWorld();
    if (profileId) void loadProfile(profileId);
  }, [
    route.type,
    route.type === "root" ? route.tab : "",
    profileId,
    viewerKey,
    client.api.community,
    cache.epoch,
  ]);

  useEffect(() => {
    if (identity.kind !== "success" || !lifeKey) return;
    void loadLife();
    return () => { lifeRequest.current++; };
  }, [identity.kind, lifeKey, client.api, cache.epoch]);

  function invalidateCompanionViews() {
    cache.purgeViewerSensitive();
    setProfileResult(undefined);
    forgetOwnActors(client.api.community);
  }

  async function saveAvatar(companionId: string | null, avatar: string | null) {
    const save = client.api.chat?.saveAvatar;
    if (!ownerId || !save) throw new Error("Avatar settings unavailable.");
    const confirmed = await save(companionId, avatar);
    if (confirmed.avatar !== avatar) throw new Error("Avatar change was not confirmed.");
    if (companionId === null) {
      ownerProfileRequest.current++;
      setOwnerProfile(previous => ({ id: ownerId, name: previous?.id === ownerId ? previous.name : undefined, avatar: confirmed.avatar }));
      reloadOwnerProfile(value => value + 1);
    } else {
      setCreatedHome(previous => previous?.companionId === companionId ? { ...previous, avatar: confirmed.avatar } : previous);
      setOwnerCompanions(previous => previous.kind === "success" ? {
        kind: "success",
        value: { items: previous.value.items.map(item => item.companionId === companionId ? { ...item, avatar: confirmed.avatar } : item) },
      } : previous);
      void loadOwnerCompanions(true);
    }
    invalidateCommunity();
  }

  async function deleteOwnedCompanion(companionId: string) {
    const remove = client.api.chat?.deleteCompanion;
    if (!ownerId || !remove) return;
    let roster: OwnerCompanionCollection | undefined;
    try {
      const result = await remove(companionId);
      if (result.deleted !== true) throw new Error("Companion removal was not confirmed.");
    } catch (error) {
      if (!(error instanceof ApiProblemError) || error.status !== 404) throw error;
      // A prior delete can succeed even when its response was lost. Confirm absence under this owner.
      roster = await client.api.ownerCompanions();
      if (roster.items.some(item => item.companionId === companionId)) throw error;
    }
    setOwnerCompanions(previous => {
      const items = (roster?.items ?? (previous.kind === "success" ? previous.value.items : []))
        .filter(item => item.companionId !== companionId);
      return items.length ? { kind: "success", value: { items } } : { kind: "empty" };
    });
    setCreatedHome(previous => previous?.companionId === companionId ? undefined : previous);
    invalidateCompanionViews();
    invalidateCommunity();
    refreshBadges();
    setCompanionDeleteRevision(value => value + 1);
    setNav(current => {
      if (current.stack.at(-1) === route) return selectTab(current, "home");
      const stack = current.stack.filter(item => item.type === "community-target"
        ? !(item.target.type === "profile" && item.target.companionId === companionId)
        : !("companionId" in item && item.companionId === companionId));
      return stack.length === current.stack.length ? current : { ...current, stack };
    });
    if (roster) ownerCompanionsRequest.current++;
    else void loadOwnerCompanions(true);
    void AsyncStorage.removeItem(`companion:import-review:v1:${ownerId}:${companionId}`).catch(() => undefined);
    void companionProvenance.remove(companionId).catch(() => undefined);
  }

  function watchAccountRefusal() {
    if (!(client.api instanceof RealApiAdapter)) return;
    stopWatching.current = client.api.watchAccountRefusal((error, ageGate) => {
      cache.purgeViewerSensitive();
      ownerCompanionsRequest.current++;
      setIdentity({ kind: "error", ...safeClientMessage(error), ageGate, suspended: isSuspended(error) });
    });
  }

  /** False when there was no answer to go by. */
  async function loadIdentityOwner(current: () => boolean): Promise<boolean> {
    const epoch = cache.epoch;
    const isCurrent = () => current() && epoch === cache.epoch;
    const kept = account?.lastIdentity?.read();
    const openKept = (last?: LastIdentity) => {
      if (!last || !isCurrent()) return;
      ownIdentity.current = last.identity;
      watchAccountRefusal();
      setIdentity(previous => previous.kind === "success" ? previous : { kind: "success", value: last.identity, unconfirmed: true });
      setOwnerCompanions(previous => previous.kind === "success" ? previous : rosterState(last.companions, true));
    };
    let asking = true;
    const early = setTimeout(() => void kept?.then(last => { if (asking) openKept(last); }), hasConnectionIssue() ? 0 : LAST_IDENTITY_WAIT_MS);
    try {
      const value = await client.api.identityContext().catch(async error => {
        if (ageGateFor(error) !== "BIRTH_DATE_REQUIRED" || !account ||
          !await resumeRegistration(current, account.pendingBirthDate,
            client.api.chat?.saveOwnerBirthDate, account.clearPendingBirthDate)) throw error;
        return client.api.identityContext();
      }).finally(() => { asking = false; clearTimeout(early); });
      if (!isCurrent()) return false;
      void account?.rememberOwner?.(value.viewer.ownerId).catch(() => undefined);
      ownIdentity.current = value;
      watchAccountRefusal();
      setIdentity({ kind: "success", value });
      void loadOwnerCompanions();
      if (client.sample_companionCompanionId) {
        try {
          const ownCompanion = await client.api.companionProfile(
            client.sample_companionCompanionId,
          );
          if (current()) setCompanionDisplayName(ownCompanion.displayName);
        } catch {
          // The Stage 1 shell can still operate without a resolved display name.
        }
      }
      return true;
    } catch (error) {
      if (error instanceof ApiProblemError && error.code === "FORBIDDEN" && account?.closedElsewhere && client.api instanceof RealApiAdapter) {
        const standing = await client.api.accountStanding().catch(() => undefined);
        if (!isCurrent()) return false;
        if (standing?.status === "CLOSED") {
          account.closedElsewhere();
          return true;
        }
      }
      const safe = safeClientMessage(error);
      const refused: LoadState<ActiveIdentityContext> = { kind: "error", ...safe, ageGate: ageGateFor(error), suspended: isSuspended(error) };
      // Only an answer closes the app again. Without one, what the server last said stands.
      const last = safe.retry ? await kept : undefined;
      if (!isCurrent()) return false;
      openKept(last);
      setIdentity(previous => safe.retry && previous.kind === "success" ? previous : refused);
      return !safe.retry;
    }
  }

  async function loadOwnerCompanions(keepCurrentOnFailure = false) {
    const request = ++ownerCompanionsRequest.current;
    if (!keepCurrentOnFailure) setOwnerCompanions(previous => previous.kind === "success" ? previous : { kind: "loading" });
    try {
      const value = await client.api.ownerCompanions();
      if (request !== ownerCompanionsRequest.current) return;
      setOwnerCompanions(rosterState(value));
      if (ownIdentity.current) void account?.lastIdentity?.write({ identity: ownIdentity.current, companions: value }).catch(() => undefined);
      return value;
    } catch (error) {
      const safe = safeClientMessage(error);
      if (!keepCurrentOnFailure && request === ownerCompanionsRequest.current) {
        setOwnerCompanions(previous => previous.kind === "success" ? previous : { kind: "error", ...safe });
      }
    }
  }

  async function loadWorld() {
    const epoch = cache.epoch;
    setWorld({ kind: "loading" });
    try {
      const cached = cache.get<WorldCollection>("world");
      if (cached) {
        if (epoch === cache.epoch) setWorld(cached.items.length ? { kind: "success", value: cached } : { kind: "empty" });
        return;
      }
      const value = await client.api.worldItems();
      if (epoch !== cache.epoch) return;
      cache.set("world", value);
      setWorld(value.items.length ? { kind: "success", value } : { kind: "empty" });
      requestAnimationFrame(() => {
        const y = offsets.current[scrollKey(identityId, "world")] ?? 0;
        worldScrollRef.current?.scrollTo({ y, animated: !reducedMotion });
      });
    } catch (error) {
      if (epoch !== cache.epoch) return;
      const safe = safeClientMessage(error);
      setWorld({ kind: "error", ...safe });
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
      const page = cached ?? await client.api.lifeContinuity(subject);
      const value = archiveHome ? { ...page, items: page.items.filter(item => item.companion.companionId === archiveHome.companionId) } : page;
      if (!archiveHome && !cached && request === lifeRequest.current && epoch === cache.epoch) cache.set(key, value);
      publish(value.items.length ? { kind: "success", value } : { kind: "empty" });
    } catch (error) {
      publish({ kind: "error", ...safeClientMessage(error) });
    }
  }

  async function loadProfile(id: string) {
    const epoch = cache.epoch;
    const resultKey = `${viewerKey}:${id}`;
    if (detailScope.current.profileKey !== resultKey) return;
    const version = ++detailScope.current.profileRequest;
    const current = () => epoch === cache.epoch && detailScope.current.profileKey === resultKey
      && detailScope.current.profileRequest === version;
    const save = (state: LoadState<CompanionProfile>) => setProfileResult({ key: resultKey, state });
    save({ kind: "loading" });
    try {
      const viewer =
        identityValue && identityValue.activeSubject.kind !== "OWNER"
          ? { kind: identityValue.activeSubject.kind, id: identityValue.activeSubject.id }
          : undefined;
      const viewerKey = viewer ? `${viewer.kind}:${viewer.id}` : "OWNER";
      const key = `profile:${viewerKey}:${id}`;
      const value =
        cache.get<CompanionProfile>(key) ?? (await client.api.companionProfile(id, viewer));
      if (!current()) return;
      cache.set(key, value);
      save({ kind: "success", value });
    } catch (error) {
      if (!current()) return;
      const safe = safeClientMessage(error);
      save({ kind: "error", ...safe });
    }
  }

  async function switchIdentity(target:
    | { kind: "OWNER" }
    | { kind: "COMPANION"; id: string; displayName: string }
  ) {
    if (identitySwitchBusy.current || !identityValue) return;
    identitySwitchBusy.current = true;
    hapticImpactMedium();
    setIdentitySwitchError(undefined);
    setSheets([]);
    setIdentityMistVisible(true);
    const native = Platform.OS !== "web";
    if (!reducedMotion) {
      identityMistAnim.stopAnimation();
      identityMistAnim.setValue(0);
      await new Promise<void>(resolve => {
        Animated.timing(identityMistAnim, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: native,
        }).start(() => resolve());
      });
    } else {
      identityMistAnim.setValue(1);
    }

    if (target.kind !== "OWNER" && (route.type === "chat" || route.type === "dm-thread" || route.type === "chat-settings" || route.type === "chat-history" || route.type === "diary" || route.type === "album")) {
      setNav((current) => selectTab(current, current.rootTab));
    }
    setIdentitySwitchPending(true);
    setWorld({ kind: "idle" });
    setLife(undefined);
    setProfileResult(undefined);
    cache.purgeViewerSensitive();
    const epoch = cache.epoch;

    try {
      const value =
        target.kind === "OWNER"
          ? await client.api.identityContext()
          : await client.api.identityContext({
              kind: "COMPANION",
              id: target.id,
            });
      if (epoch !== cache.epoch) return;
      if (target.kind === "COMPANION") setCompanionDisplayName(target.displayName);
      setIdentity({ kind: "success", value });
      setNav((current) => selectTab(current, current.rootTab));

      const toastMsg = target.kind === "COMPANION" ? "已切换至家机视角" : "已切换至用户视角";
      setNotices([{ scope: value.activeSubject.kind + ":" + value.activeSubject.id, message: toastMsg, id: ++sequence.current }]);
    } catch (error) {
      // The identity in use was never given up. A refusal of the account itself has taken the page already.
      if (epoch !== cache.epoch) return;
      setIdentitySwitchError(`切换身份失败。${safeClientMessage(error).title}`);
      showSheet("identity");
    } finally {
      identitySwitchBusy.current = false;
      setIdentitySwitchPending(false);
      if (reducedMotion) {
        identityMistAnim.setValue(0);
        setIdentityMistVisible(false);
      } else {
        Animated.timing(identityMistAnim, {
          toValue: 0,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: native,
        }).start(() => setIdentityMistVisible(false));
      }
    }
  }

  async function switchCompanionFromUi(item: OwnerCompanionSummary) {
    if (!item.socialReady) return;
    await switchIdentity({
      kind: "COMPANION",
      id: item.companionId,
      displayName: item.displayName,
    });
  }

  function openProfile(companionId: string, chatId?: string) {
    if (!ownerId && client.api.community && activeCompanion?.companionId === companionId) {
      openCommunity({ type: "profile" });
      return;
    }
    openCommunity({ type: "profile", companionId, ...(chatId ? { chatId } : {}) });
  }

  function openHumanProfileEditor() {
    setNav(current => pushRoute(current, { type: "edit-human-profile" }));
  }

  /** The community side of a companion: its settings, or first the page that gives it a public profile. */
  function openCommunityProfile(item: OwnerCompanionSummary) {
    const { companionId } = item;
    if (communitySuspended(item)) {
      enqueue(COMMUNITY_SUSPENDED);
      if (supportClient) setNav(current => pushRoute(current, { type: "feedback" }));
      return;
    }
    if (item.socialReady) setNav(current => pushRoute(current, { type: "controls", companionId }));
    else openCompanionPage(item);
  }

  /** The page that gives a companion its public profile, or changes the one TA has. */
  function openCompanionPage({ companionId, identityId, displayName }: OwnerCompanionSummary, published?: true) {
    setNav(current => pushRoute(current, { type: "social-activation", companionId, identityId, displayName, published }));
  }

  function companionProfileActions(item: OwnerCompanionSummary): ManagedProfileActions {
    const companionId = item.companionId;
    const chatId = profileTarget?.companionId === companionId ? profileTarget.chatId : undefined;
    const open = (next: Route) => setNav(current => pushRoute(current, next));
    const onCommunitySettings = () => openCommunityProfile(item);
    const menu: ManagedProfileActions["menu"] = [];
    if (client.api.chat?.getPersona && client.api.chat.savePersona) {
      menu.push({ icon: "person-outline", label: "编辑人设／资料", onPress: () => open({ type: "chat-settings", companionId, focusPersona: true }) });
    }
    if (client.api.chat?.saveAvatar) {
      menu.push({ icon: "image-outline", label: "更换头像", onPress: () => open({ type: "avatar-settings", companionId }) });
    }
    if (canUseChat) {
      menu.push({ icon: "chatbubble-ellipses-outline", label: "聊天设置", onPress: () => open({ type: "chat-settings", companionId, chatId }) });
    }
    menu.push({ icon: "globe-outline", label: "社区公开设置", onPress: onCommunitySettings });
    if (item.socialReady && client.api.community) {
      menu.push({ icon: "time-outline", label: "家机活动设置", onPress: () => open({ type: "agent-settings", companionId }) });
    }
    menu.push({ icon: "document-text-outline", label: "更新导入资料", onPress: () => open({ type: "bring-companion", companionId }) });

    return {
      onChat: canUseChat ? () => {
        const previous = nav.stack.at(-2);
        if (previous?.type === "chat" && (previous.companionId === companionId
          || (chatId && previous.chatId === chatId))) {
          goBack();
          return;
        }
        open({ type: "chat", companionId, companionName: item.displayName, chatId, fromTab: nav.rootTab });
      } : undefined,
      onHome: () => {
        selectHomeCompanion(companionId);
        setNav(current => selectTab(current, "home"));
      },
      onCommunitySettings,
      menu,
    };
  }

  function goBack() {
    const previous = nav.stack[nav.stack.length - 2];
    setNav((current) => popRoute(current));
    if (previous?.type === "root" && previous.tab === "world") {
      requestAnimationFrame(() => {
        const y = offsets.current[scrollKey(identityId, "world")] ?? 0;
        worldScrollRef.current?.scrollTo({ y, animated: !reducedMotion });
      });
    }
  }

  const searchingMessages = route.type === "root" && route.tab === "messages" && messagesHeaderMode === "search";
  // Before the pages do in the same step: what the page in front has open itself is asked first, also when it comes back.
  useLayoutEffect(() => {
    // On an iPhone Back is a drag from the left edge. In the room that is a drag of the room.
    if ((homeFocused && Platform.OS !== "ios") || searchingMessages) {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if (homeFocused) setFocusedHomeKey(undefined);
        else closeMessagesHeader();
        return true;
      });
      return () => subscription.remove();
    }
    if (route.type === "root" || route.type === "compose-post" || route.type === "bring-companion" || route.type === "chat-settings" || (route.type === "edit-human-profile" && ownerId && client.api.community)) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (route.type === "local-agent" && localAgentBack.current) localAgentBack.current();
      else if (route.type === "bring-connection" && bringConnectionBack.current) bringConnectionBack.current();
      else if (route.type === "agent-settings" && agentSettingsBack.current) agentSettingsBack.current();
      else goBack();
      return true;
    });
    return () => subscription.remove();
  }, [route, nav, identityId, reducedMotion, homeFocused, searchingMessages]);

  useEffect(() => {
    if (!pendingPush || !appActive || !viewer || identitySwitchPending) return;
    const destination = localReminderDestination(pendingPush, authenticatedOwner) ?? (features && pushDestination(pendingPush, features));
    if (!destination) { if (features) setPendingPush(undefined); return; }
    if (destination.route.type === "feedback" && route.type === "feedback") { setPendingPush(undefined); return; }
    if (deferPushNavigation(nav.stack, sheets.length > 0 || identityMistVisible)) return;
    if (destination.tab === "messages" && viewer.kind !== "OWNER") {
      if (!requestedPushOwner.current) {
        requestedPushOwner.current = true;
        void switchIdentity({ kind: "OWNER" });
      } else {
        // The requested switch finished without an owner. Do not reopen this tap later.
        setPendingPush(undefined);
      }
      return;
    }
    setPendingPush(undefined);
    setNav(current => openPushDestination(current, destination));
  }, [pendingPush, features, appActive, authenticatedOwner, viewer?.kind, identitySwitchPending, nav.stack, sheets.length, identityMistVisible]);

  function openCommunity(target: CommunityTarget) {
    setNav(current => pushRoute(current, { type: "community-target", target }));
  }

  function openTopicSearch(topic: string) {
    if (!authenticatedOwner || isMockMode) return;
    openCommunity({ type: "topic", topic });
  }

  function openFollows(direction: FollowDirection) {
    setNav(current => pushRoute(current, { type: "community-follows", direction }));
  }

  function openFromTab(tab: RootTab, next: Route) {
    setNav(current => {
      const top = current.stack.at(-1);
      return top?.type === "root" && top.tab === tab ? pushRoute(current, next) : current;
    });
  }

  function openDiary(companionId: string, entryId?: string) {
    if (!diaryClient || !homeCompanion || companionId !== homeCompanion.companionId) return;
    openFromTab("home", { type: "diary", companionId, companionName: homeCompanion.displayName, entryId });
  }

  function openHomeChange(change: HomeChange) {
    if (!homeVisible || !homeScope || !homeCompanion || !ownerId) return;
    const companionId = homeScope.companionId;
    switch (change.kind) {
      case "DIARY": openDiary(companionId, change.entryId); break;
      case "MESSAGES":
        if (canUseChat && change.chatId) openFromTab("home", { type: "chat", chatId: change.chatId,
          companionId, companionName: homeCompanion.displayName, fromTab: "home" });
        break;
      case "MEMORIES": openFromTab("home", { type: "home-memories", companionId }); break;
      case "DRAFTS":
      case "POSTS":
      case "REACTIONS": return;
    }
  }

  const myVisible = route.type === "root" && route.tab === "my";
  const messagesVisible = route.type === "root" && route.tab === "messages";
  const currentKind = identityValue?.activeSubject.kind ?? "OWNER";
  const isSampleCompanion = currentKind !== "OWNER";

  if (identity.kind === "error" && identity.ageGate && account) {
    return <SafeAreaView style={styles.safe}>
      <AmbientBackdrop />
      <AgeAccessScreen key={account.generation} email={account.email} closeAccount={account.closeAccount}
        gate={identity.ageGate} client={client.api.chat}
        clearPending={account.clearPendingBirthDate}
        download={client.api.exportAccount ? () => client.api.exportAccount!() : undefined}
        onSignOut={account.signOut} onRetry={() => setIdentityRevision(value => value + 1)} />
    </SafeAreaView>;
  }

  if (identity.kind === "error" && identity.suspended && supportClient) {
    return <SafeAreaView style={styles.safe}>
      <AmbientBackdrop />
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <SuspendedScreen client={supportClient} standing={accountStanding} onSignOut={account?.signOut}
        onRetry={() => setIdentityRevision(value => value + 1)} />
    </SafeAreaView>;
  }

  if (identity.kind === "error") {
    return (
      <SafeAreaView style={styles.safe}>
        <AmbientBackdrop />
        <StatusBar style={skin.isDark ? "light" : "dark"} />
        <ConnectionBanner active={appActive} />
        <ErrorState
          title={identity.title}
          retry={identity.retry}
          onRetry={() => setIdentityRevision(value => value + 1)}
          onSignOut={account?.signOut}
        />
      </SafeAreaView>
    );
  }

  if (!identityValue || !landingResolved) {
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
    {homeVisible && <RoomBackdrop night={roomNight} />}
    <SafeAreaView style={styles.safe} onLayout={event => setFrameHeight(event.nativeEvent.layout.height)}>
    <View onLayout={({ nativeEvent: { layout } }) => { setSafeBottomY(layout.y + layout.height); setSafeTopInset(layout.y); }}
      style={[styles.content, route.type === "root" && !fullHeightFeed && !homeFocused && { paddingBottom: clearance - CHROME.scrollBottomClearance }]}>
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <ConnectionBanner active={appActive} />
      {!sheets.length && !identityMistVisible && banner?.lastMessage && <NewMessageBanner key={`${banner.id}:${banner.lastMessage.id}`} chat={banner} onDismiss={inbox.clearIncoming}
        onOpen={chat => setNav(current => pushRoute(current, {
          type: "chat", chatId: chat.id, companionId: chat.direct ? chat.members[0]?.companionId : undefined,
          companionName: chat.title ?? chat.members.map(member => member.displayName).join("、"),
          fromTab: current.rootTab,
        }))} />}
      {!sheets.length && notice && !banner?.lastMessage && !identityMistVisible && <TopGlassToast key={notice.id}
        message={notice.message} topOffset={CHROME.screenInset} onHide={nextNotice} />}
      {canCapture && capture?.target === captureKey && ownerId && screenshotTarget &&
        <ScreenCaptureSaveToast key={capture.at} capturedAt={capture.at} forcePicker={capture.pick}
          scope={{ ownerId, companionId: screenshotTarget.companionId }}
          name={screenshotTarget.displayName} onDismiss={dismissCapture} />}

      {!(worldVisible && viewer && client.api.community) && shellHeader(route, Boolean(homeVisible && ownerId && (isMockMode || (homeSelectionLoaded && homeScope)))) && (
        <AppHeader
          routeIsRoot={route.type === "root"}
          rootTab={nav.rootTab}
          messagesAccessory={messagesVisible ? <MessagesHeaderActions
            noticesUnread={communityUnread + ownerInboxUnread}
            onOpenNotices={viewer ? () => openFromTab("messages", { type: "notices" }) : undefined}
            searching={messagesHeaderMode === "search"}
            onSearch={() => {
              if (messagesHeaderMode === "search") Keyboard.dismiss();
              setMessagesHeaderMode(mode => mode === "search" ? undefined : "search");
            }}
            onStart={canUseChat ? () => { Keyboard.dismiss(); setMessagesHeaderMode("start"); } : undefined} /> : undefined}
          onBack={route.type === "local-agent" ? () => localAgentBack.current ? localAgentBack.current() : goBack()
            : route.type === "agent-settings" ? () => agentSettingsBack.current ? agentSettingsBack.current() : goBack() : goBack}
          onOpenSettings={() => setNav(current => pushRoute(current, { type: "settings" }))}
        />
      )}

      {route.type === "root" && viewer?.kind === "OWNER" && ownerProfileFailure === authenticatedOwner
        && !ownerNickname && (!subject?.presentation.displayName.trim() || subject.presentation.displayName === "Owner") && (
        <View style={styles.contentNotice}>
          <Text accessibilityRole="alert" style={styles.tinyMuted}>社区昵称暂时无法读取。</Text>
          <CommunityButton label="重试读取昵称" onPress={() => reloadOwnerProfile(value => value + 1)} />
        </View>
      )}

      {viewer && client.api.community && (
        // Extend only the feed through the bottom safe area. The dock stays anchored above it.
        <KeptPage front={worldVisible} style={fullHeightFeed && { marginBottom: -bottomInset }}>
          <CommunityTransition screen="world" reducedMotion={reducedMotion} visible={worldVisible || composingFromFeed}>
            <CommunityScreen store={posts} key={viewerKey} client={client.api.community} viewer={viewer} visible={worldVisible}
              feedBottomClearance={clearance + bottomInset}
              ownedCompanions={ownerId ? availableCompanions : undefined}
              shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => setNav(current => pushRoute(current, { type: "dm-thread", recipient })) : undefined}
              shareDmClient={dmsEnabled ? dms : undefined} onBlocked={hideBlocked}
              onOwnProfileChange={syncCommunityAuthor}
              onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
              renderFeedHeader={tabs => <AppHeader routeIsRoot rootTab="world" worldTabs={tabs}
                onBack={goBack}
                onSearch={authenticatedOwner && !isMockMode ? () => openFromTab("world", { type: "community-search" }) : undefined}
                onCompose={() => openFromTab("world", { type: "compose-post" })} />}
              onOpenCreationPlaza={() => openFromTab("world", { type: "creation-plaza" })}
              onBringCompanion={noCompanion ? () => openFromTab("world", { type: "bring-companion" }) : undefined}
              onNavigate={openCommunity} onFollowList={openFollows} onBack={goBack}
              revision={communityRevision} onChanged={invalidateCommunity} followRevision={followRevision} onFollowsChanged={followsChanged}
              initialScrollY={offsets.current[scrollKey(identityId, "world")] ?? 0}
              onScroll={y => { offsets.current[scrollKey(identityId, "world")] = y; }} />
          </CommunityTransition>
        </KeptPage>
      )}
      {worldVisible && !client.api.community && <WorldScreen
        onPreviewFriend={preview && dmsEnabled ? () => openCommunity({ type: "profile", id: preview.friend.id, snapshot: preview.friend }) : undefined}
        state={world} isMockMode={isMockMode} scrollRef={worldScrollRef}
        onScroll={y => { offsets.current[scrollKey(identityId, "world")] = y; }}
        onOpenActor={openProfile} onRetry={() => void loadWorld()} />}

      <KeptPage front={homeVisible} style={homeFocused && { marginTop: -safeTopInset, marginBottom: -bottomInset }}>
        <TabDepthTransition screen="home" visible={homeVisible}>
        {!ownerId ? (
          <View style={styles.center}>
            <Text accessibilityRole="header" style={styles.centerTitle}>私人小家</Text>
            <Text style={styles.centerBody}>切回用户身份可查看房间和共同生活记录。</Text>
            <CommunityButton label="切回用户身份" primary onPress={() => void switchIdentity({ kind: "OWNER" })} />
          </View>
        ) : !isMockMode && !homeSelectionLoaded ? (
          <Loading label="正在准备小家…" />
        ) : noCompanion ? (
          <View style={styles.center}>
            <Text accessibilityRole="header" style={styles.centerTitle}>小家还没有家机</Text>
            <Text style={styles.centerBody}>TA 已经在 ChatGPT、Claude、酒馆或别的地方陪着你？把 TA 带过来，这里就是 TA 的家。</Text>
            <CommunityButton label="带入已有家机" primary
              onPress={() => openFromTab("home", { type: "bring-companion", path: "import" })} />
            <CommunityButton label="新建家机" onPress={() => openFromTab("home", { type: "bring-companion", path: "new" })} />
          </View>
        ) : !isMockMode && !homeScope ? (
          ownerCompanions.kind === "error"
            ? <ErrorState title={ownerCompanions.title} retry={ownerCompanions.retry} onRetry={() => void loadOwnerCompanions()} />
            : <Loading label="正在读取小家家机…" />
        ) : <PrivateHomeScreen
          key={JSON.stringify([viewerKey, homeScope?.ownerId, homeCompanion?.companionId])}
          chatClient={localChat}
          scope={homeScope}
          focused={homeFocused}
          immersiveInsets={homeFocused ? { top: safeTopInset, bottom: bottomInset } : undefined}
          onFocusRoom={homeLayoutScopeKey ? () => setFocusedHomeKey(homeLayoutScopeKey) : undefined}
          onExitRoomFocus={() => setFocusedHomeKey(undefined)}
          onEditingChange={setHomeEditing}
          onOpenPlaza={() => openFromTab("home", { type: "creation-plaza" })}
          appearance={homeAppearance}
          pendingAppearance={pendingHomeAppearance?.scope === homeLayoutScopeKey ? pendingHomeAppearance?.draft : undefined}
          onAppearancePreviewOpened={() => setPendingHomeAppearance(undefined)}
          isActive={homeVisible && !switcherOpen}
          inHomeStack={nav.rootTab === "home"}
          moodEnabled={features?.companionMood === true}
          onHomeChange={openHomeChange}
          onHomeWeek={homeScope && client.api.chat?.homeWeek ? () => openFromTab("home", { type: "home-week", companionId: homeScope.companionId }) : undefined}
          onOpenImportantDays={homeScope && client.api.chat?.companionDays ? () =>
            openFromTab("home", { type: "important-days", companionId: homeScope.companionId }) : undefined}
          companionName={homeCompanion?.displayName ?? companionDisplayName}
          companions={homeCompanion && !availableCompanions.includes(homeCompanion)
            ? [homeCompanion, ...availableCompanions] : availableCompanions}
          onNightChange={setRoomNight}
          chromeOpacity={homeOpacity}
          onSelectCompanion={switchHome}
          onIdentity={() => showSheet("identity")}
          onProfile={homeCompanion ? () => openProfile(homeCompanion.companionId) : undefined}
          onSwitch={() => showSheet("home")}
          switcherOpen={homeSwitcherOpen}
          companionModes={companionModes}
          provenances={companionProvenance.items}
          onCloseSwitcher={() => hideSheet("home")}
          onOpenChat={canUseChat && homeCompanion ? () => openFromTab("home", {
            type: "chat", companionId: homeCompanion.companionId, companionName: homeCompanion.displayName, fromTab: "home",
          }) : undefined}
          onOpenDiary={diaryClient && homeScope ? () => openDiary(homeScope.companionId) : undefined}
          onOpenAlbum={homeScope ? () => openFromTab("home", { type: "album", companionId: homeScope.companionId }) : undefined}
          onOpenLife={homeScope && homeCompanion && life?.key === JSON.stringify([viewerKey, homeScope.companionId]) && life.state.kind === "success" ? () => openFromTab("home", {
            type: "life-archive", home: { companionId: homeScope.companionId, companionName: homeCompanion.displayName },
          }) : undefined}
        />}
        </TabDepthTransition>
        {switchingHome && !reduceHomeMotion && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
          opacity: homeOpacity.interpolate({ inputRange: [0.48, 1], outputRange: [0.16, 0] }),
        }]}>
          <AmbientBackdrop />
        </Animated.View>}
      </KeptPage>

      {viewer && (
        <KeptPage front={messagesVisible}>
          <TabDepthTransition screen="messages" visible={messagesVisible}>
          <MessagesScreen
            key={JSON.stringify([viewerKey, companionDeleteRevision])}
            api={client.api}
            viewer={viewer}
            chatClient={localChat}
            dmClient={dms}
            dmsEnabled={dmsEnabled}
            onDmThread={conversationId => openFromTab("messages", { type: "dm-thread", conversationId })}
            ownerId={ownerId}
            draftStore={canUseChat ? chatDrafts : undefined}
            readReceipts={readReceipts}
            pendingDmReads={pendingDmReadMap}
            unread={{ chats: chatsUnread, community: communityUnread, owner: ownerInboxUnread }}
            supportUnread={feedbackUnread}
            onOpenSupport={ownerId && supportClient ? () => openFromTab("messages", { type: "feedback" }) : undefined}
            companions={ownerCompanions.kind === "success" ? ownerCompanions.value.items : []}
            visible={messagesVisible}
            onChat={(chat, historySelection) => openFromTab("messages", {
              type: "chat", chatId: chat.id, companionId: chat.direct ? chat.members[0]?.companionId : undefined,
              companionName: chat.title ?? chat.members.map(member => member.displayName).join("、"),
              fromTab: "messages", historySelection,
            })}
            onStartChat={companion => openFromTab("messages", {
              type: "chat", companionId: companion.companionId, companionName: companion.displayName, fromTab: "messages",
            })}
            onBringCompanion={noCompanion ? () => openFromTab("messages", { type: "bring-companion" }) : undefined}
            onOpenCompanionProfile={openProfile}
            onCreateGroup={groupCreateEnabled ? () => openFromTab("messages", { type: "create-group" }) : undefined}
            onCommunityTarget={target => openFromTab("messages", { type: "community-target", target })}
            inbox={inbox}
            headerMode={messagesHeaderMode}
            onCloseHeaderMode={closeMessagesHeader}
            onPreferences={receiveChatPreferences}
            onRead={refreshNoticeBadges.refresh}
            onOptimisticRead={refreshNoticeBadges.begin}
            onLife={(item, grouped) => openFromTab("messages", draftNoticeRoute(item, grouped) ?? { type: "life-archive" })}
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
          identity={identity}
          isSampleCompanion={isSampleCompanion}
          companionName={companionDisplayName}
          companions={rosterForSetup.length ? { kind: "success", value: { items: rosterForSetup } } : ownerCompanions}
          homeCompanionId={homeCompanion?.companionId}
          visible={myVisible}
          store={posts}
          onOpenCompanionHome={item => {
            selectHomeCompanion(item.companionId);
            setNav(current => selectTab(current, "home"));
          }}
          avatar={activeAvatar}
          selfProfile={profile}
          onAddCompanion={() => setNav(current => pushRoute(current, { type: "bring-companion" }))}
          onOpenCompanionProfile={item => openProfile(item.companionId)}
          onOpenCompanionChat={canUseChat ? item => setNav(current => pushRoute(current, {
            type: "chat", companionId: item.companionId, companionName: item.displayName, fromTab: "my",
          })) : undefined}
          onFollowList={openFollows}
          contentTab={myContentTab}
          onContentTab={tab => setMyContentSelection({ viewerKey, tab })}
          communityPrivacy={communityPrivacy.value}
          onOpenPostDetail={id => openCommunity({ type: "detail", id })}
          onRefresh={() => {
            refreshBadges();
            if (authenticatedOwner) { void loadOwnerCompanions(true); refreshModes(); }
          }}
          communityRevision={communityRevision}
          followRevision={followRevision}
          onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
          onSwitchIdentity={() => showSheet("identity")}
        />
        </TabDepthTransition>
        </KeptPage>
      )}

      <PageBoundary resetKey={route}>
      {communitySearchInStack && authenticatedOwner && viewer && client.api.community && !isMockMode && (
        <KeptPage front={communitySearchVisible}>
          <CommunitySearchScreen store={posts} key={JSON.stringify([authenticatedOwner, viewerKey])} ownerId={authenticatedOwner}
            viewer={viewer} client={client.api.community} onChanged={followsChanged} revision={communityRevision} followRevision={followRevision}
            visible={communitySearchVisible}
            initialQuery={activeCommunitySearchRoute?.initialQuery}
            initialCategory={activeCommunitySearchRoute?.initialCategory}
            onBack={goBack}
            onNavigate={openCommunity} />
        </KeptPage>
      )}

      {skillHallRoute && skillHallClient && (
        <KeptPage front={route === skillHallRoute}>
          <CommunityTransition reducedMotion={reducedMotion} visible={route === skillHallRoute}>
            <SkillHallScreen key={JSON.stringify([viewerKey, skillHallRoute.companionId, skillHallRoute.skillId])}
              client={skillHallClient} visible={route === skillHallRoute} companions={availableCompanions}
              initialCompanionId={skillHallRoute.companionId} initialSkillId={skillHallRoute.skillId}
              communityRevision={communityRevision} onBack={goBack}
              onOpenCompanionSkills={targetCompanionId => setNav(current => pushRoute(current, { type: "chat-settings", companionId: targetCompanionId }))}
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
              communityRevision={communityRevision}
              companions={availableCompanions}
              initialCompanionId={homeCompanion?.companionId}
              viewer={viewer}
              communityClient={client.api.community}
              skillHallClient={skillHallClient}
              listPersonaTemplates={listTemplates}
              onBack={goBack}
              onCompose={authenticatedOwner && !isMockMode
                ? topic => setNav(current => pushRoute(current, { type: "compose-post", topic }))
                : undefined}
              onOpenTopic={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
              homeScope={authenticatedOwner && !isMockMode ? homeScope : undefined}
              appearance={homeAppearance}
              libraryOwnerId={authenticatedOwner && !isMockMode ? ownerId : undefined}
              onContinueHomeEditing={authenticatedOwner && !isMockMode && homeLayoutScopeKey ? draft => {
                setPendingHomeAppearance({ scope: homeLayoutScopeKey, draft });
                setNav(current => selectTab(current, "home"));
              } : undefined}
              onOpenPost={id => openCommunity({ type: "detail", id })}
              onOpenAuthor={id => openCommunity({ type: "profile", id })}
              onOpenCompanionSkills={targetCompanionId => setNav(current => pushRoute(current, { type: "chat-settings", companionId: targetCompanionId }))}
              onOpenBringCompanion={ownerId
                ? templateId => setNav(current => pushRoute(current, { type: "bring-companion", templateId }))
                : undefined}
            />
          </CommunityTransition>
        </KeptPage>
      )}

      {viewer && communityTargets.map(({ item, depth }) => {
        const { target } = item, shown = item === route;
        const companionId = target.type === "profile" ? target.companionId : undefined;
        const community = client.api.community ?? (companionId ? undefined : preview?.community);
        // Only the page in front reads the private profile of a companion that is not the viewer's own.
        const legacy = shown && companionId ? profile : undefined;
        if (!community && !companionId) return null;
        return (
        <KeptPage key={JSON.stringify([viewerKey, depth, target])} front={shown}>
        <CommunityTransition reducedMotion={reducedMotion} visible={shown} screen="community-target"
          variant={target.type === "detail" ? "detail" : "tab"}>
          <CommunityScreen store={posts} client={community} visible={shown}
            viewer={viewer} initialTarget={target} onNavigate={openCommunity} onFollowList={openFollows}
            onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
            ownedCompanion={managedBy(target)} ownedCompanions={ownerId ? availableCompanions : undefined}
            shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => setNav(current => pushRoute(current, { type: "dm-thread", recipient })) : undefined}
              shareDmClient={dmsEnabled ? dms : undefined} onBlocked={hideBlocked}
            getManagedActions={ownerId ? companionProfileActions : undefined}
            onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
            legacyProfile={legacy?.kind === "success" ? legacy.value : undefined}
            legacyProfileError={legacy?.kind === "error" ? legacy.title : undefined}
            onRetryLegacyProfile={profileId && legacy?.kind === "error" && legacy.retry ? () => void loadProfile(profileId) : undefined}
            onBack={goBack} revision={communityRevision} onChanged={invalidateCommunity}
            followRevision={followRevision} onFollowsChanged={followsChanged} onScroll={() => {}} />
        </CommunityTransition>
        </KeptPage>
        );
      })}

      {route.type === "compose-post" && viewer && identityValue && client.api.community && (
        communityPrivacy.value ? <ComposePostScreen initialTopic={route.topic} store={posts} key={viewerKey} client={client.api.community} viewer={viewer}
          initialAuthor={feedAuthor} avatar={composeAvatar} avatarIdentityKey={identityScopeKey}
          ownerId={identityValue.viewer.ownerId} defaultVisibility={communityPrivacy.value.defaultVisibility}
          ownedCompanions={availableCompanions} onBack={goBack}
          onDraftSaved={() => { enqueue("草稿已保存"); goBack(); }}
          onPublished={(post) => {
            posts.insert(post);
            setCommunityRevision(value => value + 1);
            goBack();
          }}
          onOptimisticPublish={(optimisticPost, runPublish) => {
            void posts.publish(optimisticPost, runPublish,
              () => setCommunityRevision(value => value + 1),
              error => enqueue(error instanceof Error ? error.message : "发布失败，请检查草稿箱。"));
            goBack();
          }} /> : <Loading label="正在读取发帖偏好…" />
      )}

      {followsRoute && viewer && client.api.community && (
        <KeptPage front={route === followsRoute}>
          <CommunityFollowList key={viewerKey} client={client.api.community} viewer={viewer} direction={followsRoute.direction}
            visible={route === followsRoute} revision={communityRevision + followRevision}
            onActor={actor => openCommunity({ type: "profile", id: actor.id, snapshot: actor })}
            onChanged={followsChanged} />
        </KeptPage>
      )}

      {route.type === "feedback" && ownerId && supportClient && (
        <FeedbackScreen key={viewerKey} ownerId={ownerId} client={supportClient} draftStore={chatDrafts} onRead={applySupportRead} />
      )}

      {route.type === "album" && homeScope && route.companionId === homeScope.companionId && (
        <AlbumScreen key={JSON.stringify(homeScope)} scope={homeScope} onBack={goBack} />
      )}

      {route.type === "create-group" && canUseChat && client.api.chat && (
        <CreateGroupScreen key={identityScopeKey} client={client.api.chat} companions={availableCompanions}
          enabled={groupCreateEnabled} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onCreated={chat => {
          setNav(current => current.stack.at(-1) === route
            ? pushRoute(popRoute(current), { type: "chat", chatId: chat.id, companionName: chat.title ?? "群聊", fromTab: "messages" })
            : current);
        }} />
      )}

      {route.type === "chat-settings" && canUseChat && client.api.chat && (
        <ChatSettingsScreen key={JSON.stringify([viewerKey, route.companionId, route.chatId])} client={localChat ?? client.api.chat} companionId={route.companionId} companions={availableCompanions} chatId={route.chatId} ownerId={ownerId} connectionKind={route.connectionKind} connectionsEnabled={connectionsEnabled} groupSendEnabled={groupSendEnabled}
          companionReachEnabled={features?.companionReach === true} serverVersion={features?.version} onLateNotice={enqueue}
          focusPersona={route.focusPersona} focusConnection={route.focusConnection} openAt={route.openAt} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onBack={goBack}
          companionName={resolveOwnedCompanion(rosterForSetup, route.companionId)?.displayName}
          companionMode={route.companionId ? companionModes[route.companionId] : undefined}
          provenance={route.companionId ? companionProvenance.items[route.companionId] : undefined}
          listTemplates={listTemplates}
          onConnectionUpdated={refreshModes}
          onRename={resolveOwnedCompanion(rosterForSetup, route.companionId) ? () => setNav(current =>
            pushFromSettings(current, route, "persona", { type: "bring-companion", companionId: route.companionId, path: "rename" })) : undefined}
          onOpenHistory={route.chatId ? () => setNav(current => current.stack.at(-1) === route
            ? pushRoute(current, { type: "chat-history", chatId: route.chatId!, companionId: route.companionId })
            : current) : undefined}
          onOpenSkillHall={skillHallClient && route.companionId ? skillId =>
            setNav(current => pushFromSettings(current, route, "skills", { type: "skill-hall", companionId: route.companionId, skillId })) : undefined}
          onConversationDeleted={route.chatId ? () => {
            chatDrafts.outbox.clear(route.chatId!);
            void readReceipts?.remove("chat", route.chatId!);
            if (route.companionId) remindersChanged(route.companionId);
            refreshBadges();
            setNav(current => {
              if (current.stack.at(-1) !== route) return current;
              const parent = popRoute(current);
              return parent.stack.at(-1)?.type === "chat" ? popRoute(parent) : parent;
            });
          } : undefined}
          onDeleteCompanion={route.companionId && client.api.chat.deleteCompanion
            ? () => deleteOwnedCompanion(route.companionId!) : undefined} />
      )}

      {route.type === "chat-history" && canUseChat && localChat && ownerId && (
        <CommunityTransition reducedMotion={reducedMotion}>
          <ChatHistorySearch key={route.chatId} client={localChat} chatId={route.chatId}
            ownerId={ownerId} ownerAvatar={ownerAvatar} ownerName={identityLabel(identityValue, ownerNickname)}
            onBack={goBack} onSelect={selection => setNav(current => openHistoryResult(current, route, selection))} />
        </CommunityTransition>
      )}

      {noticesOpen && viewer && (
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
            companions={availableCompanions}
            onCommunity={openCommunity}
            onLife={(item, grouped) => setNav(current => pushRoute(current, draftNoticeRoute(item, grouped) ?? {
              type: "life-archive",
              home: { companionId: item.companionId, companionName: availableCompanions.find(c => c.companionId === item.companionId)?.displayName ?? "家机" },
              ...(grouped ? {} : { eventId: item.lifeEventId ?? item.id }),
            }))}
            onRead={refreshBadges}
            onOptimisticRead={refreshNoticeBadges.begin}
          />
        </KeptPage>
      )}
      {route.type === "dm-thread" && dms && viewer && (
        <DmThread forwardTargets={forwardTargets} key={JSON.stringify([viewerKey, route.conversationId, route.recipient?.id, route.messageId])}
          ownerId={ownerId}
          ownerName={identityLabel(identityValue, ownerNickname)} ownerAvatar={ownerAvatar}
          client={dms} community={targetCommunity} viewer={viewer} route={route} enabled={dmsEnabled} active={appActive}
          draftStore={chatDrafts}
          readReceipts={readReceipts}
          onBack={goBack} onBlocked={hideBlocked} onBadgeRefresh={refreshBadges}
          onOpenBlocks={client.api.community ? () => openCommunity({ type: "blocks" }) : undefined} onOpenBirthday={!birth.value?.birthDate ? openBirthday : undefined}
          resolveImage={resolveSharedImage} openShare={({ postId, commentId, parentCommentId }) =>
            openCommunity({ type: "detail", id: postId, commentId, parentCommentId })} />
      )}

      {chatRoute && shownChat.current === chatKey && canUseChat && localChat && client.api.chat && (
        <KeptPage key={chatKey} front={route === chatRoute}>
        <ChatScreen
          visible={route === chatRoute}
          client={localChat} forwardTargets={forwardTargets}
          voiceFeature={features?.voiceInput}
          albumCompanionId={screenshotId}
          onLocalDelete={() => void inbox.refresh()}
          draftStore={chatDrafts}
          readReceipts={readReceipts}
          remindersSilent={reminderNotices?.silent}
          initialChatId={chatRoute.chatId}
          historySelection={chatRoute.historySelection}
          onHistoryApplied={chatRoute.historySelection ? () => setNav(current => {
            if (current.stack.at(-1) !== chatRoute) return current;
            const { historySelection: _selection, ...rest } = chatRoute;
            return { ...current, stack: [...current.stack.slice(0, -1), rest] };
          }) : undefined}
          companionId={chatRoute.companionId}
          companionModes={companionModes}
          companionName={chatRoute.companionName ?? companionDisplayName}
          ownerName={identityLabel(identityValue, ownerNickname)}
          ownerAvatar={ownerAvatar}
          ownerId={ownerId!}
          autoFocus={chatRoute.autoFocus === true}
          backLabel={chatRoute.fromTab === "messages" ? "返回消息" : chatRoute.fromTab === "world" ? "返回社区" : chatRoute.fromTab === "my" ? "返回" : "返回小家"}
          onOpenSettings={(chatId, companionId, focusConnection) => setNav(current => pushRoute(current, { type: "chat-settings", chatId, companionId, focusConnection }))}
          onOpenProfile={(companionId, chatId) => {
            if (companionId) openProfile(companionId, chatId);
            else if (client.api.community) openCommunity({ type: "profile" });
          }}
          onOpenCommunityShare={({ postId, commentId, parentCommentId }) =>
            openCommunity({ type: "detail", id: postId, commentId, parentCommentId })}
          resolveSharedImage={resolveSharedImage}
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
          companions={availableCompanions} ownerId={ownerId} entryId={route.entryId} evenings={knowsNewRequests} reducedMotion={reducedMotion}
          onBack={goBack}
          onSelectCompanion={comp => {
            if (!availableCompanions.some(item => item.companionId === comp.companionId)) return;
            setNav(current => current.stack.at(-1)?.type === "diary"
              ? pushRoute(popRoute(current), { type: "diary", companionId: comp.companionId, companionName: comp.displayName })
              : current);
          }} />
      )}

      {route.type === "life-archive" && (
        <LifeScreen
          state={!lifeKey ? { kind: "error", title: "当前小家已不可用。", retry: false }
            : life?.key === lifeKey ? life.state : { kind: "idle" }}
          isCompanion={isSampleCompanion}
          companionName={companionDisplayName}
          homeName={archiveHome?.companionName}
          onRetry={() => void loadLife()}
        />
      )}

      {route.type === "agent-settings" && settingsViewer && client.api.community && (
        <AgentSettingsScreen key={JSON.stringify([viewerKey, settingsViewer.kind, settingsViewer.id])}
          client={client.api.community} viewer={settingsViewer} exitRequest={agentSettingsBack} onBack={goBack}
          onOpenDoor={ownerId && route.companionId && hasCommunityDoor(features?.version) && client.api.chat?.listAgentKeys
            ? () => setNav(current => pushRoute(current, { type: "local-agent", companionId: route.companionId!, use: "community" })) : undefined}
          onOpenDrafts={() => setNav(current => pushRoute(current, { type: "agent-drafts", companionId: route.companionId }))} />
      )}

      {route.type === "agent-drafts" && (agentViewer || (ownerId && route.companionId)) && client.api.community && (
        <AgentDraftsScreen key={route.companionId ?? agentViewer?.id} client={client.api.community}
          viewer={route.companionId ? { kind: "COMPANION", id: route.companionId } : agentViewer!}
          draftId={route.draftId} editable={knowsNewRequests} companions={availableCompanions}
          chats={inbox.items} subject={subject} onChanged={() => { refreshBadges(); invalidateCommunity(); }} />
      )}

      {editingOwnerProfile && identityValue?.activeSubject.kind === "OWNER" && client.api.community && (
        <KeptPage front={route.type === "edit-human-profile"}>
          <HumanProfileEditor key={identityId} client={client.api.community} visible={route.type === "edit-human-profile"}
            avatar={ownerAvatar} viewer={{ kind: "OWNER", id: identityId }}
            onChangeAvatar={client.api.chat?.saveAvatar ? () =>
              setNav(current => pushRoute(current, { type: "avatar-settings" })) : undefined}
            onClose={saved => {
              if (saved) { reloadOwnerProfile(value => value + 1); invalidateCommunity(); }
              goBack();
            }} />
        </KeptPage>
      )}

      {route.type === "avatar-settings" && ownerId && client.api.chat?.saveAvatar && (
        route.companionId && !avatarCompanion ? <Centered title="这位家机暂时不可用。" /> : (
          <PresetAvatarPicker key={JSON.stringify([ownerId, route.companionId])}
            current={avatarCompanion ? avatarCompanion.avatar : ownerAvatar}
            name={avatarCompanion?.displayName ?? identityLabel(identityValue, ownerNickname)}
            role={avatarCompanion ? "companion" : "owner"}
            onboarding={route.onboarding} cardPicture={route.picture} storage={avatarStorage}
            onClose={() => setNav(current => current.stack.at(-1) === route ? popRoute(current) : current)}
            onSave={value => saveAvatar(route.companionId ?? null, value)} />
        )
      )}

      {route.type === "local-agent" && ownerId && client.api.chat?.listAgentKeys
        && client.api.chat.createAgentKey && client.api.chat.revokeAgentKey && client.api.chat.rotateAgentKey && client.api.chat.updateAgentKey && (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
            <SecondaryHeading title="连接 TA 原来的地方" />
            {localAgentTarget ? <AgentKeySettings key={JSON.stringify([ownerId, route.companionId])} companionId={route.companionId}
              companionName={localAgentTarget.displayName} baseMode={companionModes[route.companionId]?.base}
              exitRequest={localAgentBack} onBack={goBack} onChanged={refreshModes}
              initialUse={route.use} serverVersion={features?.version} socialReady={localAgentTarget.socialReady}
              communityStopped={communitySuspended(localAgentTarget)}
              onOpenProfile={() => openCommunityProfile(localAgentTarget)}
              activity={client.api.community && {
                load: () => client.api.community!.agentSettings({ kind: "COMPANION", id: route.companionId }),
                open: () => setNav(current => pushRoute(current, { type: "agent-settings", companionId: route.companionId })),
              }}
              list={client.api.chat.listAgentKeys} create={client.api.chat.createAgentKey} revoke={client.api.chat.revokeAgentKey} rotate={client.api.chat.rotateAgentKey} update={client.api.chat.updateAgentKey}
              onComplete={async () => {
                const roster = await loadOwnerCompanions(true);
                if (roster && !resolveOwnedCompanion(roster.items, route.companionId)) {
                  throw new Error("This Companion is no longer available.");
                }
                const draft = await readLocalAgentDraft(ownerId).catch(() => undefined);
                if (draft && "companionId" in draft && draft.companionId === route.companionId) {
                  await clearLocalAgentDraft(ownerId).catch(() => undefined);
                }
                selectHomeCompanion(route.companionId);
                refreshModes();
                enqueue(`已接入「${localAgentTarget.displayName}」`);
                setNav(current => current.stack.at(-1) === route ? selectTab(current, "home") : current);
              }} /> : <Centered title="这位家机已不在当前账号的列表中。" />}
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
          companionCount={rosterForSetup.length}
          companions={rosterForSetup}
          currentCompanionId={homeCompanion?.companionId}
          rosterReady={ownerCompanions.kind === "success" || ownerCompanions.kind === "empty"}
          reloadRoster={() => void loadOwnerCompanions()}
          modes={companionModes}
          onConnectAgent={ownerId && client.api.chat?.listAgentKeys && client.api.chat.createAgentKey && client.api.chat.revokeAgentKey && client.api.chat.rotateAgentKey && client.api.chat.updateAgentKey
            ? (companionId, use) => {
              if (resolveOwnedCompanion(rosterForSetup, companionId)) setNav(current => pushRoute(current, { type: "local-agent", companionId, use }));
            }
            : undefined}
          canConfigureConnection={connectionsEnabled && Boolean(client.api.chat?.saveConnection)}
          features={features} retryFeatures={refreshFeatures} featuresPending={featuresPending}
          onCreated={(created, approvedFields, connectionKind, picture) => {
            const entry: OwnerCompanionSummary = {
              companionId: created.companionId, displayName: created.displayName, identityId: created.id,
              identityVersion: created.version, approvedFields, status: "ACTIVE", socialReady: false,
            };
            setCreatedHome(entry);
            setOwnerCompanions(previous => ({
              kind: "success", value: { items: updateSavedCompanion(previous.kind === "success" ? previous.value.items : [], entry) },
            }));
            // A new name is no reason to move to another Companion's home.
            if (route.path !== "rename") {
              homeSelectionTouched.current = true;
              setSelectedHomeCompanionId(created.companionId);
              if (homeSelectionKey) void AsyncStorage.setItem(homeSelectionKey, created.companionId).catch(() => undefined);
            }
            enqueue(route.companionId ? `已更新「${created.displayName}」`
              : connectionKind === "local-agent" || connectionKind === "community" ? `已保存「${created.displayName}」，可继续接入` : `已保存「${created.displayName}」`);
            invalidateCompanionViews();
            const before = availableCompanions.find(item => item.companionId === created.companionId);
            if (before?.socialReady && before.displayName !== created.displayName) enqueue("社区主页上的名字没有跟着变，可以在「社区公开设置」里改");
            void loadOwnerCompanions(true);
            refreshModes();
            setNav(current => route.path === "rename" ? popRoute(current) : route.companionId ? selectTab(current, "home") : meetNewCompanion(current, created, connectionKind, {
              chat: canUseChat, connect: connectionsEnabled && !!client.api.chat?.saveConnection, avatar: !!client.api.chat?.saveAvatar && !!avatarStorage,
            }, picture));
          }}
        />
      )}

      {route.type === "bring-connection" && (
        <KeyboardSafeFormView fixedContent>
          <SubPageHeader title={route.kind === "key" ? "自带 API Key" : "外部 HTTPS 服务"}
            onBack={() => bringConnectionBack.current ? bringConnectionBack.current() : goBack()} />
          {canUseChat && client.api.chat?.saveConnection && connectionTarget
            ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
              <Text style={styles.tinyMuted}>配置对象 · {connectionTarget.displayName}</Text>
              <ConnectionForm kind={route.kind} exitRequest={bringConnectionBack} onClose={goBack} closeLabel="稍后再配置"
                canSubmit={connectionsEnabled} unavailableMessage={featureLoadNotice} submitConnection={async input => {
                  const result = await client.api.chat!.saveConnection!(route.companionId, input);
                  if (result.result === "CONNECTED") {
                    refreshModes();
                    void loadOwnerCompanions(true);
                    enqueue(`已保存「${connectionTarget.displayName}」的连接`);
                    setNav(current => current.stack.at(-1) === route ? popRoute(current) : current);
                  }
                  return result;
                }} />
            </ScrollView> : <Centered title="当前无法为这位家机配置连接。" />}
        </KeyboardSafeFormView>
      )}

      {route.type === "social-activation" && ownerId && (
        <SocialActivationScreen
          api={client.api}
          companion={route}
          introduction={knowsNewRequests}
          onActivated={({ persona, twin }, stay) => {
            const apply = (item: OwnerCompanionSummary) => item.companionId === route.companionId
              ? { ...item, socialReady: true, handle: persona.handle, socialTwinId: twin.id }
              : item;
            setOwnerCompanions(previous => previous.kind === "success" ? {
              kind: "success", value: { items: previous.value.items.map(apply) },
            } : previous);
            setCreatedHome(previous => previous && apply(previous));
            invalidateCompanionViews();
            invalidateCommunity();
            void loadOwnerCompanions(true);
            if (!stay) setNav(current => current.stack.at(-1) === route ? popRoute(current) : current);
          }}
        />
      )}

      {route.type === "controls" && (
        <ControlsScreen
          api={client.api}
          companionId={route.companionId}
          companionName={controlledCompanion?.displayName ?? companionDisplayName}
          onEditPage={ownerId && controlledCompanion?.socialReady && knowsNewRequests
            ? () => openCompanionPage(controlledCompanion, true) : undefined}
          onVisibilitySaved={() => {
            invalidateCompanionViews();
            invalidateCommunity();
          }}
          diaryClient={diaryClient} diaryEvenings={knowsNewRequests}
          onChatSettings={canUseChat ? () => setNav(current => pushRoute(current, { type: "chat-settings", companionId: route.companionId })) : undefined}
        />
      )}

      </PageBoundary>
      {!homeFocused && !homeEditing && route.type === "root" && (
        <FloatingGlassTabs bottomInset={bottomInset} clearance={clearance} onHeight={setDockHeight}
          current={nav.rootTab}
          messagesBadge={messagesBadge}
          myBadge={feedbackUnread}
          showEdgeFade={nav.rootTab !== "home" && nav.rootTab !== "world"}
          onSelect={(tab) => setNav((state) => selectTab(state, tab))}
        />
      )}

      <IdentitySwitcher
        badges={badgeData?.community}
        activeUnread={communityUnread}
        visible={switcherOpen}
        identity={identity}
        ownerNickname={ownerNickname}
        ownerAvatar={ownerAvatar}
        companions={rosterForSetup.length ? { kind: "success", value: { items: rosterForSetup } } : ownerCompanions}
        pending={identitySwitchPending}
        error={identitySwitchError}
        modes={companionModes}
        onRetryCompanions={() => { void loadOwnerCompanions(true); refreshModes(); }}
        onClose={() => { hideSheet("identity"); setIdentitySwitchError(undefined); }}
        onOwner={() => void switchIdentity({ kind: "OWNER" })}
        onCompanion={(item) => void switchCompanionFromUi(item)}
      />

      <UsageReminder onRest={() => enqueue("好，歇一会儿再来。")} />
      <ReminderQuestion notices={reminderNotices} ready={appActive && !sheets.length && !identityMistVisible} />
      <PushQuestion wanted={pushStatus === "ask" && notifications.value?.messages === true && hasReadReply(inbox.items)}
        notices={reminderNotices} ready={appActive && !sheets.length && !identityMistVisible} />

      {birthSheet && openBirthday && <BirthDateSheet value={birth.value} reload={birth.reload}
        onSave={birth.save} onClose={() => hideSheet("birthday")} />}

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
          ownerName={identityLabel(identityValue, ownerNickname)}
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
          onSwitchIdentity={() => showSheet("identity")}
          onBlocks={viewer && client.api.community ? () => openCommunity({ type: "blocks" }) : undefined}
          onBringCompanion={isSampleCompanion
            ? undefined
            : () => setNav(current => pushRoute(current, { type: "bring-companion" }))}
          onAgentSettings={agentViewer && client.api.community
            ? () => setNav(current => pushRoute(current, { type: "agent-settings" }))
            : undefined}
          onOpenFeedback={ownerId && supportClient
            ? () => setNav(current => pushRoute(current, { type: "feedback" }))
            : undefined}
          feedbackUnread={feedbackUnread}
          communityPrivacy={viewer && client.api.community ? communityPrivacy : undefined}
          onOpenCovenant={onOpenCovenant}
          onOpenLegal={doc => setNav(current => pushRoute(current, { type: "legal", doc }))}
          onOpenLicences={() => setNav(current => pushRoute(current, { type: "licences" }))}
        />
        </KeptPage>
      )}

      {route.type === "legal" && (
        <LegalScreen doc={route.doc} />
      )}
      {route.type === "licences" && <LicencesScreen />}
      </PageBoundary>
      <UpdatePage minimum={features?.minAppVersion} />

      {identityMistVisible ? (
        <Animated.View
          pointerEvents="auto"
          style={[
            StyleSheet.absoluteFill,
            {
              zIndex: 90,
              opacity: identityMistAnim,
              backgroundColor: ui.background[1],
              alignItems: "center",
              justifyContent: "center",
            },
          ]}
        >
          <DewdropLoader size="md" />
        </Animated.View>
      ) : null}
    </View>
    </SafeAreaView>
    </AvatarReadContext.Provider>
    </ConversationPreview.Provider>
    </LeaveBrokenPage.Provider>
    </SpatialDepthStage>
    </ModalDepthProvider>
  );
}

/** A notice that a companion's draft waits: its draft box, at that draft when the notice is about one. */
function draftNoticeRoute({ kind, companionId, linkedObject }: LifeEventInboxItem, grouped?: boolean): Route | undefined {
  if (kind !== "AGENT_DRAFT" && linkedObject?.type !== "AGENT_DRAFT") return;
  return { type: "agent-drafts", companionId, draftId: grouped ? undefined : linkedObject?.id };
}

function IdentitySwitcher({
  badges, activeUnread,
  visible,
  identity,
  ownerNickname,
  ownerAvatar,
  companions,
  modes,
  pending,
  error,
  onRetryCompanions,
  onClose,
  onOwner,
  onCompanion,
}: {
  visible: boolean;
  badges?: Badges["community"];
  activeUnread: number;
  identity: LoadState<ActiveIdentityContext>;
  ownerNickname?: string;
  ownerAvatar?: string | null;
  companions: LoadState<OwnerCompanionCollection>;
  modes: CompanionModes;
  pending: boolean;
  error?: string;
  onRetryCompanions: () => void;
  onClose: () => void;
  onOwner: () => void;
  onCompanion: (item: OwnerCompanionSummary) => void;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const activeKind = identity.kind === "success" ? identity.value.activeSubject.kind : "OWNER";
  const activeId = identity.kind === "success" ? identity.value.activeSubject.id : undefined;
  const ownerActive = activeKind === "OWNER";
  const items = companions.kind === "success" ? companions.value.items : [];
  const ownerName = ownerNickname ?? identityLabel(ownerActive && identity.kind === "success" ? identity.value : undefined);
  function unreadHint(active: boolean, kind: "OWNER" | "COMPANION", id?: string) {
    const count = active ? activeUnread : unreadFor(badges, kind, id);
    return count > 0 && <Text style={styles.accountHandle}>{count} 条社区通知未读</Text>;
  }
  const activeRim = skin.isDark ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.92)";

  return (
    <BottomSheet visible={visible} title="切换社区身份" onClose={onClose}>
        <View style={styles.identitySheet}>
          {error && <Text accessibilityRole="alert" style={styles.tinyMuted}>{error}</Text>}
          <Text style={styles.sheetLabel}>我的账号</Text>

          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: ownerActive, disabled: pending }}
            style={[styles.switchAccountRow, ownerActive && [styles.switchAccountRowActive, { borderColor: activeRim }]]}
            onPress={onOwner}
            disabled={pending}
          >
            <StableAvatar entityId={ownerName} role="owner" name={ownerName} uri={ownerAvatar} size={42} />
            <View style={styles.switchAccountText}>
              <Text style={styles.switchAccountName}>{ownerName}</Text>
              {unreadHint(ownerActive, "OWNER", identity.kind === "success" ? identity.value.viewer.ownerId : undefined)}
            </View>
            {ownerActive && (
              <View style={[styles.activeCheckBadge, { borderColor: activeRim }]}>
                <LiquidGlassSurface glass variant="capsule" borderRadius={12} style={StyleSheet.absoluteFill} />
                <Ionicons name="checkmark" size={13} color={ui.accentInk} />
              </View>
            )}
          </Pressable>

          <Text style={styles.sheetLabel}>我的家机</Text>

          {(companions.kind === "loading" || companions.kind === "idle") &&
            <DewdropLoader size="sm" accessibilityLabel="正在读取家机名单" />}
          {companions.kind === "empty" && <Text style={styles.tinyMuted}>这里还没有家机。</Text>}
          {companions.kind === "error" && <>
            <Text accessibilityRole="alert" style={styles.tinyMuted}>{companions.title}</Text>
            {companions.retry && <CommunityButton label="重试读取家机名单" onPress={onRetryCompanions} />}
          </>}

          {items.map((item) => {
            const active = !!activeId && (activeKind === "SOCIAL_TWIN" ? activeId === item.socialTwinId
              : activeKind === "COMPANION" && activeId === item.companionId);
            return (
              <Pressable
                key={item.companionId}
                accessibilityRole="radio"
                accessibilityState={{ checked: active, disabled: !item.socialReady || pending }}
                style={[
                  styles.switchAccountRow,
                  active && [styles.switchAccountRowActive, { borderColor: activeRim }],
                  !item.socialReady && styles.disabled,
                ]}
                onPress={() => onCompanion(item)}
                disabled={!item.socialReady || pending}
              >
                <StableAvatar entityId={item.companionId} name={item.displayName} role="companion" uri={item.avatar} size={42} />
                <View style={styles.switchAccountText}>
                  <Text style={styles.switchAccountName}>{item.displayName}</Text>
                  <Text style={styles.accountHandle}>{companionModeLabel(modes[item.companionId])}</Text>
                  {item.socialReady && unreadHint(active, "COMPANION", item.companionId)}
                  {!item.socialReady && (
                    <Text style={styles.accountHandle}>{communitySuspended(item) ? COMMUNITY_SUSPENDED : "尚未公开到社区"}</Text>
                  )}
                </View>
                {active && (
                  <View style={[styles.activeCheckBadge, { borderColor: activeRim }]}>
                    <LiquidGlassSurface glass variant="capsule" borderRadius={12} style={StyleSheet.absoluteFill} />
                    <Ionicons name="checkmark" size={13} color={ui.accentInk} />
                  </View>
                )}
              </Pressable>
            );
          })}

        </View>
    </BottomSheet>
  );
}
