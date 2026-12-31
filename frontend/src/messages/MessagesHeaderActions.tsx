import { StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { createStyles } from "./styles";
import { unreadLabel } from "./conversation-summary";

export function MessagesHeaderActions({ onSearch, onStart, onOpenNotices, noticesUnread = 0, searching }: {
  onSearch: () => void;
  onStart?: () => void;
  onOpenNotices?: () => void;
  noticesUnread?: number;
  searching: boolean;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return (
    <>
      <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel="搜索消息"
        accessibilityState={{ expanded: searching }} onPress={onSearch} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name={searching ? "close" : "search-outline"} size={19} color={ui.ink} />
      </PressableScale>
      {onOpenNotices && (
        <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel={unreadLabel("互动与系统通知", noticesUnread)}
          onPress={onOpenNotices} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <View style={styles.bellBox}>
            <Ionicons name="notifications-outline" size={19} color={ui.ink} />
            {noticesUnread > 0 && <View style={styles.bellDot} />}
          </View>
        </PressableScale>
      )}
      {onStart && (
        <PressableScale variant="capsule" haptic="selection" accessibilityRole="button" accessibilityLabel="发起聊天"
          onPress={onStart} style={styles.composeBtnWrap} contentStyle={styles.composeBtnInner}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="add" size={22} color={ui.ink} />
        </PressableScale>
      )}
    </>
  );
}
