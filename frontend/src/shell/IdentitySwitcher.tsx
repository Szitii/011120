import "../errors/global-handlers";
import "../state/web-back";
import type { LoadState } from "../components/PageStates";
import { createStyles } from "../components/page-styles";
import { identityLabel } from "./identity-label";
import { unreadFor } from "../state/badges";
import type { Badges } from "../../../contracts/chat";
import { companionModeLabel, type CompanionModes } from "../onboarding/companion-setup";
import { useThemedStyles } from "../theme/SkinProvider";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { CommunityButton } from "../components/kit";
import { COMMUNITY_SUSPENDED, communitySuspended } from "../community/social-display";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ActiveIdentityContext, OwnerCompanionCollection, OwnerCompanionSummary } from "../contracts";
import { useSkin } from "../theme/SkinProvider";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { BottomSheet } from "../components/BottomSheet";
import { StableAvatar } from "../components/StableAvatar";
import { DewdropLoader } from "../components/DewdropLoader";

export function IdentitySwitcher({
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
