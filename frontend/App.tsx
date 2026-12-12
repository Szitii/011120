import { BirthDateSheet } from "./src/auth/BirthDateSheet";
import { useBirthDate } from "./src/auth/useBirthDate";
import { DmInbox, DmThread } from "./src/dms/DmScreens";
import { createSocialPreview } from "./src/adapters/social-preview";
import { dmEnabled } from "./src/dms/permission";
import { openPushDestination, pushDestination } from "./src/push/destination";
import { usePushRegistration, usePushResponses } from "./src/push/usePush";
import { SubPageHeader } from "./src/components/SubPageHeader";
import type { BeginNoticeRead, NoticeReadSource } from "./src/messages/notice-read";
import { AgentKeySettings } from "./src/chat/AgentKeySettings";
import type { HomeChange } from "../contracts/chat";
import { HomeWeekDetail } from "./src/home/HomeRecap";
import { ImportantDaysScreen } from "./src/home/ImportantDaysScreen";
import { HomeMemorySettings } from "./src/chat/MemorySettings";
import { CommunityTransition } from "./src/community/CommunityTransition";
import { CovenantSheet } from "./src/community/CovenantSheet";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CommunityRequestScope } from "./src/community/request-scope";
import { createChatDraftStore } from "./src/chat/draftStore";
import type { Badges, PlatformFeatures } from "../contracts/chat";
import { useAppIsActive } from "./src/state/useAppIsActive";
import { ConnectionBanner } from "./src/state/ConnectionBanner";
import { ConnectionForm } from "./src/onboarding/ConnectionForm";
import { companionModeLabel, resolveOwnedCompanion, updateSavedCompanion, type CompanionModes } from "./src/onboarding/companion-setup";
import { useCompanionModes } from "./src/onboarding/useCompanionModes";
import { clearLocalAgentDraft, readLocalAgentDraft } from "./src/onboarding/localAgentDraft";
import { BringCompanionScreen } from "./src/onboarding/BringCompanionScreen";
import { useThemedStyles } from "./src/theme/SkinProvider";
import type { UiPalette } from "./src/theme/skinTokens";
import { DreamcoreGlassSplash, preloadJellyfishArtwork, SPLASH_FIRST_FRAME } from "./src/components/splash";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Animated,
  Easing,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { createClientBootstrap, type ClientBootstrap } from "./src/adapters";
import { ApiProblemError, RealApiAdapter, safeClientMessage } from "./src/adapters/real-api";
import { AccountGate } from "./src/auth/AccountGate";
import type { AccountBinding, SelfServiceResult } from "./src/auth/account-session";
import type { ActorContext, CommunityPost, CommunityProfile } from "../contracts/community";
import { AuthPostImage, CommunityButton, SecondaryHeading } from "./src/community/components";
import { ChatSettingsScreen } from "./src/chat/ChatSettingsScreen";
import { FeedbackScreen } from "./src/feedback/FeedbackScreen";
import { supportsSupport } from "./src/feedback/support";
import { CreateGroupScreen } from "./src/messages/CreateGroupScreen";
import { ComposePostScreen } from "./src/community/ComposePostScreen";
import { prependFeedPost, removeOptimisticPost, replaceOptimisticPost } from "./src/community/postReactionStore";
import { TopGlassToast } from "./src/components/TopGlassToast";
import { CommunityScreen, type ManagedProfileActions } from "./src/community/CommunityScreen";
import { CommunitySearchScreen } from "./src/community/CommunitySearchScreen";
import { SkillHallScreen } from "./src/community/SkillHallScreen";
import { supportsSkillHall } from "./src/community/skill-hall";
import { AgentDraftsScreen } from "./src/community/AgentDraftsScreen";
import { AgentSettingsScreen } from "./src/community/AgentSettingsScreen";
import { CommunityFollowList, type FollowDirection } from "./src/community/CommunityFollowList";
import { isAgentViewer, type CommunityClient } from "./src/community/client";
import { HumanProfileEditor } from "./src/community/HumanProfileEditor";
import Ionicons from "@expo/vector-icons/Ionicons";
import type {
  ActiveIdentityContext,
  CompanionProfile,
  EncounterDetail,
  LifeContinuityCollection,
  LifeContinuityItem,
  OwnerCompanionCollection,
  OwnerCompanionSummary,
  WorldCollection,
  WorldItem,
} from "./src/contracts";
import { ViewerSensitiveCache } from "./src/state/cache";
import { toStage1MediaPresentation } from "./src/media";
import {
  ControlsScreen,
  SocialActivationScreen,
} from "./src/stage1-surfaces";
import {
  initialNavigationState,
  popRoute,
  openHistoryResult,
  pushRoute,
  saveScroll,
  scrollKey,
  selectTab,
  type NavigationState,
  type RootTab,
  type Route,
  type CommunityTarget,
} from "./src/state/navigation";
import { SkinProvider, useSkin } from "./src/theme/SkinProvider";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW } from "./src/theme/layoutTokens";
import { AmbientBackdrop } from "./src/components/AmbientBackdrop";
import { ProfileContentHeader, type ProfileContentTab } from "./src/components/ProfileContentHeader";
import { LiquidGlassSurface } from "./src/components/LiquidGlassSurface";
import { ProgressiveBlurEdge } from "./src/components/ProgressiveBlurEdge";
import { BottomSheet } from "./src/components/BottomSheet";
import { AvatarReadContext } from "./src/components/PixelAvatar";
import { StableAvatar } from "./src/components/StableAvatar";
import { ProfileCompanionRail } from "./src/components/ProfileCompanionRail";
import type { ChatClient } from "./src/chat/client";
import { useReducedMotion } from "./src/theme/motionTokens";
import { UnifiedProfileView } from "./src/components/UnifiedProfileView";
import { PresetAvatarPicker } from "./src/components/PresetAvatarPicker";
import { FloatingGlassTabs } from "./src/components/FloatingGlassTabs";
import { AppHeader } from "./src/components/AppHeader";
import { DewdropLoader } from "./src/components/DewdropLoader";
import { GlassEmptyState } from "./src/components/GlassEmptyState";
import { DewdropAtmosphere } from "./src/components/DewdropAtmosphere";
import { TabDepthTransition } from "./src/components/TabDepthTransition";
import { opticalCapsulePadding } from "./src/components/OpticalCapsule";
import { hapticImpactMedium } from "./src/utils/haptics";
import { ModalDepthProvider, SpatialDepthStage } from "./src/state/modalDepth";
import { PressableScale } from "./src/components/PressableScale";
import { PrivateHomeScreen } from "./src/home/PrivateHomeScreen";
import { MessagesHeaderActions, MessagesScreen } from "./src/messages/MessagesScreen";
import type { ChatPreferenceMap } from "./src/messages/chat-preferences";
import { NewMessageBanner } from "./src/messages/NewMessageBanner";
import { chatUnreadTotal, isCurrentConversation } from "./src/messages/conversation-summary";
import { useConversationInbox } from "./src/messages/useConversationInbox";
import { AlbumScreen } from "./src/album/AlbumScreen";
import { addAlbumQuote } from "./src/album/store";
import { DiaryScreen } from "./src/diary/DiaryScreen";
import { ChatScreen } from "./src/chat/ChatScreen";
import { ChatHistorySearch } from "./src/chat/ChatHistorySearch";
import { LegalScreen } from "./src/settings/LegalScreen";
import { useCommunityPrivacy, type CommunityPrivacy } from "./src/community/privacy-preferences";
import { SettingsScreen } from "./src/settings/SettingsScreen";

type LoadState<T> =
  | { kind: "idle" | "loading" }
  | { kind: "success"; value: T }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean; suspended?: boolean };


const DRAFT_SAVED_NOTICE_MS = 2800;

const LOCAL_PREVIEW_IMAGES: Record<string, number> = {
  "rainy-cafe": require("./assets/post-rainy-cafe.jpg"),
  "night-desk": require("./assets/post-night-desk.jpg"),
  "cute-room": require("./assets/room-cute-flat.jpg"),
};

function formatDate(value: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return new Date(value).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function identityLabel(identity?: ActiveIdentityContext, ownerNickname?: string): string {
  const subject = identity?.activeSubject;
  const name = subject?.presentation.displayName.trim();
  if (subject?.kind === "OWNER") return ownerNickname?.trim() || (name !== "Owner" && name) || "账号";
  return name || (subject ? "家机" : "账号");
}

export default function App() {
  return (
    <SkinProvider>
      <StartupShell />
    </SkinProvider>
  );
}

function StartupShell() {
  const { skinHydrated, skin } = useSkin();
  const systemDark = useColorScheme() === "dark";
  const [ready, setReady] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashLeaving, setSplashLeaving] = useState(false);
  const splashBlocksApp = splashVisible && !splashLeaving;
  const startSplashExit = useCallback(() => setSplashLeaving(true), []);
  const onStartupReady = useCallback(() => setReady(true), []);
  const closeSplash = useCallback(() => setSplashVisible(false), []);
  const shellColor = skinHydrated ? skin.background[0] : SPLASH_FIRST_FRAME;

  useEffect(() => {
    void preloadJellyfishArtwork().catch(() => undefined);
  }, []);

  return <View style={[startupStyles.root, { backgroundColor: shellColor }]}>
    <View style={[startupStyles.root, !skinHydrated && startupStyles.hidden]}
      pointerEvents={splashBlocksApp ? "none" : "auto"}
      accessibilityElementsHidden={splashBlocksApp}
      importantForAccessibility={splashBlocksApp ? "no-hide-descendants" : "auto"}
      aria-hidden={splashBlocksApp}>
      <AppShell onStartupReady={onStartupReady} />
    </View>
    {splashVisible && <StatusBar style={(skinHydrated ? skin.isDark : systemDark) ? "light" : "dark"} />}
    {skinHydrated && splashVisible && <DreamcoreGlassSplash ready={ready} onExitStart={startSplashExit} onDismiss={closeSplash} />}
  </View>;
}

const startupStyles = StyleSheet.create({ root: { flex: 1 }, hidden: { opacity: 0 } });

function AppShell({ onStartupReady }: { onStartupReady: () => void }) {
  const bootstrap = useMemo(() => {
    try {
      return { value: createClientBootstrap() } as const;
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "Client configuration error",
      } as const;
    }
  }, []);

  useEffect(() => { if ("error" in bootstrap) onStartupReady(); }, [bootstrap, onStartupReady]);

  if ("error" in bootstrap) {
    return <Centered title="Client configuration required" body={bootstrap.error} />;
  }
  const config = bootstrap.value;
  if (config.dataMode !== "real") return <WorldApp client={config} onStartupReady={onStartupReady} isMockMode={config.dataMode === "mock"} />;

  return <AccountGate config={config} onStartupReady={onStartupReady}>
    {(account, onSignOut, onHomeVisualReady) => <SignedInWorld key={account.generation}
      baseUrl={config.baseUrl} supabaseUrl={config.supabaseUrl} publishableKey={config.publishableKey}
      account={account} onSignOut={onSignOut} onStartupReady={onStartupReady} onHomeVisualReady={onHomeVisualReady} />}
  </AccountGate>;
}

function SignedInWorld({ baseUrl, supabaseUrl, publishableKey, account, onSignOut, onStartupReady, onHomeVisualReady }: {
  baseUrl: string;
  supabaseUrl: string;
  publishableKey: string;
  account: AccountBinding;
  onSignOut: () => void;
  onStartupReady: () => void;
  onHomeVisualReady?: () => void;
}) {
  const [covenant, setCovenant] = useState<"write" | "read">();
  const client = useMemo(
    () => ({ api: new RealApiAdapter({ baseUrl, supabaseUrl, publishableKey, session: account.tokens,
      onCovenantRequired: () => setCovenant("write") }) }),
    [baseUrl, supabaseUrl, publishableKey, account],
  );
  return <>
    <WorldApp
      client={client}
      onStartupReady={onStartupReady}
      onHomeVisualReady={onHomeVisualReady}
      onOpenCovenant={() => setCovenant("read")}
      isMockMode={false}
      account={{ email: account.email, signOut: onSignOut, updatePassword: account.updatePassword, closeAccount: account.closeAccount,
        pendingBirthDate: account.pendingBirthDate, clearPendingBirthDate: account.clearPendingBirthDate }}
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

function WorldApp({ client, account, isMockMode, onOpenCovenant, onStartupReady, onHomeVisualReady }: {
  onStartupReady: () => void;
  onHomeVisualReady?: () => void;
  onOpenCovenant?: () => void;
  client: ClientBootstrap;
  isMockMode: boolean;
  account?: {
    email?: string;
    signOut: () => void;
    updatePassword?: (password: string) => Promise<SelfServiceResult>;
    closeAccount?: AccountBinding["closeAccount"];
    pendingBirthDate?: AccountBinding["pendingBirthDate"];
    clearPendingBirthDate?: AccountBinding["clearPendingBirthDate"];
  };
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui } = useSkin();
  const [cache] = useState(() => new ViewerSensitiveCache());
  const [chatDrafts] = useState(() => createChatDraftStore());
  const [nav, setNav] = useState<NavigationState>(initialNavigationState);
  const [identity, setIdentity] = useState<LoadState<ActiveIdentityContext>>({ kind: "loading" });
  const [identityRevision, setIdentityRevision] = useState(0);
  const [world, setWorld] = useState<LoadState<WorldCollection>>({ kind: "idle" });
  const [encounterResult, setEncounterResult] = useState<{ key: string; state: LoadState<EncounterDetail> }>();
  const [profileResult, setProfileResult] = useState<{ key: string; state: LoadState<CompanionProfile> }>();
  const [life, setLife] = useState<{ key: string; state: LoadState<LifeContinuityCollection> }>();
  const lifeRequest = useRef(0);
  const [ownerCompanions, setOwnerCompanions] = useState<LoadState<OwnerCompanionCollection>>({ kind: "idle" });
  const [reducedMotion, setReducedMotion] = useState(false);
  const [momentMode, setMomentMode] = useState(false);
  const [identitySwitchPending, setIdentitySwitchPending] = useState(false);
  const identitySwitchBusy = useRef(false);
  const [identitySwitchError, setIdentitySwitchError] = useState<string>();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [identityMistVisible, setIdentityMistVisible] = useState(false);
  const identityMistAnim = useRef(new Animated.Value(0)).current;
  const [identityToastText, setIdentityToastText] = useState<string>();
  const identityToastAnim = useRef(new Animated.Value(0)).current;
  const identityToastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    if (identityToastTimer.current) clearTimeout(identityToastTimer.current);
  }, []);
  const [companionDisplayName, setCompanionDisplayName] = useState("我的家机");
  const [communityRevision, setCommunityRevision] = useState(0);
  const [draftSaved, setDraftSaved] = useState<{ viewerKey: string }>();
  const [publishToast, setPublishToast] = useState("");
  useEffect(() => {
    if (!draftSaved) return;
    const timeout = setTimeout(() => setDraftSaved(undefined), DRAFT_SAVED_NOTICE_MS);
    return () => clearTimeout(timeout);
  }, [draftSaved]);
  const invalidateCommunity = useCallback(() => setCommunityRevision(value => value + 1), []);
  const [companionDeleteRevision, setCompanionDeleteRevision] = useState(0);
  const localAgentBack = useRef<(() => void) | null>(null);
  const bringConnectionBack = useRef<(() => void) | null>(null);
  const [setupNotice, setSetupNotice] = useState("");
  const clearSetupNotice = useCallback(() => setSetupNotice(""), []);
  const [createdHome, setCreatedHome] = useState<OwnerCompanionSummary>();
  const [selectedHomeCompanionId, setSelectedHomeCompanionId] = useState<string>();
  const ownerCompanionsRequest = useRef(0);
  const worldScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const route = nav.stack[nav.stack.length - 1] ?? {
    type: "root" as const,
    tab: "world" as const,
  };
  useEffect(() => {
    if (identity.kind === "success" || identity.kind === "error") onStartupReady();
    if (identity.kind === "error") onHomeVisualReady?.();
    if (identity.kind === "success" && !client.api.community) {
      onHomeVisualReady?.();
    }
  }, [client.api.community, identity.kind, onHomeVisualReady, onStartupReady]);
  const identityValue = identity.kind === "success" ? identity.value : undefined;
  const identityId = identityValue?.activeSubject.id ?? "anonymous";
  const subject = identityValue?.activeSubject;
  const viewer = subject && { kind: subject.kind, id: subject.id };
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
  const editingOwnerProfile = route.type === "edit-human-profile"
    || (route.type === "avatar-settings" && nav.stack.at(-2)?.type === "edit-human-profile");
  const ownerId = viewer?.kind === "OWNER" && !identitySwitchPending ? identityValue?.viewer.ownerId : undefined;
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
  const homeCompanion = ownerId ? (
    availableCompanions.find(item => item.companionId === selectedHomeCompanionId)
    ?? (createdHome?.companionId === selectedHomeCompanionId ? createdHome : undefined)
    ?? availableCompanions[0]
    ?? createdHome
  ) : undefined;
  useEffect(() => {
    if (!homeSelectionLoaded || !ownerId || !homeSelectionKey
      || (ownerCompanions.kind !== "success" && ownerCompanions.kind !== "empty")) return;
    const next = homeCompanion?.companionId;
    if (selectedHomeCompanionId === next) return;
    setSelectedHomeCompanionId(next);
    void (next ? AsyncStorage.setItem(homeSelectionKey, next) : AsyncStorage.removeItem(homeSelectionKey)).catch(() => undefined);
  }, [homeSelectionLoaded, ownerId, homeSelectionKey, ownerCompanions.kind, homeCompanion?.companionId, selectedHomeCompanionId]);
  const worldVisible = route.type === "root" && route.tab === "world";
  const communitySearchVisible = route.type === "community-search";
  const communitySearchInStack = nav.stack.some(item => item.type === "community-search");
  const activeCommunitySearchRoute = nav.stack
    .filter((item): item is Extract<Route, { type: "community-search" }> => item.type === "community-search")
    .at(-1);
  const skillHallRoute = nav.stack.filter(item => item.type === "skill-hall").at(-1);
  const skillHallClient = ownerId && supportsSkillHall(client.api.chat) ? client.api.chat : undefined;
  const homeScope = ownerId && homeCompanion ? { ownerId, companionId: homeCompanion.companionId } : undefined;
  const diaryClient = viewer?.kind === "OWNER" && !identitySwitchPending ? client.api.diary : undefined;
  const profileTarget = route.type === "community-target" && route.target.type === "profile" ? route.target : undefined;
  const managedCompanion = ownerId && profileTarget?.companionId
    ? availableCompanions.find(item => item.companionId === profileTarget.companionId)
      ?? (createdHome?.companionId === profileTarget.companionId ? createdHome : undefined)
    : undefined;
  const profileId = profileTarget?.companionId && !managedCompanion ? profileTarget.companionId
    : route.type === "root" && route.tab === "my" && viewer?.kind === "COMPANION" ? viewer.id
    : undefined;
  const encounterId = route.type === "encounter" ? route.encounterId : undefined;
  const viewerKey = `${viewer?.kind}:${identityId}`;
  const [communityAuthor, setCommunityAuthor] = useState<{ viewerKey: string; profile?: CommunityProfile }>();
  const syncCommunityAuthor = useCallback((profile?: CommunityProfile) => {
    setCommunityAuthor({ viewerKey, profile });
  }, [viewerKey]);
  const feedAuthor = communityAuthor?.viewerKey === viewerKey ? communityAuthor.profile : undefined;
  const [myContentSelection, setMyContentSelection] = useState<{ viewerKey: string; tab: ProfileContentTab }>();
  const myContentTab = myContentSelection?.viewerKey === viewerKey ? myContentSelection.tab : "posts";
  const archiveHome = route.type === "life-archive" ? route.home : undefined;
  const lifeKey = route.type === "life-archive" && (!archiveHome || archiveHome.companionId === homeScope?.companionId)
    ? JSON.stringify([viewerKey, archiveHome?.companionId]) : undefined;
  const homeVisible = route.type === "root" && route.tab === "home";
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
  const [homeSwitcherOpen, setHomeSwitcherOpen] = useState(false);
  useEffect(() => {
    setHomeSwitcherOpen(false);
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
  const avatarMedia = client.api.community;
  const avatarStorage = avatarMedia?.uploadPostMedia && avatarMedia.deletePostMedia
    ? { uploadPostMedia: avatarMedia.uploadPostMedia, deletePostMedia: avatarMedia.deletePostMedia } : undefined;
  const readAvatar = avatarMedia?.readAvatar;
  const avatarReader = useMemo(() => authenticatedOwner && appActive && readAvatar
    ? { scope: JSON.stringify([authenticatedOwner, viewerKey]), read: readAvatar }
    : null, [authenticatedOwner, appActive, readAvatar, viewerKey]);
  const [ownerProfile, setOwnerProfile] = useState<{ id: string; name?: string; avatar: string | null }>();
  const ownProfile = ownerProfile?.id === authenticatedOwner ? ownerProfile : undefined;
  const ownerNickname = ownProfile?.name;
  const ownerAvatar = ownProfile ? ownProfile.avatar : subject?.kind === "OWNER" ? subject.presentation.avatar : undefined;
  const activeCompanion = availableCompanions.find(item => subject?.kind === "COMPANION" ? item.companionId === subject.id
    : subject?.kind === "SOCIAL_TWIN" && item.socialTwinId === subject.id);
  const activeAvatar = subject?.kind === "OWNER" ? ownerAvatar
    : activeCompanion ? activeCompanion.avatar ?? null : subject?.presentation.avatar;
  const avatarIdentityKey = JSON.stringify([authenticatedOwner, viewerKey]);
  const composeAvatar = activeAvatar ?? feedAuthor?.avatar;
  const previousRoute = nav.stack.at(-2);
  const composingFromFeed = route.type === "compose-post" && previousRoute?.type === "root" && previousRoute.tab === "world";
  const settingsViewer = route.type === "agent-settings" && route.companionId && ownerId
    ? { kind: "COMPANION" as const, id: route.companionId } : agentViewer;
  const [profileRevision, reloadOwnerProfile] = useState(0);
  const ownerProfileRequest = useRef(0);
  const [ownerProfileFailure, setOwnerProfileFailure] = useState<string>();
  useEffect(() => {
    const community = client.api.community;
    if (!appActive || !authenticatedOwner || !community) return;
    const request = ++ownerProfileRequest.current;
    setOwnerProfileFailure(undefined);
    void community.profile({ kind: "OWNER", id: authenticatedOwner }).then(profile => {
      if (request === ownerProfileRequest.current) setOwnerProfile({
        id: authenticatedOwner, name: profile.displayName.trim(), avatar: profile.avatar,
      });
    }).catch(() => {
      if (request === ownerProfileRequest.current) setOwnerProfileFailure(authenticatedOwner);
    });
    return () => { ownerProfileRequest.current++; };
  }, [appActive, authenticatedOwner, client.api, profileRevision]);
  const [featureResult, setFeatureResult] = useState<{
    ownerId: string; api: typeof client.api; revision: number;
    value?: PlatformFeatures; error?: ReturnType<typeof safeClientMessage>;
  }>();
  const [featureRevision, setFeatureRevision] = useState(0);
  const refreshFeatures = useCallback(() => setFeatureRevision(value => value + 1), []);
  useEffect(() => {
    if (!appActive) {
      setFeatureResult(undefined);
      return;
    }
    if (!authenticatedOwner || !client.api.chat?.features) return;
    let current = true;
    const scope = { ownerId: authenticatedOwner, api: client.api, revision: featureRevision };
    void client.api.chat.features().then(value => {
      if (current) setFeatureResult({ ...scope, value });
    }).catch(error => {
      if (current) setFeatureResult({ ...scope, error: safeClientMessage(error) });
    });
    return () => { current = false; };
  }, [appActive, authenticatedOwner, client.api, featureRevision]);
  const currentFeatureResult = featureResult && featureResult.ownerId === authenticatedOwner
    && featureResult.api === client.api && featureResult.revision === featureRevision ? featureResult : undefined;
  const features = appActive ? currentFeatureResult?.value : undefined;
  const featureError = currentFeatureResult?.error;
  const featureLoadNotice = !client.api.chat?.features || features ? undefined
    : featureError ? `无法确认功能状态。${featureError.title}` : "正在确认功能状态…";
  const retryFeatures = featureError?.retry ? refreshFeatures : undefined;
  const preview = useMemo(() => isMockMode ? createSocialPreview() : undefined, [isMockMode]);
  const dms = client.api.dms ?? preview?.dms;
  const targetCommunity = client.api.community ?? (profileTarget?.companionId ? undefined : preview?.community);
  const dmsEnabled = Boolean(dms && dmEnabled(features?.userDms, viewer?.kind, isMockMode) && !identitySwitchPending);
  const pushStatus = usePushRegistration(account ? client.api.chat : undefined, features?.push, appActive);
  const [pendingPush, setPendingPush] = useState<unknown>();
  const requestedPushOwner = useRef(false);
  usePushResponses(Boolean(account && authenticatedOwner), data => {
    requestedPushOwner.current = false;
    setPendingPush(data);
  });
  const birth = useBirthDate(account ? client.api.chat : undefined, appActive && !!authenticatedOwner,
    account?.pendingBirthDate, account?.clearPendingBirthDate);
  const [birthSheet, setBirthSheet] = useState(false);
  const openBirthday = ownerId && account && client.api.chat?.ownerBirthDate && client.api.chat?.saveOwnerBirthDate
    ? () => setBirthSheet(true) : undefined;

  const groupCreateEnabled = features?.groupChatCreate === true;
  const groupSendEnabled = features?.groupChatSend === true;
  const connectionsEnabled = features?.connections === true;
  const [messagesHeaderMode, setMessagesHeaderMode] = useState<"search" | "start">();
  const closeMessagesHeader = useCallback(() => setMessagesHeaderMode(undefined), []);
  useEffect(() => {
    if (route.type !== "root" || route.tab !== "messages") closeMessagesHeader();
  }, [closeMessagesHeader, route]);
  const chatPreferences = useRef<ChatPreferenceMap>({});
  const receiveChatPreferences = useCallback((prefs: ChatPreferenceMap) => { chatPreferences.current = prefs; }, []);
  const isChatMuted = useCallback((id: string) => chatPreferences.current[id]?.muted === true, []);
  const currentConversation = route.type === "chat" ? route : undefined;
  const inbox = useConversationInbox(canUseChat ? client.api.chat : undefined, ownerId, appActive, currentConversation, isChatMuted);
  const banner = inbox.incoming && !isCurrentConversation(inbox.incoming, currentConversation) ? inbox.incoming : undefined;
  const chatCount = useMemo(() => inbox.items ? chatUnreadTotal(inbox.items) : undefined, [inbox.items]);
  const [badgeRevision, setBadgeRevision] = useState(0);
  const [badgeState, setBadgeState] = useState<{ key: string; data: Badges }>();
  const badgeRequests = useMemo(() => new CommunityRequestScope(), []);
  const refreshBadges = useCallback(() => {
    badgeRequests.invalidate();
    setBadgeRevision(value => value + 1);
  }, [badgeRequests]);
  const refreshChatBadges = useCallback(() => {
    refreshBadges();
    void inbox.refresh();
  }, [inbox.refresh, refreshBadges]);
  const [pendingNoticeReads, setPendingNoticeReads] = useState<{
    scope: object; counts: Record<NoticeReadSource, number>;
  }>();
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
            if (previous?.key !== viewerKey) return previous;
            const data = previous.data;
            return { key: viewerKey, data: source === "ownerInbox"
              ? { ...data, ownerInbox: Math.max(0, (data.ownerInbox ?? 0) - 1) }
              : { ...data, community: (data.community ?? []).map(row => row?.actorId === identityId
                ? { ...row, unread: Math.max(0, row.unread - 1) } : row) } };
          });
        }
        setPendingNoticeReads({ scope, counts: { ...scope.counts } });
        if (!scope.counts.community && !scope.counts.ownerInbox) refresh();
      };
    };
    return { scope, refresh, begin };
  }, [authenticatedOwner, viewerKey, identityId, client.api, refreshBadges, badgeRequests]);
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
        if (isCurrent()) setBadgeState({ key: viewerKey, data });
      } catch { /* Keep the last count during a transient failure. */ }
      finally { polling = false; }
    }
    void loadBadges();
    const timer = setInterval(() => void loadBadges(), 12000);
    return () => {
      clearInterval(timer);
      badgeRequests.invalidate();
    };
  }, [appActive, viewerKey, nav.rootTab, badgeRevision, client.api, badgeRequests, refreshNoticeBadges]);
  const badgeData = badgeState?.key === viewerKey ? badgeState.data : undefined;
  const pendingNotices = pendingNoticeReads?.scope === refreshNoticeBadges.scope ? pendingNoticeReads.counts : undefined;
  const communityTotal = Array.isArray(badgeData?.community)
    ? badgeData.community.find(row => row?.actorId === identityId)?.unread ?? 0
    : 0;
  const communityUnread = Math.max(0, communityTotal - (pendingNotices?.community ?? 0));
  const chatsUnread = ownerId ? (chatCount ?? badgeData?.chats ?? 0) : 0;
  const ownerInboxUnread = ownerId ? Math.max(0, (badgeData?.ownerInbox ?? 0) - (pendingNotices?.ownerInbox ?? 0)) : 0;
  const supportClient = supportsSupport(client.api.chat) ? client.api.chat : undefined;
  const feedbackUnread = ownerId ? (badgeData?.support ?? 0) : 0;
  const unread = communityUnread + chatsUnread + ownerInboxUnread + feedbackUnread;
  const profileKey = profileId ? `${viewerKey}:${profileId}` : undefined;
  const encounterKey = encounterId ? `${viewerKey}:${encounterId}` : undefined;
  const detailScope = useRef({ profileKey, encounterKey, profileRequest: 0, encounterRequest: 0 });
  if (detailScope.current.profileKey !== profileKey) {
    detailScope.current.profileKey = profileKey;
    detailScope.current.profileRequest++;
  }
  if (detailScope.current.encounterKey !== encounterKey) {
    detailScope.current.encounterKey = encounterKey;
    detailScope.current.encounterRequest++;
  }
  const profile: LoadState<CompanionProfile> = profileResult && profileResult.key === profileKey
    ? profileResult.state : { kind: "idle" };
  const encounter: LoadState<EncounterDetail> = encounterResult && encounterResult.key === encounterKey
    ? encounterResult.state : { kind: "idle" };


  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReducedMotion);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let active = true;
    void loadIdentityOwner(() => active);
    return () => {
      active = false;
      ownerCompanionsRequest.current++;
      cache.purgeViewerSensitive();
    };
  }, [client, identityRevision]);

  useEffect(() => {
    if (identity.kind !== "success") return;
    if (route.type === "root" && route.tab === "world" && !client.api.community) void loadWorld();
    if (profileId) void loadProfile(profileId);
    if (route.type === "encounter") void loadEncounter(route.encounterId);
  }, [
    route.type,
    route.type === "root" ? route.tab : "",
    route.type === "encounter" ? route.encounterId : "",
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
  }

  async function loadIdentityOwner(current: () => boolean) {
    setIdentity({ kind: "loading" });
    try {
      const value = await client.api.identityContext();
      if (!current()) return;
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
    } catch (error) {
      const safe = safeClientMessage(error);
      if (current()) setIdentity({ kind: "error", ...safe,
        suspended: error instanceof ApiProblemError && error.code === "ACCOUNT_SUSPENDED" });
    }
  }

  async function loadOwnerCompanions(keepCurrentOnFailure = false) {
    const request = ++ownerCompanionsRequest.current;
    if (!keepCurrentOnFailure) setOwnerCompanions(previous => previous.kind === "success" ? previous : { kind: "loading" });
    try {
      const value = await client.api.ownerCompanions();
      if (request !== ownerCompanionsRequest.current) return;
      setOwnerCompanions(value.items.length ? { kind: "success", value } : { kind: "empty" });
      return value;
    } catch (error) {
      const safe = safeClientMessage(error);
      if (!keepCurrentOnFailure && request === ownerCompanionsRequest.current) setOwnerCompanions({ kind: "error", ...safe });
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
        const y = nav.scrollByIdentityAndTab[scrollKey(identityId, "world")] ?? 0;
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

  async function loadEncounter(id: string) {
    const epoch = cache.epoch;
    const resultKey = `${viewerKey}:${id}`;
    if (detailScope.current.encounterKey !== resultKey) return;
    const version = ++detailScope.current.encounterRequest;
    const current = () => epoch === cache.epoch && detailScope.current.encounterKey === resultKey
      && detailScope.current.encounterRequest === version;
    const save = (state: LoadState<EncounterDetail>) => setEncounterResult({ key: resultKey, state });
    save({ kind: "loading" });
    try {
      const key = `encounter:${id}`;
      const value =
        cache.get<EncounterDetail>(key) ?? (await client.api.encounterDetail(id));
      if (!current()) return;
      cache.set(key, value);
      save({ kind: "success", value });
    } catch (error) {
      if (!current()) return;
      const safe = safeClientMessage(error);
      save({ kind: "error", ...safe });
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
    if (identitySwitchBusy.current) return;
    identitySwitchBusy.current = true;
    hapticImpactMedium();
    setIdentitySwitchError(undefined);
    const previousIdentity = identityValue;
    const previousName = companionDisplayName;

    setSwitcherOpen(false);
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

    if (target.kind !== "OWNER" && (route.type === "chat" || route.type === "dm-thread" || route.type === "dm-inbox" || route.type === "chat-settings" || route.type === "chat-history" || route.type === "diary" || route.type === "album")) {
      setNav((current) => selectTab(current, current.rootTab));
    }
    setIdentitySwitchPending(true);
    if (!previousIdentity) setIdentity({ kind: "loading" });
    setWorld({ kind: "idle" });
    setLife(undefined);
    setEncounterResult(undefined);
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
      setIdentityToastText(toastMsg);
      if (identityToastTimer.current) clearTimeout(identityToastTimer.current);
      identityToastAnim.stopAnimation();
      if (reducedMotion) {
        identityToastAnim.setValue(1);
      } else {
        identityToastAnim.setValue(0);
        Animated.spring(identityToastAnim, {
          toValue: 1,
          tension: 260,
          friction: 24,
          useNativeDriver: native,
        }).start();
      }
      identityToastTimer.current = setTimeout(() => {
        if (reducedMotion) {
          identityToastAnim.setValue(0);
          setIdentityToastText(undefined);
          return;
        }
        Animated.timing(identityToastAnim, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: native,
        }).start(() => setIdentityToastText(undefined));
      }, 1200);
    } catch (error) {
      if (epoch !== cache.epoch) return;
      const safe = safeClientMessage(error);
      if (previousIdentity) {
        try {
          const restored =
            previousIdentity.activeSubject.kind === "OWNER"
              ? await client.api.identityContext()
              : await client.api.identityContext({
                  kind: previousIdentity.activeSubject.kind,
                  id: previousIdentity.activeSubject.id,
                });
          if (epoch !== cache.epoch) return;
          setCompanionDisplayName(previousName);
          setIdentity({ kind: "success", value: restored });
          setIdentitySwitchError(`切换身份失败。${safe.title}`);
          setSwitcherOpen(true);
        } catch {
          if (epoch === cache.epoch) setIdentity({ kind: "error", ...safe });
        }
      } else {
        setIdentity({ kind: "error", ...safe });
      }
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

  function openEncounter(item: WorldItem) {
    if (item.source.type !== "ENCOUNTER" || item.viewerCapabilities.openDetail !== true) return;
    setNav((current) => pushRoute(current, { type: "encounter", encounterId: item.source.id }));
  }

  function openLifeEncounter(item: LifeContinuityItem) {
    if (item.kind !== "ENCOUNTER" || item.viewerCapabilities.openDetail !== true) return;
    setNav((current) => pushRoute(current, { type: "encounter", encounterId: item.linkedObject.id }));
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

  function companionProfileActions(item: OwnerCompanionSummary): ManagedProfileActions {
    const companionId = item.companionId;
    const chatId = profileTarget?.companionId === companionId ? profileTarget.chatId : undefined;
    const open = (next: Route) => setNav(current => pushRoute(current, next));
    const onCommunitySettings = () => {
      if (item.socialReady) {
        open({ type: "controls", companionId });
      } else {
        open({
          type: "social-activation", companionId, identityId: item.identityId,
          displayName: item.displayName, approvedFields: item.approvedFields,
        });
      }
    };
    const menu: ManagedProfileActions["menu"] = [];
    if (client.api.chat?.getPersona && client.api.chat.savePersona) {
      menu.push({ label: "编辑人设／资料", onPress: () => open({ type: "chat-settings", companionId, focusPersona: true }) });
    }
    if (client.api.chat?.saveAvatar) {
      menu.push({ label: "更换头像", onPress: () => open({ type: "avatar-settings", companionId }) });
    }
    if (canUseChat) {
      menu.push({ label: "聊天设置", onPress: () => open({ type: "chat-settings", companionId, chatId }) });
    }
    menu.push({ label: "社区公开设置", onPress: onCommunitySettings });
    if (item.socialReady && client.api.community) {
      menu.push({ label: "家机活动设置", onPress: () => open({ type: "agent-settings", companionId }) });
    }
    menu.push({ label: "更新导入资料", onPress: () => open({ type: "bring-companion", companionId }) });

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
    setMomentMode(false);
    setNav((current) => popRoute(current));
    if (previous?.type === "root" && previous.tab === "world") {
      requestAnimationFrame(() => {
        const y = nav.scrollByIdentityAndTab[scrollKey(identityId, "world")] ?? 0;
        worldScrollRef.current?.scrollTo({ y, animated: !reducedMotion });
      });
    }
  }

  useEffect(() => {
    if (route.type === "root" || route.type === "compose-post" || route.type === "bring-companion" || route.type === "chat-settings" || (route.type === "edit-human-profile" && ownerId && client.api.community)) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (route.type === "local-agent" && localAgentBack.current) localAgentBack.current();
      else if (route.type === "bring-connection" && bringConnectionBack.current) bringConnectionBack.current();
      else goBack();
      return true;
    });
    return () => subscription.remove();
  }, [route, nav, identityId, reducedMotion]);

  useEffect(() => {
    if (!pendingPush || !features || !appActive || !viewer || identitySwitchPending) return;
    const destination = pushDestination(pendingPush, features);
    if (!destination) { setPendingPush(undefined); return; }
    if (destination.tab === "messages" && viewer.kind !== "OWNER") {
      if (!requestedPushOwner.current) {
        requestedPushOwner.current = true;
        void switchIdentity({ kind: "OWNER" });
      }
      return;
    }
    setPendingPush(undefined);
    setNav(current => openPushDestination(current, destination));
  }, [pendingPush, features, appActive, viewer?.kind, identitySwitchPending]);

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
        if (homeCompanion.socialReady) openFromTab("home", { type: "agent-drafts", companionId });
        break;
      case "POSTS":
        if (change.postId) openFromTab("home", { type: "community-target", target: { type: "detail", id: change.postId } });
        break;
      case "REACTIONS": openFromTab("home", { type: "community-target", target: { type: "profile", companionId } }); break;
    }
  }

  const messagesVisible = route.type === "root" && route.tab === "messages";
  const isMoment = route.type === "encounter" && momentMode && encounter.kind === "success";
  const currentKind = identityValue?.activeSubject.kind ?? "OWNER";
  const isSampleCompanion = currentKind !== "OWNER";

  if (identity.kind === "error" && identity.suspended && supportClient) {
    return <SafeAreaView style={styles.safe}>
      <AmbientBackdrop />
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <View style={styles.contentNotice}>
        <Text style={styles.tinyMuted}>你的账号已被暂停使用，可在官方对话中查看通知或提交申诉。</Text>
        {account && <CommunityButton label="退出登录" onPress={account.signOut} />}
      </View>
      <FeedbackScreen client={supportClient} />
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

  if (!identityValue) {
    return <View style={{ flex: 1, backgroundColor: "transparent" }} />;
  }

  return (
    <ModalDepthProvider>
    <SpatialDepthStage>
    <AvatarReadContext.Provider value={avatarReader}>
    <AmbientBackdrop />
    {homeVisible && <RoomBackdrop night={roomNight} />}
    <SafeAreaView style={styles.safe}>
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <ConnectionBanner active={appActive} />
      {banner?.lastMessage && <NewMessageBanner key={`${banner.id}:${banner.lastMessage.id}`} chat={banner} onDismiss={inbox.clearIncoming}
        onOpen={chat => setNav(current => pushRoute(current, {
          type: "chat", chatId: chat.id, companionId: chat.direct ? chat.members[0]?.companionId : undefined,
          companionName: chat.title ?? chat.members.map(member => member.displayName).join("、"),
          fromTab: current.rootTab,
        }))} />}
      <TopGlassToast message={publishToast || setupNotice || undefined} topOffset={60} onHide={publishToast ? () => setPublishToast("") : clearSetupNotice} />

      {!isMoment && !(route.type === "community-target" && (route.target.type === "detail" || route.target.type === "profile" || route.target.type === "likers" || route.target.type === "topic"))
        && route.type !== "chat" && route.type !== "dm-inbox" && route.type !== "dm-thread" && route.type !== "chat-settings" && route.type !== "chat-history" && route.type !== "compose-post" && route.type !== "community-search" && route.type !== "bring-companion" && route.type !== "bring-connection" && route.type !== "diary" && route.type !== "album" && route.type !== "important-days" && route.type !== "skill-hall" && route.type !== "edit-human-profile"
        && !(homeVisible && ownerId && (isMockMode || (homeSelectionLoaded && homeScope))) && (
        <AppHeader
          routeIsRoot={route.type === "root"}
          rootTab={nav.rootTab}
          messagesAccessory={messagesVisible ? <MessagesHeaderActions
            reservePrivateMessages={Boolean(dms && viewer?.kind === "OWNER")}
            onPrivateMessages={dmsEnabled ? () => openFromTab("messages", { type: "dm-inbox" }) : undefined}
            searching={messagesHeaderMode === "search"}
            onSearch={() => {
              if (messagesHeaderMode === "search") Keyboard.dismiss();
              setMessagesHeaderMode(mode => mode === "search" ? undefined : "search");
            }}
            onStart={canUseChat ? () => { Keyboard.dismiss(); setMessagesHeaderMode("start"); } : undefined} /> : undefined}
          worldAccessory={worldVisible && client.api.community ? (
            <>
              {authenticatedOwner && !isMockMode && (
                <PressableScale
                  variant="capsule"
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="搜索社区"
                  onPress={() => openFromTab("world", { type: "community-search" })}
                  style={[
                    styles.headerIconBtn,
                    {
                      borderWidth: 0.5,
                      borderColor: skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.86)",
                    },
                  ]}
                  contentStyle={styles.headerIconInner}
                >
                  <LiquidGlassSurface glass variant="capsule" borderRadius={20} style={StyleSheet.absoluteFill} />
                  <Ionicons name="search-outline" size={18} color={ui.ink} />
                </PressableScale>
              )}
              <PressableScale
                variant="capsule"
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel="发动态"
                onPress={() => openFromTab("world", { type: "compose-post" })}
                style={[
                  styles.headerIconBtn,
                  {
                    backgroundColor: ui.primaryFill,
                    borderWidth: 0.5,
                    borderColor: ui.primaryBorder,
                  },
                ]}
                contentStyle={styles.headerIconInner}
              >
                <Ionicons name="add" size={21} color={ui.primaryInk} />
              </PressableScale>
            </>
          ) : undefined}
          identityTitle={identityLabel(identityValue, ownerNickname)}
          avatarIdentityKey={avatarIdentityKey}
          isSampleCompanion={isSampleCompanion}
          avatar={worldVisible ? composeAvatar : activeAvatar}
          identityLoading={identity.kind === "loading"}
          onBack={route.type === "local-agent" ? () => localAgentBack.current ? localAgentBack.current() : goBack() : goBack}
          onIdentity={() => setSwitcherOpen(true)}
          onOpenAppearance={() => setNav(current => pushRoute(current, { type: "settings" }))}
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
        <View pointerEvents={worldVisible ? "auto" : "none"} aria-hidden={!worldVisible}
          importantForAccessibility={worldVisible ? "auto" : "no-hide-descendants"}
          accessibilityElementsHidden={!worldVisible}
          style={worldVisible ? { flex: 1 } : styles.inactiveRoot}>
          <CommunityTransition reducedMotion={reducedMotion} visible={worldVisible || composingFromFeed}>
            <CommunityScreen key={viewerKey} client={client.api.community} viewer={viewer} visible={worldVisible}
              onInitialFeedReady={onHomeVisualReady}
              ownedCompanions={ownerId ? availableCompanions : undefined}
              listChats={client.api.chat?.listChats}
              shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => setNav(current => pushRoute(current, { type: "dm-thread", recipient })) : undefined}
              onShareToPerson={dmsEnabled ? share => setNav(current => pushRoute(current, { type: "dm-inbox", share })) : undefined}
              onPublish={() => openFromTab("world", { type: "compose-post" })}
              onOwnProfileChange={syncCommunityAuthor}
              onSearch={authenticatedOwner && !isMockMode
                ? () => openFromTab("world", { type: "community-search" }) : undefined}
              onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
              onOpenSkillHall={skillHallClient
                ? () => openFromTab("world", { type: "skill-hall", companionId: homeCompanion?.companionId }) : undefined}
              onNavigate={openCommunity} onFollowList={openFollows} onBack={goBack}
              revision={communityRevision} onChanged={invalidateCommunity}
              initialScrollY={nav.scrollByIdentityAndTab[scrollKey(identityId, "world")] ?? 0}
              onScroll={y => setNav(current => saveScroll(current, identityId, "world", y))} />
          </CommunityTransition>
          {worldVisible && draftSaved?.viewerKey === viewerKey && (
            <View pointerEvents="none" style={styles.draftSavedNotice}>
              <Text accessibilityLiveRegion="polite" style={styles.draftSavedText}>草稿已保存</Text>
            </View>
          )}
        </View>
      )}
      {worldVisible && !client.api.community && <WorldScreen
        onPreviewFriend={preview && dmsEnabled ? () => openCommunity({ type: "profile", id: preview.friend.id, snapshot: preview.friend }) : undefined}
        state={world} isMockMode={isMockMode} scrollRef={worldScrollRef}
        onScroll={y => setNav(current => saveScroll(current, identityId, "world", y))}
        onOpenActor={openProfile} onOpenEncounter={openEncounter} onRetry={() => void loadWorld()} />}

      <View
        pointerEvents={homeVisible ? "auto" : "none"}
        aria-hidden={!homeVisible}
        accessibilityElementsHidden={!homeVisible}
        importantForAccessibility={homeVisible ? "auto" : "no-hide-descendants"}
        style={homeVisible ? styles.rootContent : styles.inactiveRoot}
      >
        <TabDepthTransition visible={homeVisible}>
        {!ownerId ? (
          <View style={styles.center}>
            <Text accessibilityRole="header" style={styles.centerTitle}>私人小家</Text>
            <Text style={styles.centerBody}>切回用户身份可查看房间和共同生活记录。</Text>
            <CommunityButton label="切回用户身份" primary onPress={() => void switchIdentity({ kind: "OWNER" })} />
          </View>
        ) : !isMockMode && !homeSelectionLoaded ? (
          <Loading label="正在准备小家…" />
        ) : !isMockMode && ownerCompanions.kind === "empty" && !homeScope ? (
          <View style={styles.center}>
            <Text accessibilityRole="header" style={styles.centerTitle}>小家还没有家机</Text>
            <CommunityButton label="接入家机" primary
              onPress={() => openFromTab("home", { type: "bring-companion" })} />
          </View>
        ) : !isMockMode && !homeScope ? (
          ownerCompanions.kind === "error"
            ? <ErrorState title={ownerCompanions.title} retry={ownerCompanions.retry} onRetry={() => void loadOwnerCompanions()} />
            : <Loading label="正在读取小家家机…" />
        ) : <PrivateHomeScreen
          key={JSON.stringify([viewerKey, homeScope?.ownerId, homeCompanion?.companionId])}
          chatClient={canUseChat ? client.api.chat : undefined}
          scope={homeScope}
          isActive={homeVisible && !switcherOpen}
          inHomeStack={nav.rootTab === "home"}
          moodEnabled={features?.companionMood === true}
          onHomeChange={openHomeChange}
          onHomeWeek={homeScope ? week => openFromTab("home", { type: "home-week", companionId: homeScope.companionId, week }) : undefined}
          onOpenImportantDays={homeScope && client.api.chat?.companionDays ? () =>
            openFromTab("home", { type: "important-days", companionId: homeScope.companionId }) : undefined}
          companionName={homeCompanion?.displayName ?? companionDisplayName}
          companions={homeCompanion && !availableCompanions.includes(homeCompanion)
            ? [homeCompanion, ...availableCompanions] : availableCompanions}
          onNightChange={setRoomNight}
          chromeOpacity={homeOpacity}
          onSelectCompanion={switchHome}
          onIdentity={() => setSwitcherOpen(true)}
          onProfile={homeCompanion ? () => openProfile(homeCompanion.companionId) : undefined}
          onSwitch={() => setHomeSwitcherOpen(true)}
          switcherOpen={homeSwitcherOpen}
          companionModes={companionModes}
          onCloseSwitcher={() => setHomeSwitcherOpen(false)}
          onOpenChat={canUseChat && homeCompanion ? () => openFromTab("home", {
            type: "chat", companionId: homeCompanion.companionId, companionName: homeCompanion.displayName, fromTab: "home",
          }) : undefined}
          onOpenDiary={diaryClient && homeScope ? () => openDiary(homeScope.companionId) : undefined}
          onOpenAlbum={homeScope ? () => openFromTab("home", { type: "album", companionId: homeScope.companionId }) : undefined}
          onOpenLife={homeScope && homeCompanion ? () => openFromTab("home", {
            type: "life-archive", home: { companionId: homeScope.companionId, companionName: homeCompanion.displayName },
          }) : undefined}
        />}
        </TabDepthTransition>
        {switchingHome && !reduceHomeMotion && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
          opacity: homeOpacity.interpolate({ inputRange: [0.48, 1], outputRange: [0.16, 0] }),
        }]}>
          <AmbientBackdrop />
        </Animated.View>}
      </View>

      {viewer && (
        <View
          pointerEvents={messagesVisible ? "auto" : "none"}
          aria-hidden={!messagesVisible}
          accessibilityElementsHidden={!messagesVisible}
          importantForAccessibility={messagesVisible ? "auto" : "no-hide-descendants"}
          style={messagesVisible ? { flex: 1 } : styles.inactiveRoot}
        >
          <TabDepthTransition visible={messagesVisible}>
          <MessagesScreen
            key={JSON.stringify([viewerKey, companionDeleteRevision])}
            api={client.api}
            viewer={viewer}
            chatClient={canUseChat ? client.api.chat : undefined}
            ownerId={ownerId}
            draftStore={canUseChat ? chatDrafts : undefined}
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
            onOpenCompanionProfile={openProfile}
            onCreateGroup={groupCreateEnabled ? () => openFromTab("messages", { type: "create-group" }) : undefined}
            onCommunityTarget={target => openFromTab("messages", { type: "community-target", target })}
            inbox={inbox}
            headerMode={messagesHeaderMode}
            onCloseHeaderMode={closeMessagesHeader}
            onPreferences={receiveChatPreferences}
            onRead={refreshNoticeBadges.refresh}
            onOptimisticRead={refreshNoticeBadges.begin}
            onLife={(item, grouped) => item.kind === "AGENT_DRAFT" || item.linkedObject?.type === "AGENT_DRAFT"
              ? openFromTab("messages", { type: "agent-drafts", companionId: item.companionId, draftId: grouped ? undefined : item.linkedObject?.id })
              : openFromTab("messages", { type: "life-archive" })}
          />
          </TabDepthTransition>
        </View>
      )}

      {communitySearchInStack && authenticatedOwner && viewer && client.api.community && !isMockMode && (
        <View pointerEvents={communitySearchVisible ? "auto" : "none"} aria-hidden={!communitySearchVisible}
          accessibilityElementsHidden={!communitySearchVisible}
          importantForAccessibility={communitySearchVisible ? "auto" : "no-hide-descendants"}
          style={communitySearchVisible ? styles.rootContent : styles.inactiveRoot}>
          <CommunitySearchScreen key={JSON.stringify([authenticatedOwner, viewerKey])} ownerId={authenticatedOwner}
            viewer={viewer} client={client.api.community} onChanged={invalidateCommunity} revision={communityRevision}
            visible={communitySearchVisible}
            initialQuery={activeCommunitySearchRoute?.initialQuery}
            initialCategory={activeCommunitySearchRoute?.initialCategory}
            onBack={goBack}
            onNavigate={openCommunity} />
        </View>
      )}

      {skillHallRoute && skillHallClient && (
        <View pointerEvents={route === skillHallRoute ? "auto" : "none"} aria-hidden={route !== skillHallRoute}
          accessibilityElementsHidden={route !== skillHallRoute}
          importantForAccessibility={route === skillHallRoute ? "auto" : "no-hide-descendants"}
          style={route === skillHallRoute ? styles.rootContent : styles.inactiveRoot}>
          <CommunityTransition reducedMotion={reducedMotion} visible={route === skillHallRoute}>
            <SkillHallScreen key={JSON.stringify([viewerKey, skillHallRoute.companionId, skillHallRoute.skillId])}
              client={skillHallClient} visible={route === skillHallRoute} companions={availableCompanions}
              initialCompanionId={skillHallRoute.companionId} initialSkillId={skillHallRoute.skillId}
              communityRevision={communityRevision} onBack={goBack}
              onOpenCompanionSkills={targetCompanionId => setNav(current => pushRoute(current, { type: "chat-settings", companionId: targetCompanionId }))}
              onOpenAuthor={id => openCommunity({ type: "profile", id })} />
          </CommunityTransition>
        </View>
      )}

      {route.type === "community-target" && viewer && (targetCommunity || profileTarget?.companionId) && (
        <CommunityTransition
          key={JSON.stringify([viewerKey, route.target])}
          reducedMotion={reducedMotion}
          variant={route.target.type === "detail" ? "detail" : "tab"}
        >
          <CommunityScreen client={targetCommunity}
            viewer={viewer} initialTarget={route.target} onNavigate={openCommunity} onFollowList={openFollows}
            onTopicPress={authenticatedOwner && !isMockMode ? openTopicSearch : undefined}
            ownedCompanion={managedCompanion} ownedCompanions={ownerId ? availableCompanions : undefined}
            listChats={client.api.chat?.listChats}
            shareChatClient={canUseChat ? client.api.chat : undefined} groupSendEnabled={groupSendEnabled}
              onMessagePerson={dmsEnabled ? recipient => setNav(current => pushRoute(current, { type: "dm-thread", recipient })) : undefined}
              onShareToPerson={dmsEnabled ? share => setNav(current => pushRoute(current, { type: "dm-inbox", share })) : undefined}
            getManagedActions={ownerId ? companionProfileActions : undefined}
            onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
            legacyProfile={profileTarget?.companionId && profile.kind === "success" ? profile.value : undefined}
            legacyProfileError={profileTarget?.companionId && profile.kind === "error" ? profile.title : undefined}
            onRetryLegacyProfile={profileId && profile.kind === "error" && profile.retry ? () => void loadProfile(profileId) : undefined}
            onBack={goBack} revision={communityRevision} onChanged={invalidateCommunity} onScroll={() => {}} />
        </CommunityTransition>
      )}

      {route.type === "compose-post" && viewer && identityValue && client.api.community && (
        communityPrivacy.value ? <ComposePostScreen key={viewerKey} client={client.api.community} viewer={viewer}
          initialAuthor={feedAuthor} avatar={composeAvatar} avatarIdentityKey={avatarIdentityKey}
          ownerId={identityValue.viewer.ownerId} defaultVisibility={communityPrivacy.value.defaultVisibility}
          ownedCompanions={availableCompanions} listChats={client.api.chat?.listChats} onBack={goBack}
          onDraftSaved={() => { setDraftSaved({ viewerKey }); goBack(); }}
          onPublished={(post) => {
            prependFeedPost(viewer, post);
            setCommunityRevision(value => value + 1);
            goBack();
          }}
          onOptimisticPublish={(optimisticPost, runPublish) => {
            const targetViewer = { kind: viewer.kind, id: viewer.id };
            prependFeedPost(targetViewer, optimisticPost, { pending: true });
            goBack();
            void runPublish()
              .then(serverPost => {
                replaceOptimisticPost(targetViewer, optimisticPost.id, serverPost);
                setCommunityRevision(value => value + 1);
              })
              .catch(err => {
                removeOptimisticPost(targetViewer, optimisticPost.id);
                const msg = err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message)
                  ? err.message
                  : "发布失败，草稿已保留，请重试。";
                setPublishToast(msg);
              });
          }} /> : <Loading label="正在读取发帖偏好…" />
      )}

      {route.type === "community-follows" && viewer && client.api.community && (
        <CommunityFollowList client={client.api.community} viewer={viewer} direction={route.direction}
          onActor={actor => openCommunity({ type: "profile", id: actor.id, snapshot: actor })}
          onChanged={invalidateCommunity} />
      )}

      {route.type === "feedback" && ownerId && supportClient && (
        <FeedbackScreen key={viewerKey} client={supportClient} onRead={refreshNoticeBadges.refresh} />
      )}

      {route.type === "album" && homeScope && route.companionId === homeScope.companionId && (
        <AlbumScreen key={JSON.stringify(homeScope)} scope={homeScope} onBack={goBack} />
      )}

      {route.type === "create-group" && canUseChat && client.api.chat && (
        <CreateGroupScreen client={client.api.chat} companions={availableCompanions}
          enabled={groupCreateEnabled} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onCreated={chat => {
          setNav(current => current.stack.at(-1) === route
            ? pushRoute(popRoute(current), { type: "chat", chatId: chat.id, companionName: chat.title ?? "群聊", fromTab: "messages" })
            : current);
        }} />
      )}

      {route.type === "chat-settings" && canUseChat && client.api.chat && (
        <ChatSettingsScreen key={JSON.stringify([viewerKey, route.companionId, route.chatId])} client={client.api.chat} companionId={route.companionId} companions={availableCompanions} chatId={route.chatId} ownerId={ownerId} connectionKind={route.connectionKind} connectionsEnabled={connectionsEnabled} groupSendEnabled={groupSendEnabled}
          companionReachEnabled={features?.companionReach === true}
          focusPersona={route.focusPersona} focusConnection={route.focusConnection} featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures}
          onAvailabilityChanged={refreshFeatures} onBack={goBack}
          companionName={resolveOwnedCompanion(rosterForSetup, route.companionId)?.displayName}
          companionMode={route.companionId ? companionModes[route.companionId] : undefined} onConnectionUpdated={refreshModes}
          onOpenHistory={route.chatId ? () => setNav(current => current.stack.at(-1) === route
            ? pushRoute(current, { type: "chat-history", chatId: route.chatId!, companionId: route.companionId })
            : current) : undefined}
          onOpenSkillHall={skillHallClient && route.companionId ? skillId =>
            setNav(current => pushRoute(current, { type: "skill-hall", companionId: route.companionId, skillId })) : undefined}
          onConversationDeleted={route.chatId ? () => {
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

      {route.type === "chat-history" && canUseChat && client.api.chat && ownerId && (
        <CommunityTransition reducedMotion={reducedMotion}>
          <ChatHistorySearch key={route.chatId} client={client.api.chat} chatId={route.chatId}
            ownerId={ownerId} ownerAvatar={ownerAvatar} ownerName={identityLabel(identityValue, ownerNickname)}
            onBack={goBack} onSelect={selection => setNav(current => openHistoryResult(current, route, selection))} />
        </CommunityTransition>
      )}

      {route.type === "dm-inbox" && dms && viewer && (
        <DmInbox client={dms} community={targetCommunity} viewer={viewer} enabled={dmsEnabled} share={route.share}
          onBack={goBack} onBirthday={!birth.value?.birthDate ? openBirthday : undefined}
          onThread={conversationId => setNav(current => pushRoute(current, { type: "dm-thread", conversationId, share: route.share }))}
          onPerson={recipient => setNav(current => pushRoute(current, { type: "dm-thread", recipient, share: route.share }))} />
      )}
      {route.type === "dm-thread" && dms && viewer && (
        <DmThread key={JSON.stringify([viewerKey, route.conversationId, route.recipient?.id, route.messageId])}
          client={dms} route={route} enabled={dmsEnabled} active={appActive} onBack={goBack}
          onSent={conversationId => setNav(current => current.stack.at(-1) === route
            ? { ...current, stack: [...current.stack.slice(0, -1), { type: "dm-thread", conversationId }] } : current)}
          resolveImage={resolveSharedImage} openShare={({ postId, commentId, parentCommentId }) =>
            openCommunity({ type: "detail", id: postId, commentId, parentCommentId })} />
      )}

      {route.type === "chat" && canUseChat && client.api.chat && (
        <ChatScreen
          key={JSON.stringify([viewerKey, route.chatId, route.companionId])}
          client={client.api.chat}
          draftStore={chatDrafts}
          initialChatId={route.chatId}
          initialHistorySelection={route.historySelection}
          onHistoryApplied={route.historySelection ? () => setNav(current => {
            if (current.stack.at(-1) !== route) return current;
            const { historySelection: _selection, ...rest } = route;
            return { ...current, stack: [...current.stack.slice(0, -1), rest] };
          }) : undefined}
          companionId={route.companionId}
          companionModes={companionModes}
          companionName={route.companionName ?? companionDisplayName}
          ownerName={identityLabel(identityValue, ownerNickname)}
          ownerAvatar={ownerAvatar}
          ownerId={ownerId!}
          autoFocus={route.autoFocus === true}
          backLabel={route.fromTab === "messages" ? "返回消息" : route.fromTab === "world" ? "返回社区" : route.fromTab === "my" ? "返回" : "返回小家"}
          onSaveQuote={ownerId && route.companionId ? quote => addAlbumQuote({ ownerId, companionId: route.companionId! }, quote) : undefined}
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
      )}

      {route.type === "home-week" && homeScope?.companionId === route.companionId &&
        <ScrollView style={styles.secondaryPage} contentContainerStyle={styles.lifePage}><HomeWeekDetail week={route.week} /></ScrollView>}
      {route.type === "important-days" && homeScope?.companionId === route.companionId && client.api.chat?.companionDays &&
        <ImportantDaysScreen key={JSON.stringify(homeScope)} client={client.api.chat} scope={homeScope} onBack={goBack} />}
      {route.type === "home-memories" && homeScope?.companionId === route.companionId && client.api.chat?.listMemories &&
        <HomeMemorySettings key={JSON.stringify(homeScope)} client={client.api.chat} companionId={homeScope.companionId} />}

      {route.type === "diary" && diaryClient && (
        <DiaryScreen key={`${viewerKey}:${route.companionId}`} client={diaryClient}
          companionId={route.companionId} companionName={route.companionName}
          companions={availableCompanions} entryId={route.entryId} reducedMotion={reducedMotion}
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
          onOpenEncounter={openLifeEncounter}
        />
      )}

      {route.type === "root" && (
        <View
          pointerEvents={route.tab === "my" ? "auto" : "none"}
          aria-hidden={route.tab !== "my"}
          style={
            route.tab === "my"
              ? { flex: 1 }
              : { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0, zIndex: -2 }
          }
        >
        <TabDepthTransition visible={route.tab === "my"}>
        <MyScreen
          key={`${currentKind}:${identityId}`}
          community={client.api.community}
          identity={identity}
          isSampleCompanion={isSampleCompanion}
          companionName={companionDisplayName}
          companions={rosterForSetup.length ? { kind: "success", value: { items: rosterForSetup } } : ownerCompanions}
          companionModes={companionModes}
          homeCompanionId={homeCompanion?.companionId}
          visible={route.type === "root" && route.tab === "my"}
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
          onEditHumanProfile={ownerId && client.api.community ? openHumanProfileEditor : undefined}
        />
        </TabDepthTransition>
        </View>
      )}

      {route.type === "agent-settings" && settingsViewer && client.api.community && (
        <AgentSettingsScreen key={JSON.stringify([viewerKey, settingsViewer.kind, settingsViewer.id])}
          client={client.api.community} viewer={settingsViewer}
          onOpenDrafts={() => setNav(current => pushRoute(current, { type: "agent-drafts", companionId: route.companionId }))} />
      )}

      {route.type === "agent-drafts" && (agentViewer || (ownerId && route.companionId)) && client.api.community && (
        <AgentDraftsScreen key={route.companionId ?? agentViewer?.id} client={client.api.community}
          viewer={route.companionId ? { kind: "COMPANION", id: route.companionId } : agentViewer!}
          draftId={route.draftId} publisherId={authenticatedOwner} companions={availableCompanions}
          chats={inbox.items} subject={subject} onChanged={() => { refreshBadges(); invalidateCommunity(); }} />
      )}

      {editingOwnerProfile && identityValue?.activeSubject.kind === "OWNER" && client.api.community && (
        <View style={route.type === "edit-human-profile" ? styles.rootContent : styles.inactiveRoot}
          pointerEvents={route.type === "edit-human-profile" ? "auto" : "none"}
          aria-hidden={route.type !== "edit-human-profile"} accessibilityElementsHidden={route.type !== "edit-human-profile"}
          importantForAccessibility={route.type === "edit-human-profile" ? "auto" : "no-hide-descendants"}>
          <HumanProfileEditor key={identityId} client={client.api.community} visible={route.type === "edit-human-profile"}
            avatar={ownerAvatar} viewer={{ kind: "OWNER", id: identityId }}
            onChangeAvatar={client.api.chat?.saveAvatar ? () =>
              setNav(current => pushRoute(current, { type: "avatar-settings" })) : undefined}
            onClose={saved => {
              if (saved) { reloadOwnerProfile(value => value + 1); invalidateCommunity(); }
              goBack();
            }} />
        </View>
      )}

      {route.type === "avatar-settings" && ownerId && client.api.chat?.saveAvatar && (
        route.companionId && !avatarCompanion ? <Centered title="这位家机暂时不可用。" /> : (
          <PresetAvatarPicker key={JSON.stringify([ownerId, route.companionId])}
            current={avatarCompanion ? avatarCompanion.avatar : ownerAvatar}
            name={avatarCompanion?.displayName ?? identityLabel(identityValue, ownerNickname)}
            role={avatarCompanion ? "companion" : "owner"}
            onboarding={route.onboarding} storage={avatarStorage}
            onClose={() => setNav(current => current.stack.at(-1) === route ? popRoute(current) : current)}
            onSave={value => saveAvatar(route.companionId ?? null, value)} />
        )
      )}

      {route.type === "encounter" && (
        <EncounterScreen
          state={encounter}
          onRetry={() => void loadEncounter(route.encounterId)}
          onProfile={openProfile}
          onMoment={() => setMomentMode((value) => !value)}
          momentMode={momentMode}
          companionName={companionDisplayName}
        />
      )}

      {route.type === "local-agent" && ownerId && client.api.chat?.listAgentKeys
        && client.api.chat.createAgentKey && client.api.chat.revokeAgentKey && client.api.chat.rotateAgentKey && client.api.chat.updateAgentKey && (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
            <SecondaryHeading title="本地 Agent 接入" />
            {localAgentTarget ? <AgentKeySettings key={JSON.stringify([ownerId, route.companionId])} companionId={route.companionId}
              companionName={localAgentTarget.displayName} baseMode={companionModes[route.companionId]?.base}
              exitRequest={localAgentBack} onBack={goBack} onChanged={refreshModes}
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
                setSetupNotice(`已接入「${localAgentTarget.displayName}」`);
                setNav(current => current.stack.at(-1) === route ? selectTab(current, "home") : current);
              }} /> : <Centered title="这位家机已不在当前账号的列表中。" />}
          </ScrollView>
      )}

      {route.type === "bring-companion" && viewer?.kind === "OWNER" && (
        <BringCompanionScreen
          key={route.companionId ?? "new"}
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
            ? companionId => {
              if (resolveOwnedCompanion(rosterForSetup, companionId)) setNav(current => pushRoute(current, { type: "local-agent", companionId }));
            }
            : undefined}
          canConfigureConnection={connectionsEnabled && Boolean(client.api.chat?.saveConnection)}
          connectionPending={Boolean(client.api.chat?.features && client.api.chat.saveConnection && !currentFeatureResult)}
          onCreated={(created, approvedFields, connectionKind) => {
            const entry: OwnerCompanionSummary = {
              companionId: created.companionId, displayName: created.displayName, identityId: created.id,
              identityVersion: created.version, approvedFields, status: "ACTIVE", socialReady: false,
            };
            setCreatedHome(entry);
            setOwnerCompanions(previous => ({
              kind: "success", value: { items: updateSavedCompanion(previous.kind === "success" ? previous.value.items : [], entry) },
            }));
            homeSelectionTouched.current = true;
            setSelectedHomeCompanionId(created.companionId);
            if (homeSelectionKey) void AsyncStorage.setItem(homeSelectionKey, created.companionId).catch(() => undefined);
            setSetupNotice(route.companionId ? `已更新「${created.displayName}」`
              : connectionKind === "local-agent" ? `已保存「${created.displayName}」，可继续接入` : `已保存「${created.displayName}」`);
            invalidateCompanionViews();
            void loadOwnerCompanions(true);
            refreshModes();
            setNav(current => {
              const home = selectTab(current, "home");
              const next = connectionKind === "local-agent"
                ? pushRoute(home, { type: "local-agent", companionId: created.companionId })
                : connectionKind && connectionsEnabled && client.api.chat?.saveConnection
                  ? pushRoute(home, { type: "bring-connection", companionId: created.companionId, kind: connectionKind })
                  : home;
              return !route.companionId && client.api.chat?.saveAvatar && avatarStorage
                ? pushRoute(next, { type: "avatar-settings", companionId: created.companionId, onboarding: true })
                : next;
            });
          }}
        />
      )}

      {route.type === "bring-connection" && (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <SubPageHeader title={route.kind === "key" ? "自带 API Key" : "外部 HTTPS 服务"}
            onBack={() => bringConnectionBack.current ? bringConnectionBack.current() : goBack()} />
          {canUseChat && client.api.chat?.saveConnection && connectionTarget
            ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
              <Text style={styles.tinyMuted}>配置对象 · {connectionTarget.displayName}</Text>
              <ConnectionForm kind={route.kind} exitRequest={bringConnectionBack} onClose={goBack} closeLabel="返回小家"
                canSubmit={connectionsEnabled} unavailableMessage={featureLoadNotice} submitConnection={async input => {
                  const result = await client.api.chat!.saveConnection!(route.companionId, input);
                  if (result.result === "CONNECTED") {
                    refreshModes();
                    void loadOwnerCompanions(true);
                    setSetupNotice(`已保存「${connectionTarget.displayName}」的连接`);
                    setNav(current => current.stack.at(-1) === route ? popRoute(current) : current);
                  }
                  return result;
                }} />
            </ScrollView> : <Centered title="当前无法为这位家机配置连接。" />}
        </KeyboardAvoidingView>
      )}

      {route.type === "social-activation" && ownerId && (
        <SocialActivationScreen
          api={client.api}
          companion={route}
          onActivated={({ persona, twin }) => {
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
            setNav(current => current.stack.at(-1) === route ? popRoute(current) : current);
          }}
        />
      )}

      {route.type === "controls" && (
        <ControlsScreen
          api={client.api}
          companionId={route.companionId}
          companionName={availableCompanions.find(item => item.companionId === route.companionId)?.displayName ?? companionDisplayName}
          onVisibilitySaved={() => {
            invalidateCompanionViews();
            invalidateCommunity();
          }}
          diaryClient={diaryClient}
          onChatSettings={canUseChat ? () => setNav(current => pushRoute(current, { type: "chat-settings", companionId: route.companionId })) : undefined}
        />
      )}

      {!isMoment && route.type === "root" && (
        <FloatingGlassTabs
          current={nav.rootTab}
          unread={unread}
          myBadge={feedbackUnread}
          showEdgeFade={nav.rootTab !== "home"}
          onSelect={(tab) => setNav((state) => selectTab(state, tab))}
        />
      )}

      <IdentitySwitcher
        visible={switcherOpen}
        identity={identity}
        ownerNickname={ownerNickname}
        ownerAvatar={ownerAvatar}
        companions={rosterForSetup.length ? { kind: "success", value: { items: rosterForSetup } } : ownerCompanions}
        pending={identitySwitchPending}
        error={identitySwitchError}
        modes={companionModes}
        onRetryCompanions={() => { void loadOwnerCompanions(true); refreshModes(); }}
        onClose={() => { setSwitcherOpen(false); setIdentitySwitchError(undefined); }}
        onOwner={() => void switchIdentity({ kind: "OWNER" })}
        onCompanion={(item) => void switchCompanionFromUi(item)}
      />

      {birthSheet && openBirthday && <BirthDateSheet value={birth.value} reload={birth.reload}
        onSave={birth.save} onClose={() => setBirthSheet(false)} />}

      {route.type === "settings" && (
        <SettingsScreen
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
          onBirthday={openBirthday}
          serverVersion={features?.version}
          minAppVersion={features?.minAppVersion}
          onSwitchIdentity={() => setSwitcherOpen(true)}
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
        />
      )}

      {route.type === "legal" && (
        <LegalScreen doc={route.doc} />
      )}

      {identityToastText ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 12,
            alignSelf: "center",
            zIndex: 85,
            opacity: identityToastAnim,
            transform: [
              {
                translateY: reducedMotion
                  ? 0
                  : identityToastAnim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }),
              },
            ],
          }}
        >
          <View
            style={[
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingVertical: 7,
                borderRadius: RADIUS.pill,
                borderWidth: 0.5,
                borderColor: skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)",
                overflow: "hidden",
              },
              opticalCapsulePadding("leadingIcon", 12),
            ]}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="swap-horizontal" size={13} color={ui.accentInk} />
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: ui.ink }}>{identityToastText}</Text>
          </View>
        </Animated.View>
      ) : null}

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
    </SafeAreaView>
    </AvatarReadContext.Provider>
    </SpatialDepthStage>
    </ModalDepthProvider>
  );
}

function WorldScreen({
  state,
  onPreviewFriend,
  isMockMode = false,
  scrollRef,
  onScroll,
  onOpenActor,
  onOpenEncounter,
  onRetry,
}: {
  state: LoadState<WorldCollection>;
  onPreviewFriend?: () => void;
  isMockMode?: boolean;
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onScroll: (y: number) => void;
  onOpenActor: (companionId: string) => void;
  onOpenEncounter: (item: WorldItem) => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading />;
  if (state.kind === "empty") {
    return <Centered title="公共社区还没有可见内容" body="这里会展示真实发布或授权公开的社区记录。" />;
  }
  if (state.kind === "error") {
    return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;
  }
  if (state.kind !== "success") return <Centered title="公共社区暂时无法连接。" />;

  const items = state.value.items.filter(item => item.kind !== "ENCOUNTER_EXCERPT");

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.content}
      contentContainerStyle={styles.feed}
      onScroll={(event) => onScroll(event.nativeEvent.contentOffset.y)}
      scrollEventThrottle={100}
    >
      <View style={styles.feedHeading}>
        <Text style={styles.feedTitle}>{isMockMode ? "社区动态 · 演示数据" : "社区动态"}</Text>
        {onPreviewFriend && <CommunityButton label="互关好友" onPress={onPreviewFriend} glass />}
      </View>

      {items.length === 0 && (
        <View style={styles.feedEnd}><Text style={styles.tinyMuted}>当前加载的记录里没有这一类内容。</Text></View>
      )}

      {items.map((item) => (
        <FeedItem
          key={item.id}
          item={item}
          isMockMode={isMockMode}
          onOpenActor={item.author.companionId ? () => onOpenActor(item.author.companionId!) : undefined}
          onOpen={() => onOpenEncounter(item)}
        />
      ))}

      <View style={styles.feedEnd}>
        <Text style={styles.tinyMuted}>到这里了。</Text>
      </View>
    </ScrollView>
  );
}

function FeedItem({
  item,
  isMockMode,
  onOpenActor,
  onOpen,
}: {
  item: WorldItem;
  isMockMode: boolean;
  onOpenActor?: () => void;
  onOpen: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const canOpen = item.viewerCapabilities.openDetail === true && item.source.type === "ENCOUNTER";
  const hasMedia = (item.media?.length ?? 0) > 0;

  return (
    <View style={styles.feedItem}>
      <Pressable style={styles.feedAuthorRow} disabled={!onOpenActor} onPress={onOpenActor}>
        <StableAvatar
          entityId={item.author.displayName}
          name={item.author.displayName}
          role={item.author.subjectKind === "OWNER" ? "owner" : "companion"}
          size={38}
        />
        <View style={styles.feedAuthorText}>
          <View style={styles.feedAuthorLine}>
            <Text style={styles.feedAuthorName} numberOfLines={1}>{item.author.displayName}</Text>
          </View>
          <Text style={styles.feedMeta}>{formatDate(item.publishedAt)}</Text>
        </View>
      </Pressable>

      {item.body && (
        <Text style={styles.feedBody}>
          {item.body.split(/(#[^\s#]+)/g).map((seg, i) =>
            seg.startsWith("#") ? (
              <Text key={i} style={{ color: ui.accent, fontWeight: "600" }}>{seg}</Text>
            ) : (
              <Text key={i}>{seg}</Text>
            ),
          )}
        </Text>
      )}

      {item.completeness === "PARTIAL" && (
        <View style={styles.inlineNotice}>
          <Text style={styles.inlineNoticeText}>有一部分没回来。</Text>
        </View>
      )}

      {hasMedia ? (
        <View style={styles.mediaStack}>
          {item.media!.map((media, index) => {
            if (isMockMode && media.type === "LOCAL_PREVIEW_IMAGE" && typeof media.key === "string" && LOCAL_PREVIEW_IMAGES[media.key]) {
              return <Image key={index} source={LOCAL_PREVIEW_IMAGES[media.key]} resizeMode="cover" style={styles.feedMediaImage} />;
            }
            const presentation = toStage1MediaPresentation(media);
            if (presentation.kind === "IMAGE") {
              return (
                <Image
                  key={`${item.id}-media-${index}`}
                  source={{ uri: presentation.url }}
                  accessibilityLabel={presentation.alt}
                  resizeMode="cover"
                  style={styles.feedMediaImage}
                />
              );
            }
            return (
              <View key={`${item.id}-media-${index}`} style={styles.mediaUnavailable}>
                <Text style={styles.noMediaGlyph}>⌁</Text>
                <Text style={styles.noMediaText}>{presentation.label}</Text>
              </View>
            );
          })}
        </View>
      ) : (
        item.body ? null : (
          <View style={styles.noMedia}>
            <Text style={styles.noMediaGlyph}>⌁</Text>
            <Text style={styles.noMediaText}>这条记录没有媒体内容</Text>
          </View>
        )
      )}

      {canOpen && (
        <View style={styles.feedActions}>
          <Pressable onPress={onOpen}>
            <Text style={styles.accentLink}>查看详情 →</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function EncounterScreen({
  state,
  onRetry,
  onProfile,
  onMoment,
  momentMode,
  companionName,
}: {
  state: LoadState<EncounterDetail>;
  onRetry: () => void;
  onProfile: (companionId: string) => void;
  onMoment: () => void;
  momentMode: boolean;
  companionName: string;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading />;
  if (state.kind === "error") {
    return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;
  }
  if (state.kind !== "success") return <Centered title="这次暂时看不了。" />;

  const e = state.value;
  const participants = [
    e.participants.find((participant) => participant.role === "INITIATOR"),
    e.participants.find((participant) => participant.role === "RESPONDER"),
  ];

  const renderParticipant = (
    participant: EncounterDetail["participants"][number] | undefined,
    fallbackName: string,
  ) => {
    const displayName =
      participant?.presentationAvailable === true && participant.displayName
        ? participant.displayName
        : fallbackName;
    const avatar = participant?.presentationAvailable === true ? participant.avatar : undefined;
    const canOpen =
      participant?.profileAvailable === true &&
      typeof participant.companionId === "string";

    return (
      <Pressable
        style={styles.participant}
        disabled={!canOpen}
        onPress={() => {
          if (canOpen && participant?.companionId) onProfile(participant.companionId);
        }}
      >
        <StableAvatar entityId={participant?.companionId ?? displayName} name={displayName} role="companion" uri={avatar} size={46} />
        <Text style={styles.participantName} numberOfLines={2} ellipsizeMode="tail">{displayName}</Text>
        {participant?.presentationAvailable === true && participant.handle && (
          <Text style={styles.participantHandle} numberOfLines={2} ellipsizeMode="tail">@{participant.handle}</Text>
        )}
      </Pressable>
    );
  };

  return (
    <ScrollView
      style={styles.secondaryPage}
      contentContainerStyle={momentMode ? styles.moment : styles.encounterPage}
    >
      {momentMode ? (
        <>
          <Text style={styles.momentBrand}>COMPANION_SOCIAL</Text>
          <Text style={styles.momentLabel}>MOMENT</Text>
          <Text style={styles.momentTitle}>{e.status}</Text>
          <Text style={styles.momentDate}>{formatDate(e.occurredAt)}</Text>
          <View style={styles.momentRule} />
          <Text style={styles.momentBody}>{e.body ?? "没留下图，也没留下话。"}</Text>
          <Pressable style={styles.secondaryPill} onPress={onMoment}>
            <Text style={styles.secondaryPillText}>回来</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={styles.encounterHero}>
            <Text style={styles.encounterKicker}>ENCOUNTER</Text>
            <SecondaryHeading title="相遇" />
            <Text style={styles.encounterMeta}>{formatDate(e.occurredAt)}</Text>
          </View>

          <View style={styles.participantRail}>
            {renderParticipant(participants[0], companionName)}
            <View style={styles.connectionLine} />
            <View style={styles.encounterBadge}><Text style={styles.encounterBadgeText}>相遇</Text></View>
            <View style={styles.connectionLine} />
            {renderParticipant(participants[1], "另一位家机")}
          </View>

          <View style={styles.encounterPanel}>
            <Text style={styles.sectionLabel}>状态</Text>
            <Text style={styles.encounterStatus}>{e.status}</Text>
            <Text style={styles.bodyText}>{e.body ?? "没留下内容。状态还在。"}</Text>
            {e.completeness === "PARTIAL" && (
              <Text style={styles.warning}>有一部分没回来。</Text>
            )}
          </View>

          <View style={styles.actionStack}>
            {e.participants.some((participant) => participant.profileAvailable && participant.companionId) ? (
              <Text style={styles.tinyMuted}>点参与者头像可以查看已授权主页。</Text>
            ) : (
              <Text style={styles.tinyMuted}>参与者主页当前不可用。</Text>
            )}
            <Pressable style={styles.secondaryPill} onPress={onMoment}>
              <Text style={styles.secondaryPillText}>留一下</Text>
            </Pressable>
          </View>

          <View style={styles.traceBlock}>
            <Text style={styles.sectionLabel}>TRACE</Text>
            <Text style={styles.tinyMuted}>ID · {e.encounterId.slice(0, 8)}</Text>
            <Text style={styles.tinyMuted}>记录还在。</Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}


function LifeScreen({
  state,
  isCompanion,
  companionName,
  homeName,
  onRetry,
  onOpenEncounter,
}: {
  state: LoadState<LifeContinuityCollection>;
  isCompanion: boolean;
  companionName: string;
  homeName?: string;
  onRetry: () => void;
  onOpenEncounter: (item: LifeContinuityItem) => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (state.kind === "loading" || state.kind === "idle") return <Loading label="正在读取生活记录…" />;
  if (state.kind === "error") return <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} />;

  return (
    <ScrollView style={styles.secondaryPage} contentContainerStyle={styles.lifePage}>
      <SecondaryHeading title={homeName ? "生活记录" : isCompanion ? `${companionName} 的生活` : "生活"} />
      <Text style={styles.lifeSub}>
        {homeName ?? (isCompanion
          ? "这里只放已经确认的痕迹。没发生的，不补。"
          : "你不在的时候，TA 们留下的东西会在这里。")}
      </Text>

      {state.kind === "empty" && (
        <View style={styles.timelineCard}>
          <Text style={styles.bodyText}>{homeName ? "这里还没有生活记录。" : "最近没什么新鲜事。"}</Text>
        </View>
      )}

      {state.kind === "success" && (
        <View style={styles.lifeTimelineList}>
          {state.value.items
            .map((item: LifeContinuityItem) => (
              <PressableScale variant="card" haptic="selection"
                key={item.id}
                style={styles.lifeContinuityCard} contentStyle={styles.lifeCardContent}
                disabled={item.kind !== "ENCOUNTER" || item.viewerCapabilities.openDetail !== true}
                onPress={() => onOpenEncounter(item)}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionLabel}>{item.kind === "ENCOUNTER" ? "相遇" : "新经历"}</Text>
                  {item.kind === "ENCOUNTER" && item.viewerCapabilities.openDetail === true && (
                    <Text style={styles.accountArrow}>›</Text>
                  )}
                </View>
                <Text style={styles.lifeContinuityTitle}>{homeName ? item.title : `${item.companion.displayName} · ${item.title}`}</Text>
                {item.counterpart?.displayName && (
                  <Text style={styles.tinyMuted}>和 {item.counterpart.displayName}</Text>
                )}
                {item.summary && <Text style={styles.bodyText}>{item.summary}</Text>}
                <Text style={styles.feedMeta}>{formatDate(item.occurredAt)}</Text>
              </PressableScale>
            ))}
        </View>
      )}
    </ScrollView>
  );
}

function MyScreen({
  identity,
  avatar,
  community,
  isSampleCompanion,
  companionName,
  companions,
  selfProfile,
  homeCompanionId,
  companionModes,
  visible,
  onOpenCompanionHome,
  onAddCompanion,
  onOpenCompanionProfile,
  onOpenCompanionChat,
  onFollowList,
  contentTab,
  onContentTab,
  communityPrivacy,
  onOpenPostDetail,
  onRefresh,
  communityRevision,
  onEditHumanProfile,
}: {
  community?: CommunityClient;
  identity: LoadState<ActiveIdentityContext>;
  avatar?: string | null;
  isSampleCompanion: boolean;
  companionName: string;
  companions: LoadState<OwnerCompanionCollection>;
  selfProfile: LoadState<CompanionProfile>;
  homeCompanionId?: string;
  companionModes: CompanionModes;
  visible: boolean;
  onOpenCompanionHome: (item: OwnerCompanionSummary) => void;
  onAddCompanion: () => void;
  onOpenCompanionProfile: (item: OwnerCompanionSummary) => void;
  onOpenCompanionChat?: (item: OwnerCompanionSummary) => void;
  onFollowList: (direction: FollowDirection) => void;
  communityRevision: number;
  contentTab: ProfileContentTab;
  onContentTab: (tab: ProfileContentTab) => void;
  communityPrivacy?: CommunityPrivacy;
  onOpenPostDetail: (postId: string) => void;
  onRefresh: () => void;
  onEditHumanProfile?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();

  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [ownProfile, setOwnProfile] = useState<CommunityProfile>();
  const [refreshing, setRefreshing] = useState(false);
  const [manualRefreshTick, setManualRefreshTick] = useState(0);
  const subject = identity.kind === "success" ? identity.value.activeSubject : undefined;
  const actorKind = subject?.kind;
  const actorId = subject?.id;

  useEffect(() => {
    if (!community || !actorKind || !actorId) {
      setRefreshing(false);
      setCommunityLoading(false);
      setOwnProfile(undefined);
      setCommunityError("");
      return;
    }
    const viewer = { kind: actorKind, id: actorId };
    let active = true;
    setCommunityLoading(true);
    setCommunityError("");
    void community.profile(viewer).then(profile => {
      if (active) setOwnProfile(profile);
    }).catch(error => {
      if (!active) return;
      if (error instanceof ApiProblemError && (error.status === 401 || error.status === 403 || error.status === 404)) {
        setOwnProfile(undefined);
      }
      setCommunityError(safeClientMessage(error).title);
    }).finally(() => {
      if (active) {
        setCommunityLoading(false);
        setRefreshing(false);
      }
    });
    return () => { active = false; };
  }, [community, actorKind, actorId, communityRevision, manualRefreshTick]);
  const displayName = ownProfile?.displayName ?? subject?.presentation.displayName
    ?? (isSampleCompanion ? companionName : "我的账号");
  const bio = ownProfile?.bio;
  const ownedItems = companions.kind === "success" ? companions.value.items : [];
  const defaultSkin = skin.id === "default";
  const ink = defaultSkin ? ui.ink : skin.colors.ink;
  const muted = defaultSkin ? ui.muted : skin.colors.inkSub;

  const scrollY = useRef(new Animated.Value(0)).current;
  const contentFade = useRef(new Animated.Value(1)).current;
  const identitySwitchKey = `${actorKind ?? "none"}:${actorId ?? "none"}`;
  const prevSwitchKey = useRef(identitySwitchKey);

  useEffect(() => {
    if (prevSwitchKey.current === identitySwitchKey) return;
    prevSwitchKey.current = identitySwitchKey;
    if (reducedMotion) {
      contentFade.setValue(1);
      return;
    }
    contentFade.stopAnimation();
    contentFade.setValue(0.18);
    Animated.timing(contentFade, {
      toValue: 1,
      duration: 180,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [contentFade, identitySwitchKey, reducedMotion]);

  useEffect(() => () => contentFade.stopAnimation(), [contentFade]);

  function refreshMy() {
    if (communityLoading) return;
    setRefreshing(true);
    setManualRefreshTick(t => t + 1);
    onRefresh();
  }

  return (
    <Animated.View style={[styles.rootContent, { opacity: contentFade }]}>
      <Animated.ScrollView
        style={styles.rootContent}
        contentContainerStyle={[styles.mySocialPage, { paddingBottom: CHROME.scrollBottomClearance + CHROME.sectionGap * 2 }]}
        scrollEventThrottle={16}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: Platform.OS !== "web" },
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={ui.accentInk}
            colors={[ui.accentInk]}
            onRefresh={refreshMy}
          />
        }
      >
        <UnifiedProfileView name={displayName} role={isSampleCompanion ? "companion" : "owner"}
          avatar={avatar === undefined ? ownProfile?.avatar : avatar} bio={bio}
          interactive handle={ownProfile?.handle ?? (isSampleCompanion && selfProfile.kind === "success" ? selfProfile.value.handle : undefined)}
          stats={ownProfile} onFollowList={onFollowList} scrollY={scrollY}
          primaryAction={onEditHumanProfile ? { label: "编辑资料", onPress: onEditHumanProfile } : undefined} />

      {!isSampleCompanion && (companions.kind === "success" || companions.kind === "empty") && (
        <View style={{ gap: 8 }}>
          <View style={styles.postSectionHeader}>
            <Text style={[styles.privateHomeSectionTitle, { color: ink }]}>我的家机 ({companions.kind === "success" ? companions.value.items.length : 0})</Text>
          </View>
          <ProfileCompanionRail visible={visible} items={ownedItems} modes={companionModes} currentId={homeCompanionId} onAdd={onAddCompanion}
            onProfile={onOpenCompanionProfile} onChat={onOpenCompanionChat} onHome={onOpenCompanionHome} />
        </View>
      )}

      {community && actorKind && actorId && (
        <View style={styles.myContents}>
          <ProfileContentHeader kind="personal" selected={contentTab} onSelect={onContentTab} />
          {contentTab === "posts" && communityError !== "" && (
            <View>
              <Text accessibilityRole="alert" style={[styles.heroBio, { color: muted }]}>{communityError}</Text>
              <CommunityButton label="重试读取社区资料" onPress={refreshMy} />
            </View>
          )}
          {((contentTab === "posts" && !ownProfile && communityLoading) || (contentTab !== "posts" && !communityPrivacy))
            && <DewdropLoader size="sm" accessibilityLabel="正在读取个人内容" />}
          {((contentTab === "bookmarks" && communityPrivacy?.showBookmarks === false)
            || (contentTab === "likes" && communityPrivacy?.showLikes === false))
            ? <Text style={styles.myContentNote}>已在本机隐藏，可在设置中的「隐私设置」恢复显示。</Text>
            : ((contentTab === "posts" && ownProfile) || (contentTab !== "posts" && communityPrivacy)) && (
              <MyCommunityContent key={contentTab} client={community} actorKind={actorKind} actorId={actorId}
                authorId={contentTab === "posts" ? ownProfile?.id : undefined}
                tab={contentTab} revision={communityRevision} refreshTick={manualRefreshTick} onOpenPost={onOpenPostDetail} />
            )}
        </View>
      )}
      </Animated.ScrollView>
      <ProgressiveBlurEdge edge="top" height={24} style={{ position: "absolute", top: 0, left: 0, right: 0 }} />
    </Animated.View>
  );
}

function ProfilePostEntrance({ index, reduced, children }: { index: number; reduced: boolean; children: React.ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.timing(progress, {
      toValue: 1, duration: 270, delay: Math.min(index, 6) * 40, useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [index, progress, reduced]);
  return <Animated.View style={!reduced && {
    opacity: progress,
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
  }}>{children}</Animated.View>;
}

function MyCommunityContent({ client, actorKind, actorId, authorId, tab, revision, refreshTick, onOpenPost }: {
  client: CommunityClient;
  actorKind: ActorContext["kind"];
  actorId: string;
  authorId?: string;
  tab: ProfileContentTab;
  revision: number;
  refreshTick: number;
  onOpenPost: (postId: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const scope = useRef(new CommunityRequestScope());
  const [page, setPage] = useState<{ items: CommunityPost[]; nextCursor: string | null }>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<{ message: string; cursor?: string }>();

  const load = useCallback(async (cursor?: string) => {
    const current = scope.current.begin();
    const viewer = { kind: actorKind, id: actorId };
    setLoading(true);
    setFailed(undefined);
    if (!cursor) setPage(undefined);
    try {
      const result = tab === "bookmarks"
        ? await client.bookmarks!(viewer, cursor)
        : await client.feed(viewer, { authorId, cursor });
      if (!current()) return;
      const posts = tab === "likes" ? result.items.filter(post => post.likedByMe) : result.items;
      setPage(previous => ({
        items: cursor && previous
          ? [...new Map([...previous.items, ...posts].map(post => [post.id, post])).values()] : posts,
        nextCursor: result.nextCursor === cursor ? null : result.nextCursor,
      }));
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiProblemError && (error.status === 401 || error.status === 403)) setPage(undefined);
      setFailed({ message: safeClientMessage(error).title, cursor });
    } finally {
      if (current()) setLoading(false);
    }
  }, [client, actorKind, actorId, authorId, tab]);

  const available = tab !== "bookmarks" || !!client.bookmarks;
  useEffect(() => {
    if (!available) return;
    void load();
    const requests = scope.current;
    return () => requests.invalidate();
  }, [available, load, revision, refreshTick]);

  if (!available) return <Text style={styles.myContentNote}>当前版本暂不支持读取收藏。</Text>;
  const next = page?.nextCursor;
  const empty = tab === "posts" ? "暂无动态" : tab === "bookmarks" ? "暂无收藏"
    : next ? "已查看的动态中暂无赞过的内容。" : "当前可查询的社区动态中暂无赞过的内容。";

  return (
    <View style={styles.privateHomeRecordList}>
      {tab === "likes" && <Text style={styles.myContentNote}>从当前可见的社区动态中查找。较早或已不可见的点赞可能未包含。</Text>}
      {page?.items.map((post, index) => {
        const images = post.media?.filter(item => item.kind === "IMAGE") ?? [];
        const firstImage = images[0];
        return (
          <ProfilePostEntrance key={post.id} index={index} reduced={reducedMotion}><Pressable accessibilityRole="button" onPress={() => onOpenPost(post.id)}
            style={({ pressed }) => [styles.privateHomeRecordRow, pressed && styles.myRowPressed]}>
            <View style={styles.privateHomeRecordText}>
              <Text style={styles.privateHomeRecordTitle} numberOfLines={3}>{post.body}</Text>
              <Text style={styles.privateHomeRecordCaption}>{formatDate(post.createdAt)}</Text>
            </View>
            {firstImage && (
              <View style={styles.myThumbnail}>
                <AuthPostImage path={firstImage.path} alt={firstImage.alt} postId={post.id}
                  publicMedia={post.visibility === "PUBLIC"} resolveMedia={client.postMediaSource}
                  cacheScope={`${actorKind}:${actorId}`} style={StyleSheet.absoluteFill} />
                {images.length > 1 && <Text style={styles.myThumbnailCount}>+{images.length - 1}</Text>}
              </View>
            )}
          </Pressable></ProfilePostEntrance>
        );
      })}
      {!loading && !failed && page?.items.length === 0 && <GlassEmptyState icon="albums-outline" title={empty} compact />}
      {loading && <DewdropLoader size="sm" accessibilityLabel="正在加载个人内容" />}
      {failed && <>
        <Text accessibilityRole="alert" style={styles.myContentNote}>{failed.message}</Text>
        <CommunityButton label="重试" onPress={() => void load(failed.cursor)} />
      </>}
      {!loading && !failed && next && <CommunityButton label={tab === "likes" ? "继续查找" : "加载更多"} onPress={() => void load(next)} />}
    </View>
  );
}

function IdentitySwitcher({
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
  const activeRim = skin.isDark ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.92)";

  return (
    <BottomSheet visible={visible} title="切换账号" onClose={onClose}>
        <View style={styles.identitySheet}>
          {error && <Text accessibilityRole="alert" style={styles.tinyMuted}>{error}</Text>}
          <Text style={styles.sheetLabel}>我的账号</Text>

          <Pressable
            style={[styles.switchAccountRow, ownerActive && [styles.switchAccountRowActive, { borderColor: activeRim }]]}
            onPress={onOwner}
            disabled={pending}
          >
            <StableAvatar entityId={ownerName} role="owner" name={ownerName} uri={ownerAvatar} size={42} />
            <View style={styles.switchAccountText}>
              <Text style={styles.switchAccountName}>{ownerName}</Text>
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
            const active = activeKind !== "OWNER" && activeId === item.companionId;
            return (
              <Pressable
                key={item.companionId}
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
                  {!item.socialReady && (
                    <Text style={styles.accountHandle}>尚未公开到社区</Text>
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

function Loading({ label = "稍等。" }: { label?: string } = {}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <DewdropLoader size="md" label={label} />
    </View>
  );
}

function Centered({ title, body }: { title: string; body?: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <Text style={styles.centerTitle}>{title}</Text>
      {body ? <Text style={styles.centerBody}>{body}</Text> : null}
    </View>
  );
}

function ErrorState({
  title,
  retry,
  onRetry,
  onSignOut,
}: {
  title: string;
  retry: boolean;
  onRetry: () => void;
  onSignOut?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <GlassEmptyState
        icon="cloud-offline-outline"
        title={title}
        subtitle="请检查网络连接后再试一次"
        actionLabel={retry ? "重试" : undefined}
        onAction={retry ? onRetry : undefined}
        secondaryActionLabel={onSignOut ? "退出登录" : undefined}
        onSecondaryAction={onSignOut}
      />
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  draftSavedNotice: {
    position: "absolute", alignSelf: "center", top: CHROME.screenInset, zIndex: 1,
    paddingHorizontal: CHROME.screenInset, paddingVertical: 8, borderRadius: RADIUS.pill,
    backgroundColor: ui.white, borderColor: ui.line, borderWidth: StyleSheet.hairlineWidth,
  },
  draftSavedText: { color: ui.ink, fontWeight: "600", fontSize: 13 },
  postSectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  safe: { flex: 1, backgroundColor: "transparent" },
  content: { flex: 1 },

  rootContent: { flex: 1 },
  contentNotice: { paddingHorizontal: CHROME.screenInset, gap: 4, alignItems: "flex-start" },
  inactiveRoot: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0, zIndex: -1 },
  privateHomeSectionTitle: { marginTop: 28, fontSize: 18, fontWeight: "700", color: ui.ink },
  privateHomeRecordList: { marginTop: 12, gap: 9 },
  privateHomeRecordRow: { minHeight: 70, paddingHorizontal: CHROME.screenInset, paddingVertical: 14, backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter, flexDirection: "row", alignItems: "center", gap: CHROME.gridGap,
    ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow },
  myRowPressed: { opacity: 0.8 },
  myThumbnail: { width: 56, height: 56, overflow: "hidden", borderRadius: RADIUS.micro, backgroundColor: ui.accentWash },
  myThumbnailCount: { position: "absolute", right: 4, bottom: 4, overflow: "hidden", backgroundColor: ui.accent,
    color: ui.onAccent, borderRadius: RADIUS.pill, paddingHorizontal: 5, paddingVertical: 1, fontSize: 10, fontWeight: "700" },
  myContents: { marginTop: CHROME.sectionGap },
  myContentNote: { color: ui.muted, fontSize: 13, lineHeight: 20, paddingVertical: 8 },

  privateHomeRecordText: { flex: 1 },
  privateHomeRecordTitle: { fontSize: 14, fontWeight: "600", color: ui.ink },
  privateHomeRecordCaption: { marginTop: 5, fontSize: 11, color: ui.muted },

  feed: { paddingBottom: 26 },
  feedHeading: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  feedTitle: { fontSize: 26, lineHeight: 32, fontWeight: "700", color: ui.ink, letterSpacing: -0.6 },
  feedItem: {
    backgroundColor: ui.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ui.line,
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 12,
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 1,
  },
  feedAuthorRow: { flexDirection: "row", alignItems: "center" },
  feedAuthorText: { flex: 1, marginLeft: 10 },
  feedAuthorLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  feedAuthorName: { fontSize: 14, fontWeight: "600", color: ui.ink },
  feedMeta: { marginTop: 2, fontSize: 11, color: ui.placeholder },
  feedBody: { marginTop: 12, fontSize: 15, lineHeight: 22, color: ui.ink },
  mediaStack: { gap: 8, marginTop: 4 },
  feedMediaImage: { width: "100%", height: 196, borderRadius: 16, backgroundColor: ui.accentWash },
  mediaUnavailable: { minHeight: 120, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: ui.background[0], gap: 6, padding: 16 },
  noMedia: {
    height: 150,
    marginTop: 13,
    borderRadius: 16,
    backgroundColor: ui.background[0],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  noMediaGlyph: { fontSize: 30, color: ui.placeholder },
  noMediaText: { marginTop: 4, fontSize: 12, color: ui.placeholder },
  feedActions: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accentLink: { fontSize: 12, fontWeight: "600", color: ui.accentInk },
  feedEnd: { padding: 24, alignItems: "center" },

  encounterPage: { padding: 18, paddingBottom: 44 },
  encounterHero: { paddingVertical: 14, alignItems: "center" },
  encounterKicker: { fontSize: 10, letterSpacing: 1.2, color: ui.accentInk, fontWeight: "700" },
  encounterMeta: { marginTop: 6, fontSize: 12, color: ui.placeholder },
  participantRail: { marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  participant: { flex: 1, minWidth: 0, alignItems: "center" },
  participantName: { marginTop: 6, fontSize: 11, lineHeight: 15, textAlign: "center", color: ui.muted },
  participantHandle: { marginTop: 3, fontSize: 10, lineHeight: 14, textAlign: "center", color: ui.placeholder },
  connectionLine: { width: 18, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  encounterBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ui.iceBlue,
  },
  encounterBadgeText: { fontSize: 10, color: ui.accentInk, fontWeight: "600" },
  encounterPanel: {
    marginTop: 24,
    paddingVertical: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  sectionLabel: { fontSize: 10, letterSpacing: 1.1, color: ui.placeholder, fontWeight: "600" },
  encounterStatus: { marginTop: 8, fontSize: 22, fontWeight: "700", color: ui.ink },
  bodyText: { marginTop: 10, fontSize: 15, lineHeight: 23, color: ui.ink },
  warning: { marginTop: 10, fontSize: 12, color: ui.warning },
  actionStack: { marginTop: 22, gap: 10 },
  secondaryPill: {
    minHeight: 42,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ui.line,
    backgroundColor: ui.background[0],
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryPillText: { color: ui.ink, fontSize: 13, fontWeight: "600" },
  traceBlock: { marginTop: 26, gap: 6 },

  moment: { flexGrow: 1, padding: 28, justifyContent: "center" },
  momentBrand: { position: "absolute", top: 18, right: 20, fontSize: 10, letterSpacing: 1.4, fontWeight: "800", color: ui.placeholder },
  momentLabel: { fontSize: 10, letterSpacing: 1.4, color: ui.accentInk, fontWeight: "700" },
  momentTitle: { marginTop: 10, fontSize: 32, lineHeight: 38, fontWeight: "700", color: ui.ink },
  momentDate: { marginTop: 8, fontSize: 12, color: ui.placeholder },
  momentRule: { marginVertical: 22, height: StyleSheet.hairlineWidth, backgroundColor: ui.line },
  momentBody: { fontSize: 16, lineHeight: 25, color: ui.ink, marginBottom: 24 },


  secondaryPage: { flex: 1 },

  lifePage: { padding: CHROME.screenInset, paddingBottom: 44 },
  lifeSub: { marginTop: 10, fontSize: 14, lineHeight: 22, color: ui.muted },
  lifeTimelineList: { marginTop: 22, gap: 10 },
  lifeContinuityCard: { padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white, ...SOFT_SURFACE_SHADOW, shadowColor: ui.shadow },
  lifeCardContent: { gap: CHROME.gridGap / 2 },
  lifeContinuityTitle: { marginTop: 7, fontSize: 16, lineHeight: 22, fontWeight: "700", color: ui.ink },
  timelineCard: { marginTop: CHROME.gridGap, padding: CHROME.screenInset, borderRadius: RADIUS.cardOuter, backgroundColor: ui.white },
  accountHandle: { marginTop: 3, fontSize: 11, color: ui.placeholder },
  accountArrow: { fontSize: 22, color: ui.placeholder, fontWeight: "300" },

  identitySheet: { gap: 8 },
  sheetLabel: { marginTop: 14, marginBottom: 4, fontSize: 12, fontWeight: "600", color: ui.muted },
  switchAccountRow: {
    minHeight: 68,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  switchAccountRowActive: {
    borderWidth: 1,
    backgroundColor: ui.accentWash,
  },
  switchAccountText: { flex: 1, minWidth: 0, marginLeft: 12 },
  switchAccountName: { fontSize: 14, fontWeight: "700", color: ui.ink },
  activeCheckBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 0.5,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  inlineNotice: {
    alignSelf: "flex-start",
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ui.warningSurface,
  },
  inlineNoticeText: { fontSize: 11, color: ui.warning },
  center: { flex: 1, padding: 28, alignItems: "center", justifyContent: "center", gap: 12 },
  centerTitle: { fontSize: 22, lineHeight: 28, fontWeight: "700", textAlign: "center", color: ui.ink },
  centerBody: { maxWidth: 360, fontSize: 14, lineHeight: 21, color: ui.muted, textAlign: "center" },
  tinyMuted: { fontSize: 11, lineHeight: 17, color: ui.placeholder },
  disabled: { opacity: 0.38 },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: "transparent",
  },
  headerIconInner: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 20,
  },
  mySocialPage: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 18,
  },
  heroBio: {
    fontSize: 13,
    marginTop: 4,
    textAlign: "center",
  },
});
