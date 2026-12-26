import { GlassSettingsRow } from "../components/GlassSettingsGroup";
import type { PushStatus } from "../push/usePush";
import { WellTextInput } from "../components/NeumorphicWell";
import type { ChatDraftStore } from "../chat/draftStore";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated, Easing, Keyboard, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { APP_VERSION } from "../app-version";
import Ionicons from "@expo/vector-icons/Ionicons";
import { MIN_PASSWORD_LENGTH, type AccountBinding, type SelfServiceResult } from "../auth/account-session";
import type { LocalDataChoice } from "../auth/account-data";
import type { ChatClient } from "../chat/client";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { saveAccountExport } from "./account-export";
import { LiquidColorSliders } from "./LiquidColorSliders";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { LiquidProgressButton } from "../components/LiquidProgressButton";
import { BottomSheet } from "../components/BottomSheet";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { StableAvatar } from "../components/StableAvatar";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import type { LegalKey } from "../../../contracts/legal";
import { LEGAL_DOCUMENTS } from "./legal-documents";
import { useSkin, useThemedStyles, TEXT_SIZES } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { WalletBalance } from "../wallet/WalletBalance";
import { clearAppCache, formatCacheBytes, readPlaybackCacheBytes } from "./cache-management";

import { CommunityButton, POST_VISIBILITY_LABELS } from "../community/components";
import { POST_VISIBILITIES, type CommunityPrivacy, type useCommunityPrivacy } from "../community/privacy-preferences";
import { CitySettings } from "./CitySettings";
import { needsAppUpdate } from "./version";
import { ReminderNoticeRows } from "./ReminderNoticeRows";
import type { ReminderNotices } from "../push/useReminderNotices";

export function SettingsScreen({
  account,
  outbox,
  exportAccount,
  closeAccount,
  ownerName,
  avatar,
  isCompanion,
  walletClient,
  companionWeather,
  pushStatus,
  notifications,
  reminderNotices,
  appearance,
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
  onOpenLicences,
  onOpenCovenant,
}: {
  account?: {
    email?: string;
    signOut: (localData?: LocalDataChoice) => void;
    updatePassword?: AccountBinding["updatePassword"];
  };
  outbox: ChatDraftStore["outbox"];
  exportAccount?: () => Promise<string>;
  closeAccount?: (password: string) => Promise<SelfServiceResult>;
  ownerName: string;
  avatar?: string | null;
  isCompanion: boolean;
  walletClient?: ChatClient;
  companionWeather?: boolean;
  pushStatus?: PushStatus;
  appearance?: boolean;
  notifications?: ReturnType<typeof import("../push/usePreferences").usePreferences>;
  reminderNotices?: ReminderNotices;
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
  onOpenLegal?: (doc: LegalKey) => void;
  onOpenLicences?: () => void;
}) {
  const { skin, ui, textSize, setTextSize } = useSkin();
  const reducedMotion = useReducedMotion();
  type Overlay = "city" | "signOut" | "skin" | "privacy" | "password" | "delete" | "cache";
  const hasUnsent = useSyncExternalStore(outbox.subscribe, outbox.hasUnsent, outbox.hasUnsent);
  const [eraseLocal, setEraseLocal] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | undefined>(appearance ? "skin" : undefined);
  const closeOverlay = useCallback((kind: Overlay) => {
    setOverlay(current => current === kind ? undefined : current);
  }, []);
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
  const [currentPassword, setCurrentPassword] = useState("");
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
    setOverlay("cache");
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

  const appVersion = isPreview ? APP_VERSION : nativeVersion?.version;
  const versionFallback = nativeVersion === undefined ? "正在读取…" : "暂不可用";

  const cityApi = !isCompanion && walletClient?.ownerCity && walletClient.saveOwnerCity && walletClient.searchCities
    ? { load: walletClient.ownerCity, save: walletClient.saveOwnerCity, search: walletClient.searchCities, features: walletClient.features }
    : undefined;
  const canOpenCity = cityApi && companionWeather === true;

  const canUpdatePassword = Boolean(account?.updatePassword);
  const canSubmitPassword = !passwordSaving && !!currentPassword && !!newPassword && !!confirmPassword;

  function openPasswordSheet() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setPasswordResult(undefined);
    setOverlay("password");
  }

  function closePasswordSheet() {
    if (passwordPendingRef.current) return;
    Keyboard.dismiss();
    closeOverlay("password");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setPasswordResult(undefined);
  }

  async function submitPasswordChange() {
    if (passwordPendingRef.current || !account?.updatePassword) return;
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordResult({ ok: false, message: `密码至少需要 ${MIN_PASSWORD_LENGTH} 位字符。` });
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
      const result = await account.updatePassword(currentPassword, newPassword);
      setPasswordResult(result);
      if (result.ok) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
    } finally {
      passwordPendingRef.current = false;
      setPasswordSaving(false);
    }
  }


  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.pageTitle}>设置</Text>
        <View style={styles.accountCard}>
          <View style={styles.accountTop}>
            <StableAvatar entityId={isCompanion ? ownerName : (account?.email ?? ownerName)} name={ownerName} role={isCompanion ? "companion" : "owner"} uri={avatar} size={52} />
            <View style={styles.accountText}>
              <Text style={styles.accountName} numberOfLines={1}>{ownerName}</Text>
              {account?.email ? <Text style={styles.accountEmail} numberOfLines={1}>{account.email}</Text> : null}
              <Text style={styles.accountMeta}>{isCompanion ? "当前身份 · 家机" : "当前身份 · 本人"}</Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <GlassSettingsRow kind="link" icon="swap-horizontal" label="切换身份"
            detail={isCompanion ? "切回本人" : "选择家机身份"} onPress={onSwitchIdentity} last={false} />
          <GlassSettingsRow kind="link" icon="color-palette-outline" label="主题皮肤"
            detail={skin.name} onPress={() => setOverlay("skin")} last />
        </View>

        {walletClient?.wallet ? <WalletBalance client={walletClient} /> : null}

        {(communityPrivacy || onBlocks) && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>社区隐私</Text>
            <View style={styles.card}>
              {communityPrivacy && <GlassSettingsRow kind="link" icon="lock-closed-outline" label="隐私设置"
                onPress={() => setOverlay("privacy")} last={!onBlocks} />}
              {onBlocks && <GlassSettingsRow kind="link" icon="shield-checkmark-outline" label="屏蔽管理" onPress={onBlocks} last />}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>账号资料与安全</Text>
          <View style={styles.card}>
            {canOpenCity && <GlassSettingsRow kind="link" icon="location-outline" label="所在城市" onPress={() => setOverlay("city")} last={false} />}
            {onBirthday && <GlassSettingsRow kind="link" icon="calendar-outline" label="生日" last={false} onPress={onBirthday} />}
            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <View style={styles.rowIconWrap}>
                  <Ionicons name="mail-outline" size={18} color={ui.secondaryIcon} />
                </View>
                <Text style={styles.rowLabel}>登录邮箱</Text>
              </View>
              <Text style={styles.rowValue}>
                {account?.email ?? "未使用邮箱登录"}
              </Text>
            </View>
            <View style={styles.insetDivider} />
            <GlassSettingsRow kind="link"
              icon="key-outline" last={false}
              label="修改密码"
              detail={canUpdatePassword ? undefined : "需要先登录"}
              onPress={openPasswordSheet}
            />
            <GlassSettingsRow kind="danger"
              icon="trash-outline"
              label="注销账号"
              detail={closeAccount ? undefined : isCompanion ? "请先切回本人" : "需要用邮箱登录"}
              last
              onPress={() => setOverlay("delete")}
            />
          </View>
        </View>

        {(onBringCompanion || onAgentSettings) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>家机管理</Text>
            <View style={styles.card}>
              {onBringCompanion && (
                <GlassSettingsRow kind="link" icon="person-add-outline" label="添加家机" onPress={onBringCompanion} last={!onAgentSettings} />
              )}
              {onAgentSettings && (
                <GlassSettingsRow kind="link" icon="options-outline" label="互动与活动设置" onPress={onAgentSettings} last />
              )}
            </View>
          </View>
        )}

        {(notifications || pushStatus) && <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>家机消息提醒</Text>
          <View style={styles.card}>
            {pushStatus && <View style={styles.row}>
              <View style={styles.rowLeft}>
                <View style={styles.rowIconWrap}>
                  <Ionicons name="notifications-outline" size={18} color={ui.secondaryIcon} />
                </View>
                <Text style={styles.rowLabel}>系统通知</Text>
              </View>
              <Text style={styles.rowValue}>{{
                off: "平台暂未开启", on: "此设备已连接", ask: "还没有允许通知", denied: "未获通知权限",
                unsupported: "此版本不支持推送", pending: "推送尚未就绪",
              }[pushStatus]}</Text>
            </View>}
            {notifications && <GlassSettingsRow kind="content" icon="chatbubble-outline" label="一对一消息">
              <ElasticSwitch accessibilityLabel="家机一对一消息提醒" value={notifications.value?.messages ?? false}
                disabled={!notifications.value || notifications.saving} onValueChange={notifications.update} />
            </GlassSettingsRow>}
            {reminderNotices && <ReminderNoticeRows notices={reminderNotices} />}
          </View>
          {!!notifications?.error && <GlassSettingsRow kind="action" label={notifications.error} onPress={notifications.retry} />}
          <Text style={styles.subLabel}>{pushStatus === "on" ? "在这台设备上接收家机消息横幅和系统推送。" :
            pushStatus === "ask" ? "允许通知后，App 关着时也能收到消息。" :
            pushStatus === "denied" ? "如需系统推送，请在系统设置中允许通知。" : "开启后，在应用内显示消息横幅。"}</Text>
        </View>}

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
          <Text style={styles.sectionTitle}>数据与存储</Text>
          <View style={styles.card}>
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
                <View style={styles.insetDivider} />
              </>
            )}
            {webCache ? (
              <GlassSettingsRow kind="action" icon="trash-outline" label="清除缓存" detail="由浏览器管理" onPress={openCacheSheet} last />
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

        {exportAccount && <Text style={styles.subLabel}>
          导出文件包含家机资料和聊天文字。请存到私人位置，避免使用共享文件夹。
        </Text>}
        {exportNotice !== "" && <Text accessibilityLiveRegion="polite" style={styles.subLabel}>{exportNotice}</Text>}

        {onOpenLegal && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>协议与条款</Text>
            <View style={styles.card}>
              {onOpenCovenant && <GlassSettingsRow kind="link" icon="document-text-outline" label="社区约定" last={false} onPress={onOpenCovenant} />}
              {LEGAL_DOCUMENTS.map(({ key, title }, index) => <GlassSettingsRow key={key} kind="link"
                icon={key === "TERMS" ? "document-text-outline" : "lock-closed-outline"}
                label={title} last={index === LEGAL_DOCUMENTS.length - 1}
                onPress={() => onOpenLegal(key)} />)}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>帮助与关于</Text>
          <View style={styles.card}>
            {onOpenFeedback && <GlassSettingsRow kind="link" icon="chatbubble-ellipses-outline" label="意见反馈" onPress={onOpenFeedback}
              detail={feedbackUnread > 0 ? `${feedbackUnread > 99 ? "99+" : feedbackUnread} 条未读` : undefined} last={false} />}
            {onOpenLicences && <GlassSettingsRow kind="link" icon="code-slash-outline" label="开源软件许可" onPress={onOpenLicences} last={false} />}
            <View style={styles.row}>
              <Text style={styles.rowLabel}>App 版本</Text>
              <Text selectable style={styles.rowValue}>{appVersion ?? versionFallback}</Text>
            </View>
            {!!serverVersion && (
              <>
                <View style={styles.insetDivider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>服务器版本</Text>
                  <Text selectable style={styles.rowValue}>{serverVersion}</Text>
                </View>
              </>
            )}
            {needsAppUpdate(appVersion, minAppVersion) && (
              <>
                <View style={styles.insetDivider} />
                <View style={styles.row}>
                  <Text accessibilityLiveRegion="polite" style={styles.rowLabel}>请更新应用至 {minAppVersion} 或更高版本</Text>
                </View>
              </>
            )}
            {!!nativeVersion?.build && (
              <>
                <View style={styles.insetDivider} />
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>构建号</Text>
                  <Text selectable style={styles.rowValue}>{nativeVersion.build}</Text>
                </View>
              </>
            )}
          </View>
        </View>

        {account && (
          <View style={styles.card}>
            <GlassSettingsRow kind="danger"
              icon="log-out-outline"
              label="退出登录"
              last
              onPress={() => { setEraseLocal(false); setOverlay("signOut"); }}
            />
          </View>
        )}

        <Text style={styles.footnote}>外观设置只在这台设备生效。</Text>
        {webCache && <Text style={styles.footnote}>
          这是网页版。想放到手机桌面，iPhone 用 Safari 点「分享 → 添加到主屏幕」，安卓在浏览器菜单里点「添加到主屏幕」。网页版收不到系统通知。小家相册和草稿只存在这个浏览器里，清除浏览数据就没有了。公用电脑用完请退出登录。
        </Text>}
      </ScrollView>
      {overlay === "city" && cityApi && <CitySettings {...cityApi} enabled={companionWeather} onClose={() => closeOverlay("city")} />}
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

      <BottomSheet visible={overlay === "skin"} title="主题皮肤" onClose={() => closeOverlay("skin")}>
        <LiquidColorSliders />
      </BottomSheet>

      {account && (
        <GlassConfirmSheet
          visible={overlay === "signOut"}
          title="退出登录"
          message={hasUnsent
            ? "还有消息或附件未确认送达，退出后不会再发，已发出的请求仍可能送达。聊天和动态草稿、聊天记录缓存和图片缓存也会清除。建议先返回会话检查。"
            : "退出会清除这台手机上的待发消息、聊天和动态草稿、聊天记录缓存和图片缓存。请先保存需要保留的文字。"}
          confirmLabel={hasUnsent ? "仍然退出" : "确认退出"}
          cancelLabel="取消"
          danger
          onClose={() => closeOverlay("signOut")}
          onConfirm={() => {
            closeOverlay("signOut");
            account.signOut(eraseLocal ? "erase" : "keep");
          }}
        >
          <GlassSettingsRow kind="content" label="一并删除相册和布置" last
            subtitle={eraseLocal ? "小家相册、收藏的表情、房间布置和聊天外观会从这台手机删除，无法恢复。需要的照片请先保存到系统相册。"
              : "小家相册、收藏的表情、房间布置和聊天外观只存在这台手机上，默认保留，重新登录后还能看到。共用或转手手机时请打开。"}>
            <ElasticSwitch accessibilityLabel="一并删除小家相册、收藏的表情、房间布置和聊天外观" value={eraseLocal} onValueChange={setEraseLocal} />
          </GlassSettingsRow>
        </GlassConfirmSheet>
      )}

      {communityPrivacy && overlay === "privacy" && <PrivacySheet privacy={communityPrivacy} onClose={() => closeOverlay("privacy")} />}

      <BottomSheet visible={overlay === "cache"} title="清除缓存"
        onClose={() => { if (!cachePending.current) closeOverlay("cache"); }}>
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

      <BottomSheet visible={overlay === "password"} title="修改密码"
        actions={canUpdatePassword && !passwordResult?.ok ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmitPassword }}
                disabled={!canSubmitPassword}
                onPress={() => void submitPasswordChange()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  !canSubmitPassword && styles.buttonDisabled,
                  pressed && { opacity: 0.82 },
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
                <Text style={styles.fieldLabel}>当前密码</Text>
                <View style={styles.passwordRow}>
                  <WellTextInput
                    accessibilityLabel="当前密码"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    textContentType="password"
                    placeholder="现在登录用的密码"
                    placeholderTextColor={ui.muted}
                    secureTextEntry
                    editable={!passwordSaving}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    containerStyle={styles.passwordWell}
                    style={styles.passwordInput}
                  />
                </View>

                <Text style={styles.fieldLabel}>新密码</Text>
                <View style={styles.passwordRow}>
                  <WellTextInput
                    accessibilityLabel="新密码"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    placeholder={`至少 ${MIN_PASSWORD_LENGTH} 位字符`}
                    placeholderTextColor={ui.muted}
                    secureTextEntry={!passwordVisible}
                    editable={!passwordSaving}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    containerStyle={styles.passwordWell}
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
                    containerStyle={styles.passwordWell}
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
              请使用邮箱账号登录后再修改密码。
            </Text>
          </View>
        )}
      </BottomSheet>

      <AccountDeletionSheet visible={overlay === "delete"} onClose={() => closeOverlay("delete")}
        closeAccount={closeAccount} email={account?.email} isCompanion={isCompanion}
        canExport={!!exportAccount} onOpenFeedback={onOpenFeedback} />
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
        <View accessibilityState={{ busy: !value }} style={styles.sheetBody}>
          {privacy.readError && <Text accessibilityRole="alert" style={styles.sheetHint}>
            本机偏好读取失败，已暂用私密范围。可重新保存设置。
          </Text>}
          <Text accessibilityRole="header" style={styles.rowLabel}>新动态默认可见范围</Text>
          <Text style={styles.sheetDescription}>发布时可单独调整。已发布动态保留各自的可见范围。</Text>
          {POST_VISIBILITIES.map(defaultVisibility => (
            <CommunityButton key={defaultVisibility} label={POST_VISIBILITY_LABELS[defaultVisibility]}
              selected={value?.defaultVisibility === defaultVisibility} disabled={!value || saving}
              onPress={() => void update({ defaultVisibility })} />
          ))}
          <Text accessibilityRole="header" style={styles.rowLabel}>本机显示</Text>
          <Text style={styles.sheetDescription}>仅控制「我的」页面上的列表，不改变原动态的可见范围。</Text>
          <View style={styles.card}>
            <View style={[styles.row, styles.rowDivider]}>
              <Text style={styles.rowLabel}>在我的页显示收藏</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示收藏" value={value?.showBookmarks ?? false} disabled={!value || saving}
                onValueChange={showBookmarks => void update({ showBookmarks })} />
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>在我的页显示赞过</Text>
              <ElasticSwitch accessibilityLabel="在我的页显示赞过" value={value?.showLikes ?? false} disabled={!value || saving}
                onValueChange={showLikes => void update({ showLikes })} />
            </View>
          </View>
          <Text style={styles.sheetDescription}>列表开关只影响本机的本人页。收藏仍为私有，单条动态的点赞名单继续遵循社区规则。</Text>
          {error && <Text accessibilityRole="alert" style={styles.sheetHint}>隐私设置未保存，请重试。</Text>}
        </View>
      </View>
    </BottomSheet>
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
    padding: 16,
  },
  accountTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  accountText: { flex: 1, gap: 3 },
  accountName: { fontSize: 18, fontWeight: "700", color: ui.ink },
  accountEmail: { fontSize: 12.5, color: ui.muted },
  accountMeta: { fontSize: 11.5, color: ui.accentInk },
  section: { gap: 8 },
  sectionTitle: { fontSize: 12.5, fontWeight: "700", color: ui.muted, paddingLeft: 4 },
  card: {
    backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  // As a GlassSettingsRow is set: the two stand in the same cards.
  row: {
    minHeight: 48,
    paddingHorizontal: SPACING.gridGap,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.line },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: ui.line,
  },
  rowLeft: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding, flexShrink: 1, minWidth: 0 },
  rowIconWrap: { width: 24, alignItems: "center", justifyContent: "center" },
  rowLabel: { fontSize: 14, fontWeight: "600", color: ui.ink, flexShrink: 1 },
  rowLabelDanger: { color: ui.danger },
  rowValue: { fontSize: 12, color: ui.muted, flexShrink: 1, textAlign: "right" },
  appearanceCard: {
    backgroundColor: ui.white,
    borderRadius: RADIUS.cardOuter,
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
  passwordWell: { flex: 1 },
  passwordInput: {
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

export function AccountDeletionSheet({ visible, onClose, closeAccount, email, isCompanion, canExport, onOpenFeedback }: {
  visible: boolean;
  onClose: () => void;
  closeAccount?: (password: string) => Promise<SelfServiceResult>;
  email?: string;
  isCompanion?: boolean;
  canExport: boolean;
  onOpenFeedback?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [deletionPassword, setDeletionPassword] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const deletionPending = useRef(false);

  function closeDeletionSheet() {
    if (deletionPending.current) return;
    Keyboard.dismiss();
    onClose();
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
    } catch {
      setDeletionError("未能确认注销结果，请重新检查登录状态。");
    } finally {
      deletionPending.current = false;
      setDeletingAccount(false);
    }
  }

  return <BottomSheet
        visible={visible}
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
          <Text style={styles.sheetDescription}>API 密钥、Agent 连接凭证、生日和所在城市立即销毁。App 内无法恢复账号。</Text>
          <Text style={styles.sheetDescription}>聊天、记忆、日记、动态、图片、私信和手机的时区会继续在服务器存档，不会自动删除，没有日期。私信对方仍看得到，你的名字显示为「已注销用户」，其余内容不再对外展示。</Text>
          <Text style={styles.sheetDescription}>想让我们把这些删掉，请在注销前到「官方对话」里提出，注销后就联系不上了；聊天、记忆、日记和动态也可以现在自己删。删除后只留下：不带内容的用量账目、操作记录和同意记录，处理轻生、自伤提醒时写的说明，举报别人的技能时写的理由；被举报的和被我们移除的内容，从举报或移除那天起留满 90 天；别人转发到自己聊天里的，留在他们那里；备份最多再保留 30 天。</Text>
          <Text style={styles.sheetDescription}>同一邮箱重新注册会创建全新账号，原来的家机和聊天不会回来。{canExport ? "如需保存副本，请先导出我的数据。" : ""}</Text>
          <Text style={styles.sheetDescription}>这台手机上的小家相册、收藏的表情、房间布置、聊天外观、草稿和缓存也会一起删除，其他手机上的以后也打不开。需要的照片请先在各台手机上保存到系统相册。</Text>
          <Text style={styles.fieldLabel}>输入 {email} 的登录密码</Text>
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
              containerStyle={styles.passwordWell}
              style={styles.passwordInput}
            />
          </View>
          {deletionError !== "" && <Text accessibilityRole="alert" style={styles.errorText}>{deletionError}</Text>}

        </View> : <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>
            {isCompanion ? "请先切回本人，再输入密码注销账号。" : "请先用邮箱登录，再注销账号。"}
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
      </BottomSheet>;
}
