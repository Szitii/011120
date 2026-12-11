import { useEffect, useRef, useState } from "react";
import { LayoutAnimation, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, UIManager, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setStringAsync } from "expo-clipboard";
import type { Chat } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client";
import type { OwnerCompanionSummary } from "../contracts";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { StableAvatar } from "../components/StableAvatar";
import { useSkin } from "../theme/SkinProvider";
import { useReducedMotion } from "../theme/motionTokens";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { communityRequestKey } from "./client";
import { CommunityButton } from "./components";
import { ApiProblemError } from "../adapters/real-api";
import { structuredShareInput, formatCommunityShare, SHARE_NOTE_LIMIT, type CommunityShare, type CommunityShareTarget } from "./share-message";

type Recipient = { key: string; name: string; avatar?: string | null; chatId?: string; companionId?: string };

function recipients(owned: readonly OwnerCompanionSummary[], chats: readonly Chat[], groupSendEnabled: boolean) {
  const ownedIds = new Set(owned.map(item => item.companionId));
  const ordered = [...chats].sort((a, b) => Date.parse(b.lastMessage?.sentAt ?? b.activeAt) - Date.parse(a.lastMessage?.sentAt ?? a.activeAt));
  const direct = new Map<string, string>();
  const recent: Recipient[] = [];
  for (const chat of ordered) {
    const peer = chat.members[0];
    if (!chat.direct) {
      if (groupSendEnabled) recent.push({ key: `chat:${chat.id}`, name: chat.title || "群聊", avatar: peer?.avatar, chatId: chat.id });
    } else if (peer && !direct.has(peer.companionId)) {
      direct.set(peer.companionId, chat.id);
      if (!ownedIds.has(peer.companionId)) {
        recent.push({ key: peer.companionId, name: peer.displayName, avatar: peer.avatar, chatId: chat.id });
      }
    }
  }
  return {
    own: owned.map(item => ({ key: item.companionId, name: item.displayName, avatar: item.avatar,
      chatId: direct.get(item.companionId), companionId: item.companionId })),
    recent,
  };
}

export function CommunityShareSheet({ target, permalink, client, owned, groupSendEnabled, onShareToPerson, onClose, onNotice }: {
  target: CommunityShare;
  permalink?: string;
  client?: ChatClient;
  owned: readonly OwnerCompanionSummary[];
  groupSendEnabled: boolean;
  onShareToPerson?: (share: CommunityShareTarget) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(Boolean(client));
  const [selected, setSelected] = useState<Recipient>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const active = useRef(true);
  const retry = useRef<{ fingerprint: string; recipient: string; key: string; openKey: string; chatId?: string } | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    if (client) {
      void client.listChats().then(value => {
        if (active.current) setChats(value.items);
      }).catch(() => {
        if (active.current) setError("暂时无法读取最近会话。");
      }).finally(() => {
        if (active.current) setLoading(false);
      });
    }
    return () => { active.current = false; };
  }, [client]);
  const { own, recent } = recipients(owned, chats, groupSendEnabled);
  const content = [formatCommunityShare(target), permalink].filter(Boolean).join("\n");

  async function send() {
    if (!client || !selected || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const input = structuredShareInput(target, note);
    const fingerprint = JSON.stringify(input);
    const recipient = selected.key;
    if (retry.current?.fingerprint !== fingerprint || retry.current.recipient !== recipient) {
      retry.current = { fingerprint, recipient, key: communityRequestKey(), openKey: communityRequestKey() };
    }
    const attempt = retry.current;
    try {
      const chatId = attempt.chatId ?? selected.chatId ?? (selected.companionId
        ? (await client.openChat([selected.companionId], undefined, attempt.openKey)).id : undefined);
      if (!chatId) throw new Error();
      attempt.chatId = chatId;
      const result = await client.sendMessage(chatId, input.body ?? "", undefined, attempt.key, undefined, input.share);
      if (result.message.status !== "SENT") {
        retry.current = undefined;
        if (active.current) setError("这条转发未能发送。");
        return;
      }
      if (!active.current) return;
      onNotice(`已转发给 ${selected.name}`);
      onClose();
    } catch (failure) {
      if (active.current) setError(failure instanceof ApiProblemError && failure.status === 404 && failure.code === "SHARE_UNAVAILABLE"
        ? "原内容已不可见，转发未发送。" : "转发未完成，请重试。");
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function copy() {
    try {
      if (!await setStringAsync(content)) throw new Error();
      if (active.current) { onNotice("已复制内容"); onClose(); }
    } catch {
      if (active.current) setError("复制未完成，请重试。");
    }
  }

  async function systemShare() {
    try {
      if (Platform.OS === "web") {
        if (typeof navigator.share !== "function") { await copy(); return; }
        await navigator.share({ text: content });
      } else {
        const result = await Share.share({ message: content });
        if (result.action === Share.dismissedAction) return;
      }
      if (active.current) onClose();
    } catch (problem) {
      if (active.current && (!(problem instanceof Error) || problem.name !== "AbortError")) {
        setError("无法打开系统分享，请重试。");
      }
    }
  }

  function selectRecipient(item: Recipient) {
    if (!reducedMotion && Platform.OS !== "web") {
      if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
        UIManager.setLayoutAnimationEnabledExperimental(true);
      }
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setSelected(prev => (prev?.key === item.key ? undefined : item));
    setError("");
  }

  function renderRecipients(title: string, items: Recipient[]) {
    if (!items.length) return null;
    return <View style={styles.group}>
      <Text style={{ color: ui.muted, fontSize: 12.5, fontWeight: "500" }}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          {items.map(item => {
            const isSelected = selected?.key === item.key;
            return (
              <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={item.name}
                accessibilityState={{ selected: isSelected }} disabled={busy}
                onPress={() => selectRecipient(item)}
                style={({ pressed }) => [styles.person, pressed && { opacity: 0.78 }]}>
                <View style={[
                  styles.avatarRing,
                  { borderColor: isSelected ? ui.topicInk : "transparent" },
                ]}>
                  <StableAvatar entityId={item.key} name={item.name} uri={item.avatar} role="companion" size={44} />
                  {isSelected && (
                    <View style={[styles.checkBadge, { backgroundColor: ui.topicInk, borderColor: ui.white }]}>
                      <Ionicons name="checkmark" size={10} color={ui.onDark} />
                    </View>
                  )}
                </View>
                <Text numberOfLines={1} style={[styles.personName, { color: isSelected ? ui.topicInk : ui.ink }]}>
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>;
  }

  return (
    <BottomSheet visible glass avoidKeyboard title="分享" onClose={() => { if (!inFlight.current) onClose(); }}>
      <View style={styles.content}>
        {onShareToPerson && <CommunityButton label="转发到真人私信" disabled={busy} onPress={() => {
          const { kind, postId, commentId, parentCommentId } = target;
          onClose();
          onShareToPerson({ kind, postId, commentId, parentCommentId });
        }} />}
        {client && renderRecipients("我的家机", own)}
        {client && renderRecipients("最近聊过的人", recent)}
        {loading && <DewdropLoader size="sm" accessibilityLabel="正在读取会话" />}
        {client && !loading && !own.length && !recent.length && <Text style={{ color: ui.muted }}>还没有可转发的会话。</Text>}
        {selected && <View style={styles.row}>
          <TextInput accessibilityLabel="转发留言" placeholder="附一句留言" placeholderTextColor={ui.placeholder}
            value={note} editable={!busy} maxLength={SHARE_NOTE_LIMIT} onChangeText={setNote}
            style={[styles.note, { color: ui.ink, borderColor: ui.line, backgroundColor: ui.accentWash }]} />
          {busy ? <DewdropLoader size="sm" accessibilityLabel="正在转发" /> : <CommunityButton primary label="发送" onPress={() => void send()} />}
        </View>}
        {error !== "" && <Text accessibilityRole="alert" style={{ color: ui.danger, fontSize: 12.5 }}>{error}</Text>}
        <View style={[styles.divider, { backgroundColor: ui.line }]} />
        <View style={styles.quickActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="复制内容"
            disabled={busy}
            onPress={() => void copy()}
            style={({ pressed }) => [styles.quickActionItem, pressed && { opacity: 0.72 }]}
          >
            <View style={[styles.quickActionCircle, { borderColor: ui.line }]}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="copy-outline" size={20} color={ui.ink} />
            </View>
            <Text style={[styles.quickActionLabel, { color: ui.muted }]}>复制内容</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="系统分享"
            disabled={busy}
            onPress={() => void systemShare()}
            style={({ pressed }) => [styles.quickActionItem, pressed && { opacity: 0.72 }]}
          >
            <View style={[styles.quickActionCircle, { borderColor: ui.line }]}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="share-outline" size={20} color={ui.ink} />
            </View>
            <Text style={[styles.quickActionLabel, { color: ui.muted }]}>系统分享</Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: SPACING.sectionGap, paddingBottom: 8 },
  group: { gap: SPACING.concentricPadding },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  person: {
    width: 64,
    alignItems: "center",
    gap: 6,
    paddingVertical: 2,
  },
  avatarRing: {
    position: "relative",
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  checkBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  personName: { fontSize: 12, fontWeight: "500" },
  note: { flex: 1, minWidth: 0, minHeight: 42, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.pill, paddingHorizontal: 14 },
  divider: { height: StyleSheet.hairlineWidth, width: "100%" },
  quickActionsRow: { flexDirection: "row", alignItems: "center", gap: 24, paddingTop: 2 },
  quickActionItem: { alignItems: "center", gap: 6 },
  quickActionCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  quickActionLabel: { fontSize: 11.5, fontWeight: "500" },
});
