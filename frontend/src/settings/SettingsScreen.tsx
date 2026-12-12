import type { PushStatus } from "../push/usePush";
import { PressableScale } from "../components/PressableScale";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import React, { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Animated, Easing, Keyboard, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { LinearGradient } from "expo-linear-gradient";
import { hapticImpactMedium, hapticSelection } from "../utils/haptics";
import { opticalCapsulePadding } from "../components/OpticalCapsule";
import Constants, { ExecutionEnvironment } from "expo-constants";
import appConfig from "../../app.json";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { SelfServiceResult } from "../auth/account-session";
import type { ChatClient } from "../chat/client";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { saveAccountExport } from "./account-export";
import { DreamcoreGlassSplash } from "../components/splash";
import { LiquidColorSliders } from "./LiquidColorSliders";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { LiquidProgressButton } from "../components/LiquidProgressButton";
import { BottomSheet } from "../components/BottomSheet";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { StableAvatar } from "../components/StableAvatar";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import type { LegalDocKind } from "../state/navigation";
import { useSkin, useThemedStyles, TEXT_SIZES } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { WalletBalance } from "../wallet/WalletBalance";
import { clearAppCache, formatCacheBytes, readPlaybackCacheBytes } from "./cache-management";

import { CommunityButton, POST_VISIBILITY_LABELS } from "../community/components";
import { POST_VISIBILITIES, type CommunityPrivacy, type useCommunityPrivacy } from "../community/privacy-preferences";
import { CitySettings } from "./CitySettings";
import { needsAppUpdate } from "./version";

export function SettingsScreen({
  account,
  exportAccount,
  closeAccount,
  ownerName,
  avatar,
  isCompanion,
  walletClient,
  companionWeather,
  pushStatus,
  onBirthday,
  serverVersion,
  minAppVersion,
  onSwitchIdentity,
  onBlocks,
  onBringCompanion,
  onAgentSettings,
  onOpenFeedback,
  feedbackUnread = 0,
  communityPrivacy,
  onOpenLegal,
  onOpenCovenant,
}: {
  account?: {
    email?: string;
    signOut: () => void;
    updatePassword?: (password: string) => Promise<SelfServiceResult>;
  };
  exportAccount?: () => Promise<string>;
  closeAccount?: (password: string) => Promise<SelfServiceResult>;
  ownerName: string;
  avatar?: string | null;
  isCompanion: boolean;
  walletClient?: ChatClient;
  companionWeather?: boolean;
  pushStatus?: PushStatus;
  onBirthday?: () => void;
  serverVersion?: string;
  minAppVersion?: string;
  onSwitchIdentity: () => void;
  onBlocks?: () => void;
  onBringCompanion?: () => void;
  onAgentSettings?: () => void;
  onOpenFeedback?: () => void;
  feedbackUnread?: number;
  communityPrivacy?: ReturnType<typeof useCommunityPrivacy>;
  onOpenCovenant?: () => void;
  onOpenLegal?: (doc: LegalDocKind) => void;
}) {
  const { skin, ui, textSize, setTextSize } = useSkin();
  const reducedMotion = useReducedMotion();
  const [cityOpen, setCityOpen] = useState(false);
  const [splashPreview, setSplashPreview] = useState(false);
  const [signOutSheetOpen, setSignOutSheetOpen] = useState(false);
  const [skinSheetOpen, setSkinSheetOpen] = useState(false);
  const closeSplashPreview = useCallback(() => setSplashPreview(false), []);
  const styles = useThemedStyles(createStyles);
  const appearanceFade = useRef(new Animated.Value(1)).current;
  const skinMistAnim = useRef(new Animated.Value(0)).current;
  const skinMistKey = `${skin.id}:${skin.isDark}:${skin.background[0]}`;
  const prevSkinKey = useRef(skinMistKey);

  useEffect(() => {
    if (prevSkinKey.current === skinMistKey) return;
    prevSkinKey.current = skinMistKey;
    if (reducedMotion) {
      appearanceFade.setValue(1);
      skinMistAnim.setValue(0);
      return;
    }
    appearanceFade.stopAnimation();
    skinMistAnim.stopAnimation();
    appearanceFade.setValue(0.88);
    skinMistAnim.setValue(0.54);
    Animated.parallel([
      Animated.timing(appearanceFade, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.timing(skinMistAnim, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }),
    ]).start();
  }, [appearanceFade, reducedMotion, skinMistAnim, skinMistKey]);

  useEffect(() => () => {
    appearanceFade.stopAnimation();
    skinMistAnim.stopAnimation();
  }, [appearanceFade, skinMistAnim]);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [passwordSheetOpen, setPasswordSheetOpen] = useState(false);
  const [deleteInfoOpen, setDeleteInfoOpen] = useState(false);
  const [deletionPassword, setDeletionPassword] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const deletionPending = useRef(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordResult, setPasswordResult] = useState<SelfServiceResult>();
  const passwordPendingRef = useRef(false);
  const exporting = useRef(false);
  const [exportingData, setExportingData] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const [exportNotice, setExportNotice] = useState("");

  async function exportData() {
    if (!exportAccount || exporting.current) return;
    exporting.current = true;
    setExportingData(true);
    setExportDone(false);
    setExportNotice("");
    try {
      const saved = await saveAccountExport(exportAccount);
      if (saved) {
        setExportDone(true);
        setExportNotice(Platform.OS === "web" ? "浏览器已开始下载。" : "已交给系统保存或分享。");
      }
    } catch (error) {
      setExportNotice(error instanceof ApiProblemError && error.status === 429 && error.code === "EXPORT_LIMIT"
        ? "导出太频繁，请过一会儿再试。" : `导出失败。${safeClientMessage(error).title}`);
    } finally {
      exporting.current = false;
      setExportingData(false);
    }
  }

  const [cacheSheetOpen, setCacheSheetOpen] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheDone, setCacheDone] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number>();
  const [cacheNotice, setCacheNotice] = useState("");
  const cachePending = useRef(false);
  const webCache = Platform.OS === "web";

  useEffect(() => {
    if (!webCache) setCacheBytes(readPlaybackCacheBytes());
  }, [webCache]);

  function openCacheSheet() {
    if (cachePending.current) return;
    if (!webCache) setCacheBytes(readPlaybackCacheBytes());
    setCacheDone(false);
    setCacheNotice("");
    setCacheSheetOpen(true);
  }

  async function confirmCacheClear() {
    if (webCache || cachePending.current) return;
    cachePending.current = true;
    setClearingCache(true);
    setCacheDone(false);
    setCacheNotice("");
    try {
      const result = await clearAppCache();
      if (!result.failed) setCacheDone(true);
      setCacheNotice(result.failed ? "缓存未完全清除，请重试。"
        : result.inUse ? "已清除可清理的缓存。正在播放的语音会在结束后释放。"
        : "缓存已清除。");
    } catch {
      setCacheNotice("未能清除缓存，请重试。");
    } finally {
      setCacheBytes(readPlaybackCacheBytes());
      cachePending.current = false;
      setClearingCache(false);
    }
  }

  const isPreview = Platform.OS === "web" || Constants.appOwnership === "expo"
    || (Constants.executionEnvironment === ExecutionEnvironment.StoreClient && Constants.expoGoConfig !== null);
  const [nativeVersion, setNativeVersion] = useState<{ version?: string; build?: string }>();

  useEffect(() => {
    if (isPreview) return;
    let current = true;
    // Development clients built before this module was added can still open settings.
    void import("expo-application").then(application => {
      if (current) setNativeVersion({
        version: application.nativeApplicationVersion ?? undefined,
        build: application.nativeBuildVersion ?? undefined,
      });
    }).catch(() => {
      if (current) setNativeVersion({});
    });
    return () => { current = false; };
  }, [isPreview]);

  const appVersion = isPreview ? Constants.expoConfig?.version ?? appConfig.expo.version : nativeVersion?.version;
  const versionFallback = nativeVersion === undefined ? "正在读取…" : "暂不可用";
  const buildVersion = isPreview ? "当前环境无原生构建号" : nativeVersion?.build ?? versionFallback;

  const cityApi = !isCompanion && walletClient?.ownerCity && walletClient.saveOwnerCity && walletClient.searchCities
    ? { load: walletClient.ownerCity, save: walletClient.saveOwnerCity, search: walletClient.searchCities, features: walletClient.features }
    : undefined;
  const canOpenCity = cityApi && companionWeather === true;

  const canUpdatePassword = Boolean(account?.updatePassword);

  function closeDeletionSheet() {
    if (deletionPending.current) return;
    Keyboard.dismiss();
    setDeleteInfoOpen(false);
    setDeletionPassword("");
    setDeletionError("");
  }

  async function confirmAccountDeletion() {
    if (!closeAccount || !deletionPassword || deletionPending.current) return;
    deletionPending.current = true;
    setDeletingAccount(true);
    setDeletionError("");
    const password = deletionPassword;
    setDeletionPassword("");
    Keyboard.dismiss();
    try {
      const result = await closeAccount(password);
      if (!result.ok) setDeletionError(result.message);
    } finally {
      deletionPending.current = false;
      setDeletingAccount(false);
    }
  }

  function openPasswordSheet() {
    setNewPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setPasswordResult(undefined);
    setPasswordSheetOpen(true);
  }

  function closePasswordSheet() {
    if (passwordPendingRef.current) return;
    Keyboard.dismiss();
    setPasswordSheetOpen(false);
    setNewPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setPasswordResult(undefined);
  }

  async function submitPasswordChange() {
    if (passwordPendingRef.current || !account?.updatePassword) return;
    if (newPassword.length < 6) {
      setPasswordResult({ ok: false, message: "密码至少需要 6 位字符。" });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordResult({ ok: false, message: "两次输入的新密码不一致。" });
      return;
    }

    passwordPendingRef.current = true;
    setPasswordSaving(true);
    setPasswordResult(undefined);
    Keyboard.dismiss();
    try {
      const result = await account.updatePassword(newPassword);
      setPasswordResult(result);
      if (result.ok) {
        setNewPassword("");
        setConfirmPassword("");
      }
    } finally {
      passwordPendingRef.current = false;
      setPasswordSaving(false);
    }
  }

  const silverRim = skin.isDark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.86)";
  const glassCardBorder = { borderWidth: 0.5, borderColor: silverRim, overflow: "hidden" as const };

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.pageTitle}>设置</Text>
        <View style={[styles.accountCard, glassCardBorder, { backgroundColor: "transparent" }]}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
          <View style={styles.accountTop}>
            <StableAvatar entityId={isCompanion ? ownerName : (account?.email ?? ownerName)} name={ownerName} role={isCompanion ? "companion" : "owner"} uri={avatar} size={52} />
            <View style={styles.accountText}>
              <Text style={styles.accountName} numberOfLines={1}>{ownerName}</Text>
              {account?.email ? <Text style={styles.accountEmail} numberOfLines={1}>{account.email}</Text> : null}
              <Text style={styles.accountMeta}>{isCompanion ? "当前以家机身份浏览" : "当前以用户身份浏览"}</Text>
            </View>
          </View>
        </View>

        <View style={styles.controlGrid}>
          <PressableScale
            haptic="none"
            accessibilityRole="button"
            accessibilityLabel="切换身份"
            onPress={() => {
              hapticImpactMedium();
              onSwitchIdentity();
            }}
            style={[styles.controlCard, glassCardBorder]}
            contentStyle={styles.controlCardInner}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.controlCardTop}>
              <View style={[styles.controlMiniPill, { borderColor: silverRim }, opticalCapsulePadding("leadingIcon", 8)]}>
                <Ionicons name="swap-horizontal" size={13} color={ui.accentInk} />
                <Text style={[styles.controlMiniPillText, { color: ui.accentInk }]}>
                  {isCompanion ? "家机视角" : "用户视角"}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={14} color={ui.muted} />
            </View>
            <View>
              <Text style={styles.controlCardTitle}>身份切换</Text>
              <Text style={styles.controlCardSub} numberOfLines={1}>
                {isCompanion ? "切回用户视角" : "切换至家机视角"}
              </Text>
            </View>
          </PressableScale>

          <PressableScale
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel="主题皮肤"
            onPress={() => setSkinSheetOpen(true)}
            style={[styles.controlCard, glassCardBorder]}
            contentStyle={styles.controlCardInner}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.controlCardTop}>
              <View style={[styles.controlOrbWrap, { borderColor: silverRim }]}>
                <LinearGradient
                  colors={[skin.background[0], skin.background[2]]}
                  start={{ x: 0.15, y: 0.15 }}
                  end={{ x: 0.85, y: 0.85 }}
                  style={styles.controlOrbCore}
                />
              </View>
              <Ionicons name="chevron-forward" size={14} color={ui.muted} />
            </View>
            <View>
              <Text style={styles.controlCardTitle}>主题皮肤</Text>
              <Text style={styles.controlCardSub} numberOfLines={1}>{skin.name}</Text>
            </View>
          </PressableScale>
        </View>

        {walletClient?.wallet ? <WalletBalance client={walletClient} /> : null}

        {(communityPrivacy || onBlocks || onOpenFeedback || canOpenCity) && (
          <View style={styles.card}>
            {canOpenCity && <SettingRow icon="location-outline" label="所在城市" onPress={() => setCityOpen(true)}
              last={!communityPrivacy && !onBlocks && !onOpenFeedback} />}
            {communityPrivacy && <SettingRow icon="lock-closed-outline" label="隐私设置"
              onPress={() => setPrivacyOpen(true)} last={!onBlocks && !onOpenFeedback} />}
            {onBlocks && <SettingRow icon="shield-checkmark-outline" label="屏蔽管理" onPress={onBlocks} last={!onOpenFeedback} />}
            {onOpenFeedback && <SettingRow icon="chatbubble-ellipses-outline" label="意见反馈" onPress={onOpenFeedback}
              valueText={feedbackUnread > 0 ? `${feedbackUnread > 99 ? "99+" : feedbackUnread} 条未读` : undefined} last />}
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>账号与安全</Text>
          <View style={styles.card}>
            {onBirthday && <SettingRow icon="calendar-outline" label="生日" onPress={onBirthday} />}
            {pushStatus && <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Ionicons name="notifications-outline" size={18} color={ui.accentInk} />
                <Text style={styles.rowLabel}>系统通知</Text>
              </View>
              <Text style={styles.rowValue}>{{
                off: "平台暂未开启", on: "此设备已登记", denied: "系统权限未开启",
                unsupported: "当前安装包不可用", pending: "等待设备登记",
              }[pushStatus]}</Text>
            </View>}
            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Ionicons name="mail-outline" size={18} color={ui.accentInk} />
                <Text style={styles.rowLabel}>登录邮箱</Text>
              </View>
              <Text style={styles.rowValue}>
                {account?.email ?? "未登录邮箱会话"}
              </Text>
            </View>
            <View style={[styles.insetDivider, styles.insetDividerWithIcon]} />
            <SettingRow
              icon="key-outline"
              label="修改密码"
              valueText={canUpdatePassword ? undefined : "需当前登录会话"}
              onPress={openPasswordSheet}
            />
            {exportAccount && (
              <>
                <LiquidProgressButton
                  icon="download-outline"
                  label="导出我的数据"
                  busyLabel="正在准备导出…"
                  doneLabel="已导出数据"
                  busy={exportingData}
                  done={exportDone}
                  onPress={() => void exportData()}
                />
                <View style={[styles.insetDivider, styles.insetDividerWithIcon]} />
              </>
            )}
            <SettingRow
              icon="trash-outline"
              label="注销账号"
              valueText={closeAccount ? undefined : isCompanion ? "需切回用户身份" : "需邮箱登录"}
              danger={!!closeAccount}
              last
              onPress={() => setDeleteInfoOpen(true)}
            />
          </View>
        </View>

        {exportAccount && <Text style={styles.subLabel}>
          导出为 JSON，包含你的家机、聊天文字等资料。请妥善保管下载的文件。
        </Text>}
        {exportNotice !== "" && <Text accessibilityLiveRegion="polite" style={styles.subLabel}>{exportNotice}</Text>}

        {(onBringCompanion || onAgentSettings) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>陪伴</Text>
            <View style={styles.card}>
              {onBringCompanion && (
                <SettingRow icon="person-add-outline" label="添加陪伴成员" onPress={onBringCompanion} last={!onAgentSettings} />
              )}
              {onAgentSettings && (
                <SettingRow icon="options-outline" label="互动与活动设置" onPress={onAgentSettings} last />
              )}
            </View>
          </View>
        )}

        <NotificationSettings />

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>显示与字体</Text>
          <Animated.View style={[styles.appearanceCard, { opacity: appearanceFade }]}>
            <Text style={styles.subLabel}>字体大小</Text>
            <View style={styles.pillRow}>
              {(Object.keys(TEXT_SIZES) as Array<keyof typeof TEXT_SIZES>).map(size => {
                const active = size === textSize;
                return (
                  <Pressable
                    key={size}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    onPress={() => setTextSize(size)}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>{TEXT_SIZES[size]}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Animated.View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>存储</Text>
          <View style={styles.card}>
            {webCache ? (
              <SettingRow icon="trash-outline" label="清除缓存" valueText="由浏览器管理" onPress={openCacheSheet} last />
            ) : (
              <LiquidProgressButton
                icon="trash-outline"
                label={`清除缓存${cacheBytes === undefined ? "" : `（语音 ${formatCacheBytes(cacheBytes)}）`}`}
                busyLabel="正在清理缓存…"
                doneLabel="缓存已清除"
                busy={clearingCache}
                done={cacheDone}
                onPress={openCacheSheet}
              />
            )}
          </View>
        </View>

        {onOpenLegal && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>协议与条款</Text>
            <View style={styles.card}>
              {onOpenCovenant && <SettingRow icon="document-text-outline" label="社区约定" onPress={onOpenCovenant} />}
              <SettingRow
                icon="document-text-outline"
                label="用户协议"
                onPress={() => onOpenLegal("terms")}
              />
              <SettingRow
                icon="lock-closed-outline"
                label="隐私政策"
                last
                onPress={() => onOpenLegal("privacy")}
              />
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>关于</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>App 版本</Text>
              <Text selectable style={styles.rowValue}>{appVersion ?? versionFallback}</Text>
            </View>
            <View style={styles.insetDivider} />
            {!!serverVersion && (
              <>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>服务器版本</Text>
                  <Text selectable style={styles.rowValue}>{serverVersion}</Text>
                </View>
                <View style={styles.insetDivider} />
              </>
            )}
            {needsAppUpdate(appVersion, minAppVersion) && (
              <>
                <View style={styles.row}>
                  <Text accessibilityLiveRegion="polite" style={styles.rowLabel}>请更新应用至 {minAppVersion} 或更高版本</Text>
                </View>
                <View style={styles.insetDivider} />
              </>
            )}
            <View style={styles.row}>
              <Text style={styles.rowLabel}>构建号</Text>
              <Text selectable style={styles.rowValue}>{buildVersion}</Text>
            </View>
          </View>
        </View>

        {account && (
          <View style={styles.card}>
            <SettingRow
              icon="log-out-outline"
              label="退出登录"
              danger
              last
              onPress={() => setSignOutSheetOpen(true)}
            />
          </View>
        )}

        <Text style={styles.footnote}>外观设置只在这台设备生效。</Text>
      </ScrollView>
      {cityOpen && cityApi && <CitySettings {...cityApi} enabled={companionWeather} onClose={() => setCityOpen(false)} />}
      <ProgressiveBlurEdge edge="top" height={28} visible style={{ position: "absolute", top: 0, left: 0, right: 0 }} />

      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            zIndex: 40,
            opacity: skinMistAnim,
            backgroundColor: ui.background[1],
          },
        ]}
      />

      <BottomSheet visible={skinSheetOpen} title="主题皮肤" onClose={() => setSkinSheetOpen(false)}>
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <LiquidColorSliders />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="预览开屏"
            haptic="selection"
            onPress={() => {
              setSkinSheetOpen(false);
              setSplashPreview(true);
            }}
            style={styles.splashPreview}
            contentStyle={styles.splashPreviewContent}
          >
            <LiquidGlassSurface glass blur={false} style={StyleSheet.absoluteFill} />
            <Ionicons name="water-outline" size={16} color={ui.accentInk} />
            <Text style={styles.splashPreviewLabel}>预览开屏</Text>
          </PressableScale>
        </View>
      </BottomSheet>
      {splashPreview && <DreamcoreGlassSplash preview onDismiss={closeSplashPreview} />}

      {account && (
        <GlassConfirmSheet
          visible={signOutSheetOpen}
          title="退出登录"
          message="退出当前账号后，将返回登录页，本机未同步的草稿不会丢失。"
          confirmLabel="确认退出"
          cancelLabel="取消"
          danger
          onClose={() => setSignOutSheetOpen(false)}
          onConfirm={() => {
            setSignOutSheetOpen(false);
            account.signOut();
          }}
        />
      )}

      {communityPrivacy && privacyOpen && <PrivacySheet privacy={communityPrivacy} onClose={() => setPrivacyOpen(false)} />}

      <BottomSheet visible={cacheSheetOpen} title="清除缓存"
        onClose={() => { if (!cachePending.current) setCacheSheetOpen(false); }}>
        <View style={styles.sheetBody}>
          {webCache ? <Text style={styles.sheetDescription}>网页缓存由浏览器管理，请使用浏览器的缓存设置。</Text> : <>
            <Text style={styles.sheetDescription}>清除应用的图片缓存和可重新下载的语音回放文件。登录状态、草稿和偏好设置会保留。</Text>
            <Text style={styles.sheetHint}>
              {cacheBytes === undefined ? "语音缓存大小暂时无法统计。" : `语音回放缓存占用 ${formatCacheBytes(cacheBytes)}。`}
              图片缓存大小无法统计。
            </Text>
            {cacheNotice !== "" && <Text accessibilityLiveRegion="polite" style={styles.sheetHint}>{cacheNotice}</Text>}
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: clearingCache, busy: clearingCache }}
              disabled={clearingCache} onPress={() => void confirmCacheClear()}
              style={[styles.primaryButton, clearingCache && styles.buttonDisabled]}>
              <Text style={styles.primaryButtonText}>{clearingCache ? "正在清除…" : "确认清除"}</Text>
            </Pressable>
          </>}
        </View>
      </BottomSheet>

      <BottomSheet visible={passwordSheetOpen} title="修改密码"
        actions={canUpdatePassword && !passwordResult?.ok ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: passwordSaving || !newPassword || !confirmPassword }}
                disabled={passwordSaving || !newPassword || !confirmPassword}
                onPress={() => void submitPasswordChange()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  (passwordSaving || !newPassword || !confirmPassword) && styles.buttonDisabled,
                  pressed && !passwordSaving && { opacity: 0.82 },
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {passwordSaving ? "正在保存…" : "确认修改"}
                </Text>
              </Pressable>
            ) : null} avoidKeyboard onClose={closePasswordSheet}>
        {canUpdatePassword ? (
          <View style={styles.sheetBody}>
            {account?.email ? (
              <Text style={styles.sheetHint}>当前登录邮箱：{account.email}</Text>
            ) : null}
            {!passwordResult?.ok && (
              <>
                <Text style={styles.fieldLabel}>新密码</Text>
                <View style={styles.passwordRow}>
                  <WellTextInput
                    accessibilityLabel="新密码"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    placeholder="至少 6 位字符"
                    placeholderTextColor={ui.muted}
                    secureTextEntry={!passwordVisible}
                    editable={!passwordSaving}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    style={styles.passwordInput}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? "隐藏新密码" : "显示新密码"}
                    disabled={passwordSaving}
                    onPress={() => setPasswordVisible(value => !value)}
                    hitSlop={8}
                    style={styles.passwordToggle}
                  >
                    <Ionicons name={passwordVisible ? "eye-off-outline" : "eye-outline"} size={18} color={ui.muted} />
                  </Pressable>
                </View>

                <Text style={styles.fieldLabel}>确认新密码</Text>
                <View style={styles.passwordRow}>
                  <WellTextInput
                    accessibilityLabel="确认新密码"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    placeholder="再次输入新密码"
                    placeholderTextColor={ui.muted}
                    secureTextEntry={!passwordVisible}
                    editable={!passwordSaving}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    onSubmitEditing={() => void submitPasswordChange()}
                    style={styles.passwordInput}
                  />
                </View>
              </>
            )}

            {passwordResult ? (
              <Text
                accessibilityRole={passwordResult.ok ? "text" : "alert"}
                accessibilityLiveRegion="polite"
                style={passwordResult.ok ? styles.successText : styles.errorText}
              >
                {passwordResult.message}
              </Text>
            ) : null}


          </View>
        ) : (
          <View style={styles.sheetBody}>
            <Text style={styles.sheetDescription}>
              修改密码需要有效的邮箱登录会话。当前为本地或开发演示模式，无法调用账号密码更新。
            </Text>
          </View>
        )}
      </BottomSheet>

      <BottomSheet
        visible={deleteInfoOpen}
        title="注销账号"
        actions={closeAccount && <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: deletingAccount || !deletionPassword, busy: deletingAccount }}
            disabled={deletingAccount || !deletionPassword}
            onPress={() => void confirmAccountDeletion()}
            style={[styles.secondaryButton, (deletingAccount || !deletionPassword) && styles.buttonDisabled]}
          >
            <Text style={[styles.secondaryButtonText, styles.rowLabelDanger]}>{deletingAccount ? "正在注销…" : "确认注销账号"}</Text>
          </Pressable>}
        avoidKeyboard
        onClose={closeDeletionSheet}
      >
        {closeAccount ? <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>注销后，所有设备上的登录立即失效，你与家机的主页、头像、动态和评论将不可见。家机会停止主动联系、提醒和发帖等活动。</Text>
          <Text style={styles.sheetDescription}>已保存的 API 密钥及 Agent 连接凭证会被销毁。聊天、记忆、动态等数据仍在服务器留档。App 内无法恢复账号。</Text>
          <Text style={styles.sheetDescription}>同一邮箱重新注册会创建全新账号，原来的家机和聊天不会回来。{exportAccount ? "如需保存副本，请先在设置中导出我的数据。" : ""}</Text>
          <Text style={styles.fieldLabel}>输入 {account?.email} 的登录密码</Text>
          <View style={styles.passwordRow}>
            <WellTextInput
              accessibilityLabel="当前账号的登录密码"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              secureTextEntry
              editable={!deletingAccount}
              value={deletionPassword}
              onChangeText={setDeletionPassword}
              style={styles.passwordInput}
            />
          </View>
          {deletionError !== "" && <Text accessibilityRole="alert" style={styles.errorText}>{deletionError}</Text>}

        </View> : <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>
            {isCompanion ? "请切回用户身份，再验证邮箱账号密码办理注销。" : "注销需要有效的邮箱登录会话。"}
          </Text>
          <Text style={styles.sheetDescription}>
            如需了解账号注销和数据清理的办理方式，可通过「意见反馈」咨询。请勿提供密码或验证码。
          </Text>
          {onOpenFeedback ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="前往意见反馈申请注销"
              onPress={() => {
                closeDeletionSheet();
                onOpenFeedback();
              }}
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.82 }]}
            >
              <Text style={styles.secondaryButtonText}>前往意见反馈</Text>
            </Pressable>
          ) : null}
        </View>}
      </BottomSheet>
    </View>
  );
}

const notificationStorageKey = "companion:notification-preferences:v1";
const notificationOptions = [
  { key: "messages", label: "消息" },
  { key: "communityInteractions", label: "社区互动" },
  { key: "companionActivity", label: "家机动态" },
] as const;
type NotificationCategory = typeof notificationOptions[number]["key"];
type NotificationPreferences = Record<NotificationCategory, boolean>;
const defaultNotificationPreferences: NotificationPreferences = {
  messages: true,
  communityInteractions: true,
  companionActivity: true,
};
let pendingNotificationWrite = Promise.resolve();

function readNotificationPreferences(raw: string | null): NotificationPreferences {
  let saved: Partial<NotificationPreferences> | null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }
  const preferences = { ...defaultNotificationPreferences };
  for (const { key } of notificationOptions) {
    const value = saved?.[key];
    if (typeof value === "boolean") preferences[key] = value;
  }
  return preferences;
}

function NotificationSettings() {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const bellSwing = useRef(new Animated.Value(0)).current;
  const styles = useThemedStyles(createStyles);
  const [preferences, setPreferences] = useState<NotificationPreferences>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [failure, setFailure] = useState<"read" | "write">();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    let active = true;
    setFailure(undefined);
    void pendingNotificationWrite.then(() => AsyncStorage.getItem(notificationStorageKey)).then(raw => {
      if (active) setPreferences(readNotificationPreferences(raw));
    }).catch(() => {
      if (active) setFailure("read");
    });
    return () => { active = false; };
  }, [loadAttempt]);

  function updatePreference(key: NotificationCategory, value: boolean) {
    if (!preferences || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailure(undefined);
    const next = { ...preferences, [key]: value };
    const write = pendingNotificationWrite.then(() => AsyncStorage.setItem(notificationStorageKey, JSON.stringify(next)));
    pendingNotificationWrite = write.catch(() => undefined);
    void write.then(() => setPreferences(next), () => setFailure("write")).finally(() => {
      savingRef.current = false;
      setSaving(false);
    });
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>通知</Text>
      {preferences ? (
        <View style={styles.card}>
          {notificationOptions.map(({ key, label }, index) => (
            <View key={key} style={[styles.row, index < notificationOptions.length - 1 && styles.rowDivider]}>
              <View style={styles.rowLeft}>
                <Animated.View style={{
                  transform: [{ rotate: bellSwing.interpolate({ inputRange: [-1, 0, 1], outputRange: ["-14deg", "0deg", "14deg"] }) }],
                }}>
                  <Ionicons name="notifications-outline" size={16} color={ui.accentInk} />
                </Animated.View>
                <Text style={styles.rowLabel}>{label}</Text>
              </View>
              <ElasticSwitch accessibilityLabel={label} value={preferences[key]} disabled={saving}
                onValueChange={value => {
                  if (!reducedMotion) {
                    bellSwing.stopAnimation();
                    bellSwing.setValue(0);
                    const native = Platform.OS !== "web";
                    Animated.sequence([
                      Animated.timing(bellSwing, { toValue: -1, duration: 70, useNativeDriver: native }),
                      Animated.timing(bellSwing, { toValue: 1, duration: 90, useNativeDriver: native }),
                      Animated.spring(bellSwing, { toValue: 0, speed: 22, bounciness: 10, useNativeDriver: native }),
                    ]).start();
                  }
                  void updatePreference(key, value);
                }} />
            </View>
          ))}
        </View>
      ) : failure === "read" ? (
        <View style={styles.card}>
          <SettingRow label="通知偏好读取失败，重试" last onPress={() => setLoadAttempt(value => value + 1)} />
        </View>
      ) : (
        <Text accessibilityLiveRegion="polite" style={styles.subLabel}>正在读取通知偏好…</Text>
      )}
      {failure === "write" && <Text accessibilityRole="alert" style={styles.subLabel}>保存失败，请重新切换开关。</Text>}
      <Text style={styles.subLabel}>偏好仅保存在此设备，系统推送尚未接入。</Text>
    </View>
  );
}

function PrivacySheet({ privacy, onClose }: { privacy: ReturnType<typeof useCommunityPrivacy>; onClose: () => void }) {
  const styles = useThemedStyles(createStyles);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const value = privacy.value;

  async function update(patch: Partial<CommunityPrivacy>) {
    if (!value || !privacy.save || pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(false);
    try {
      await privacy.save({ ...value, ...patch });
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet visible title="隐私设置" onClose={() => { if (!pending.current) onClose(); }}>
      <View style={styles.sheetBody}>
        {!value ? <Text style={styles.sheetDescription}>正在读取隐私设置…</Text> : <>
          {privacy.readError && <Text accessibilityRole="alert" style={styles.sheetHint}>
            本机偏好读取失败，已暂用私密范围。可重新保存设置。
          </Text>}
          <Text accessibilityRole="header" style={styles.rowLabel}>新动态默认可见范围</Text>
          <Text style={styles.sheetDescription}>发布时可单独调整。已发布动态保留各自的可见范围。</Text>
          {POST_VISIBILITIES.map(defaultVisibility => (
            <CommunityButton key={defaultVisibility} label={POST_VISIBILITY_LABELS[defaultVisibility]}
              selected={value.defaultVisibility === defaultVisibility} disabled={saving}
              onPress={() => void update({ defaultVisibility })} />
          ))}
          <View style={styles.card}>
            <View style={[styles.row, styles.rowDivider]}>
              <Text style={styles.rowLabel}>在我的页显示收藏</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示收藏" value={value.showBookmarks} disabled={saving}
                onValueChange={showBookmarks => void update({ showBookmarks })} />
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>在我的页显示赞过</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示赞过" value={value.showLikes} disabled={saving}
                onValueChange={showLikes => void update({ showLikes })} />
            </View>
          </View>
          <Text style={styles.sheetDescription}>列表开关只影响本机的本人页。收藏仍为私有，单条动态的点赞名单继续遵循社区规则。</Text>
          {error && <Text accessibilityRole="alert" style={styles.sheetHint}>隐私设置未保存，请重试。</Text>}
        </>}
      </View>
    </BottomSheet>
  );
}

function SettingRow({ icon, label, valueText, danger, last, disabled = false, onPress }: {
  icon?: ComponentProps<typeof Ionicons>["name"];
  label: string;
  valueText?: string;
  danger?: boolean;
  last?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={valueText ? { text: valueText } : undefined}
        disabled={disabled}
        onPress={() => {
          hapticSelection();
          onPress();
        }}
        style={({ pressed }) => [
          styles.row,
          pressed && { backgroundColor: ui.accentWash, transform: [{ scale: 0.985 }] },
        ]}
      >
        <View style={styles.rowLeft}>
          {icon ? <Ionicons name={icon} size={18} color={danger ? ui.danger : ui.accentInk} /> : null}
          <Text style={[styles.rowLabel, danger && styles.rowLabelDanger]}>{label}</Text>
        </View>
        {!danger && (
          <View style={styles.rowRight}>
            {valueText ? <Text style={styles.rowValue}>{valueText}</Text> : null}
            <Ionicons name="chevron-forward" size={15} color={ui.muted} />
          </View>
        )}
      </Pressable>
      {!last && <View style={[styles.insetDivider, icon && styles.insetDividerWithIcon]} />}
    </>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 12,
    paddingBottom: CHROME.scrollBottomClearance + 24,
    gap: 18,
  },
  pageTitle: { fontSize: 24, fontWeight: "800", color: ui.ink, paddingLeft: 4 },
  accountCard: {
    backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
    padding: 16,
  },
  accountTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  accountText: { flex: 1, gap: 3 },
  accountName: { fontSize: 18, fontWeight: "700", color: ui.ink },
  accountEmail: { fontSize: 12.5, color: ui.muted },
  accountMeta: { fontSize: 11.5, color: ui.accentInk },
  controlGrid: { flexDirection: "row", gap: 12 },
  controlCard: {
    flex: 1,
    borderRadius: RADIUS.cardOuter,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
    backgroundColor: "transparent",
  },
  controlCardInner: {
    padding: 14,
    minHeight: 96,
    justifyContent: "space-between",
    gap: 10,
  },
  controlCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  controlMiniPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
  },
  controlMiniPillText: { fontSize: 11.5, fontWeight: "600" },
  controlOrbWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 0.5,
    padding: 2,
    overflow: "hidden",
  },
  controlOrbCore: { flex: 1, borderRadius: 11 },
  controlCardTitle: { fontSize: 14.5, fontWeight: "700", color: ui.ink },
  controlCardSub: { fontSize: 12, color: ui.muted, marginTop: 2 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 12.5, fontWeight: "700", color: ui.muted, paddingLeft: 4 },
  card: {
    backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
    overflow: "hidden",
  },
  row: {
    minHeight: 52,
    paddingHorizontal: CHROME.screenInset,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.line },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: ui.line,
    marginLeft: CHROME.screenInset,
  },
  insetDividerWithIcon: {
    marginLeft: CHROME.screenInset + 28,
  },
  rowLeft: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1, minWidth: 0 },
  rowRight: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, maxWidth: "60%" },
  rowLabel: { fontSize: 15, fontWeight: "600", color: ui.ink, flexShrink: 1 },
  rowLabelDanger: { color: ui.danger },
  rowValue: { fontSize: 13, color: ui.muted, flexShrink: 1, textAlign: "right" },
  splashPreview: { alignSelf: "flex-start", borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  splashPreviewContent: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, minHeight: 44 },
  splashPreviewLabel: { color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  appearanceCard: {
    backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    ...SOFT_SURFACE_SHADOW,
    shadowColor: ui.shadow,
    padding: 14,
    gap: 10,
  },
  subLabel: { fontSize: 11.5, fontWeight: "700", color: ui.muted, paddingLeft: 2 },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ui.line,
    backgroundColor: ui.background[0],
  },
  pillActive: { backgroundColor: ui.accentWash, borderColor: ui.primaryBorder },
  pillText: { fontSize: 12, color: ui.ink },
  pillTextActive: { color: ui.accentInk, fontWeight: "600" },
  footnote: { textAlign: "center", fontSize: 11, color: ui.muted, paddingTop: 4 },
  sheetBody: { gap: 10 },
  sheetHint: { fontSize: 12.5, color: ui.muted },
  sheetDescription: { fontSize: 13.5, lineHeight: 20, color: ui.muted },
  fieldLabel: { fontSize: 13, fontWeight: "600", color: ui.ink, marginTop: 2 },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.background[0],
  },
  passwordInput: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 14,
    color: ui.ink,
    fontSize: 14.5,
  },
  passwordToggle: {
    alignSelf: "stretch",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  errorText: { fontSize: 13, lineHeight: 19, color: ui.danger },
  successText: { fontSize: 13.5, lineHeight: 20, color: ui.ink },
  primaryButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 46,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.primaryFill,
    borderWidth: 1,
    borderColor: ui.primaryBorder,
    marginTop: 4,
  },
  primaryButtonText: { fontSize: 14.5, fontWeight: "700", color: ui.primaryInk },
  secondaryButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    borderWidth: 1,
    borderColor: ui.line,
    marginTop: 4,
  },
  secondaryButtonText: { fontSize: 14, fontWeight: "600", color: ui.accentInk },
  buttonDisabled: { opacity: 0.5 },
});
