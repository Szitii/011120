import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { DmConversation } from "../../../contracts/dms";
import { decodeRecord, stripChatToolMarkup } from "../chat/chat-content";
import { CommunityButton as Button } from "../components/kit";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { formatChineseShortDate as formatShortTime } from "../utils/dateFormat";
import { createStyles } from "./styles";
import type { useDmPages } from "./useDmPages";

/** People who write for the first time, folded into one line above the conversations; nothing where there are none. */
export function MessageRequests({ requests, page, onOpen }: {
  requests: readonly DmConversation[];
  /** Where they were read from, for the ones further back. */
  page: ReturnType<typeof useDmPages>;
  onOpen?: (conversationId: string) => void;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const styles = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);
  if (!requests.length && !page.next) return null;
  return (
    <View style={styles.requestBannerWrap}>
      <PressableScale
        haptic="selection"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(v => !v)}
        style={styles.requestBannerBtn}
        contentStyle={styles.requestBannerInner}
      >
        <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        <View style={styles.requestBannerLeft}>
          <Ionicons name="mail-unread-outline" size={17} color={ui.accentInk} />
          <Text style={styles.requestBannerTitle}>陌生人消息（{requests.length}{page.next ? "+" : ""}）</Text>
        </View>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={ui.muted} />
      </PressableScale>
      {expanded && (
        <View style={styles.requestExpandedList}>
          {requests.map(req => {
            const lastText = req.lastMessage?.body ? decodeRecord(req.lastMessage.body)?.title ?? stripChatToolMarkup(req.lastMessage.body).replace(/\s+/g, " ") : "发送了一条消息请求";
            return (
              <PressableScale
                key={req.id}
                haptic="selection"
                accessibilityRole="button"
                onPress={() => onOpen?.(req.id)}
                style={styles.chatCard}
                contentStyle={styles.chatRow}
              >
                <View style={styles.avatarWrap}>
                  <StableAvatar entityId={req.other.id} name={req.other.displayName} role="owner" uri={req.other.avatar} size={40} />
                  {req.unread > 0 && <View style={styles.unreadDot} />}
                </View>
                <View style={styles.chatMain}>
                  <View style={styles.chatHeaderRow}>
                    <Text style={styles.chatTitle} numberOfLines={1}>{req.other.displayName}</Text>
                    {req.lastMessage && <Text style={styles.chatTime}>{formatShortTime(req.lastMessage.sentAt)}</Text>}
                  </View>
                  <Text style={styles.chatPreview} numberOfLines={1}>{lastText}</Text>
                </View>
              </PressableScale>
            );
          })}
          {!!page.next && <Button label="更多请求" disabled={page.busy} onPress={() => void page.more()} />}
        </View>
      )}
    </View>
  );
}
