import { useCallback, useState } from "react";
import { Animated, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { LegalKey } from "../../../contracts/legal";
import type { LocalDataChoice } from "../auth/account-data";
import { AccountDeletionSheet } from "../auth/AccountDeletionSheet";
import type { AccountBinding, SelfServiceResult } from "../auth/account-session";
import type { ChatClient } from "../chat/client";
import type { ChatDraftStore } from "../chat/draftStore";
import type { useCommunityPrivacy } from "../community/privacy-preferences";
import { BottomSheet } from "../components/BottomSheet";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassSettingsRow } from "../components/GlassSettingsGroup";
import { LiquidProgressButton } from "../components/LiquidProgressButton";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { StableAvatar } from "../components/StableAvatar";
import { Pressable } from "../components/TouchTarget";
import type { ReminderNotices } from "../push/useReminderNotices";
import type { PushStatus } from "../push/usePush";
import { useSkin, useThemedStyles, TEXT_SIZES } from "../theme/SkinProvider";
import { WalletBalance } from "../wallet/WalletBalance";
import { AppVersionRows } from "./AppVersionRows";
import { formatCacheBytes } from "./cache-management";
import { CacheSheet } from "./CacheSheet";
import { CitySettings } from "./CitySettings";
import { LEGAL_DOCUMENTS } from "./legal-documents";
import { LiquidColorSliders } from "./LiquidColorSliders";
import { PasswordSheet } from "./PasswordSheet";
import { PrivacySheet } from "./PrivacySheet";
import { ReminderNoticeRows } from "./ReminderNoticeRows";
import { SignOutSheet } from "./SignOutSheet";
import { createStyles } from "./styles";
import { useAccountExport } from "./useAccountExport";
import { useCacheClearing } from "./useCacheClearing";
import { useSkinFade } from "./useSkinFade";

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
  type Overlay = "city" | "signOut" | "skin" | "privacy" | "password" | "delete" | "cache";
  const [overlay, setOverlay] = useState<Overlay | undefined>(appearance ? "skin" : undefined);
  const closeOverlay = useCallback((kind: Overlay) => {
    setOverlay(current => current === kind ? undefined : current);
  }, []);
  const styles = useThemedStyles(createStyles);
  const fade = useSkinFade();
  const exporting = useAccountExport(exportAccount);
  const cache = useCacheClearing();
  const openCache = () => { if (cache.prepare()) setOverlay("cache"); };

  const cityApi = !isCompanion && walletClient?.ownerCity && walletClient.saveOwnerCity && walletClient.searchCities
    ? { load: walletClient.ownerCity, save: walletClient.saveOwnerCity, search: walletClient.searchCities, features: walletClient.features }
    : undefined;
  const canOpenCity = cityApi && companionWeather === true;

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
              detail={account?.updatePassword ? undefined : "需要先登录"}
              onPress={() => setOverlay("password")}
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
          <Animated.View style={[styles.appearanceCard, { opacity: fade.appearance }]}>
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
                  busy={exporting.busy}
                  done={exporting.done}
                  onPress={() => void exporting.start()}
                />
                <View style={styles.insetDivider} />
              </>
            )}
            {cache.web ? (
              <GlassSettingsRow kind="action" icon="trash-outline" label="清除缓存" detail="由浏览器管理" onPress={openCache} last />
            ) : (
              <LiquidProgressButton
                icon="trash-outline"
                label={`清除缓存${cache.bytes === undefined ? "" : `（语音 ${formatCacheBytes(cache.bytes)}）`}`}
                busyLabel="正在清理缓存…"
                doneLabel="缓存已清除"
                busy={cache.clearing}
                done={cache.done}
                onPress={openCache}
              />
            )}
          </View>
        </View>

        {exportAccount && <Text style={styles.subLabel}>
          导出文件包含家机资料和聊天文字。请存到私人位置，避免使用共享文件夹。
        </Text>}
        {exporting.notice !== "" && <Text accessibilityLiveRegion="polite" style={styles.subLabel}>{exporting.notice}</Text>}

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
            <AppVersionRows serverVersion={serverVersion} minAppVersion={minAppVersion} />
          </View>
        </View>

        {account && (
          <View style={styles.card}>
            <GlassSettingsRow kind="danger"
              icon="log-out-outline"
              label="退出登录"
              last
              onPress={() => setOverlay("signOut")}
            />
          </View>
        )}

        <Text style={styles.footnote}>外观设置只在这台设备生效。</Text>
        {cache.web && <Text style={styles.footnote}>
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
            opacity: fade.mist,
            backgroundColor: ui.background[1],
          },
        ]}
      />

      <BottomSheet visible={overlay === "skin"} title="主题皮肤" onClose={() => closeOverlay("skin")}>
        <LiquidColorSliders />
      </BottomSheet>

      {account && <SignOutSheet visible={overlay === "signOut"} outbox={outbox} onClose={() => closeOverlay("signOut")} onSignOut={account.signOut} />}

      {communityPrivacy && overlay === "privacy" && <PrivacySheet privacy={communityPrivacy} onClose={() => closeOverlay("privacy")} />}

      <CacheSheet visible={overlay === "cache"} cache={cache} onClose={() => closeOverlay("cache")} />

      <PasswordSheet visible={overlay === "password"} onClose={() => closeOverlay("password")}
        email={account?.email} updatePassword={account?.updatePassword} />

      <AccountDeletionSheet visible={overlay === "delete"} onClose={() => closeOverlay("delete")}
        closeAccount={closeAccount} email={account?.email} isCompanion={isCompanion}
        canExport={!!exportAccount} onOpenFeedback={onOpenFeedback} />
    </View>
  );
}
