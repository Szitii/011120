import { useRecentChats } from "../messages/ConversationPreview";
import { GlassActionGroups } from "../components/GlassActionGroups";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutAnimation, Platform, ScrollView, Share, StyleSheet, Text, TextInput, UIManager, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setStringAsync } from "expo-clipboard";
import type { Chat } from "../../../contracts/chat.ts";
import type { DmClient } from "../dms/client";
import { dmErrorMessage, dmPermission } from "../dms/permission";
import { useDmPages } from "../messages/useDmPages";
import { useAppIsActive } from "../state/useAppIsActive";
import type { DmConversation } from "../../../contracts/dms";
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

export type Recipient = { dmId?: string; key: string; name: string; avatar?: string | null; chatId?: string; companionId?: string };

export function dmRecipients(conversations: readonly DmConversation[]): Recipient[] {
  return conversations.flatMap(item => item.state === "OPEN" && dmPermission(true, item).canWrite
    ? [{ key: `dm:${item.id}`, name: item.other.displayName, avatar: item.other.avatar, dmId: item.id }] : []);
}

type ShareChat = Pick<Chat, "id" | "title" | "direct" | "members" | "activeAt">;


export function recipients(owned: readonly OwnerCompanionSummary[], chats: readonly ShareChat[], groupSendEnabled: boolean) {
  const ownedIds = new Set(owned.map(item => item.companionId));
  const direct = new Map<string, ShareChat>();
  const recent: Recipient[] = [];
  for (const chat of chats) {
    const peer = chat.members[0];
    if (!chat.direct) {
      if (groupSendEnabled) recent.push({ key: `chat:${chat.id}`, name: chat.title || "群聊", avatar: peer?.avatar, chatId: chat.id });
    } else if (peer && !direct.has(peer.companionId)) {
      direct.set(peer.companionId, chat);
      if (!ownedIds.has(peer.companionId)) {
        recent.push({ key: peer.companionId, name: peer.displayName, avatar: peer.avatar, chatId: chat.id });
      }
    }
  }
  return {
    own: owned.map(item => ({ key: item.companionId, name: item.displayName, avatar: item.avatar ?? direct.get(item.companionId)?.members[0]?.avatar,
      chatId: direct.get(item.companionId)?.id, companionId: item.companionId })),
    recent,
  };
}

export function CommunityShareSheet({ target, permalink, inAppOnly, client, dms, owned, groupSendEnabled, onShareToPerson, onClose, onNotice }: {
  target: CommunityShare;
  permalink?: string;
  inAppOnly?: boolean;
  client?: ChatClient;
  dms?: DmClient;
  owned: readonly OwnerCompanionSummary[];
  groupSendEnabled: boolean;
  onShareToPerson?: (share: CommunityShareTarget) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const dmInbox = useDmPages(dms, undefined, useAppIsActive(), "inbox");
  const people = dmRecipients(dmInbox.items);
  const { items, error: chatError } = useRecentChats(client?.listChats);
  const loading = Boolean(client && !items && !chatError);
  const chats = useMemo(() => (items ?? []).map(({ id, title, direct, members, lastMessage, activeAt }) =>
    ({ id, title, direct, members, activeAt: lastMessage?.sentAt ?? activeAt }))
    .sort((a, b) => Date.parse(b.activeAt) - Date.parse(a.activeAt)), [items]);
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const active = useRef(true);
  const retry = useRef<{ fingerprint: string; recipient: string; key: string; openKey: string; chatId?: string } | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, [client, dms]);
  const { own, recent } = recipients(owned, chats, groupSendEnabled);
  const selected: Recipient | undefined = [...own, ...recent, ...people].find(item => item.key === selectedKey);
  const matchingPeople = filterRecipients(people, recipientQuery);
  const matchingRecent = filterRecipients(recent, recipientQuery);
  const matchingOwn = filterRecipients(own, recipientQuery);
  const hasMatch = matchingPeople.length > 0 || matchingRecent.length > 0 || matchingOwn.length > 0;
  const content = [formatCommunityShare(target), permalink].filter(Boolean).join("\n");

  async function send() {
    if (!selected || inFlight.current) return;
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
      if (selected.dmId && dms) {
        await dms.send(selected.dmId, input, attempt.key);
      } else if (client) {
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
      } else {
        throw new Error();
      }
      if (!active.current) return;
      onNotice(`已转发给 ${selected.name}`);
      onClose();
    } catch (failure) {
      if (active.current) setError(failure instanceof ApiProblemError && failure.status === 404 && failure.code === "SHARE_UNAVAILABLE"
        ? "原内容已不可见，转发未发送。"
        : selected.dmId && failure instanceof ApiProblemError ? dmErrorMessage(failure.code) : "转发未完成，请重试。");
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function copy() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      if (!await setStringAsync(content)) throw new Error();
      if (active.current) { onNotice("已复制内容"); onClose(); }
    } catch {
      if (active.current) setError("复制未完成，请重试。");
    } finally {
      inFlight.current = false;
    }
  }

  async function systemShare() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      if (Platform.OS === "web") {
        if (typeof navigator.share !== "function") { inFlight.current = false; await copy(); return; }
        await navigator.share({ text: content });
      } else {
        const result = await Share.share({ message: content });
        if (result.action === Share.dismissedAction) return;
      }
      if (active.current) onClose();
    } catch (problem) {
      if (active.current && (!(problem instanceof Error) || problem.name !== "AbortError")) {
        setError("无法打开更多分享，请重试。");
      }
    } finally {
      inFlight.current = false;
    }
  }

  function selectRecipient(item: Recipient) {
    if (!reducedMotion && Platform.OS !== "web") {
      if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
        UIManager.setLayoutAnimationEnabledExperimental(true);
      }
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setSelectedKey(prev => prev === item.key ? undefined : item.key);
    setError("");
  }

  const renderRecipients = (title: string, items: Recipient[], pending = false) =>
    <RecipientStrip pending={pending} title={title} items={items} selected={selected} busy={busy} selectRecipient={selectRecipient} />;

  return (
    <BottomSheet visible glass grouped avoidKeyboard title="分享" onClose={() => { if (!inFlight.current) onClose(); }}>
      <View style={styles.content}>
        {(dms || client) && <RecipientSearch value={recipientQuery} onChange={setRecipientQuery} disabled={busy} />}
        {dms && renderRecipients("最近私信", matchingPeople, dmInbox.initializing)}
        {client && renderRecipients("最近会话", matchingRecent, loading)}
        {client && renderRecipients("我的家机", matchingOwn)}
        {!!recipientQuery.trim() && !hasMatch && !loading && !dmInbox.initializing &&
          <Text style={{ color: ui.muted }}>已加载的会话和家机中没有匹配项。</Text>}
        {dmInbox.failed ? <CommunityButton label="重试读取私信" disabled={busy} onPress={() => void dmInbox.refresh()} />
          : dmInbox.next && <CommunityButton label="加载更多私信联系人" disabled={busy || dmInbox.busy} onPress={() => void dmInbox.more()} />}
        {onShareToPerson && <CommunityButton glass label="查找其他用户" disabled={busy} onPress={() => {
          const { kind, postId, commentId, parentCommentId } = target;
          onClose();
          onShareToPerson({ kind, postId, commentId, parentCommentId });
        }} />}
        {!!chatError && <Text accessibilityRole="alert" style={{ color: ui.danger }}>暂时无法读取最近会话。</Text>}
        {client && !recipientQuery.trim() && !loading && !chatError && !own.length && !recent.length && !people.length && !dmInbox.initializing && <Text style={{ color: ui.muted }}>还没有可转发的会话。</Text>}
        {selected && <View style={styles.row}>
          <TextInput accessibilityLabel="转发留言" placeholder="附一句留言" placeholderTextColor={ui.placeholder}
            value={note} editable={!busy} maxLength={SHARE_NOTE_LIMIT} onChangeText={setNote}
            style={[styles.note, { color: ui.ink, borderColor: ui.line, backgroundColor: ui.accentWash }]} />
          {busy ? <DewdropLoader size="sm" accessibilityLabel="正在转发" /> : <CommunityButton primary label={`发送给 ${selected.name}`} onPress={() => void send()} />}
        </View>}
        {error !== "" && <Text accessibilityRole="alert" style={{ color: ui.danger, fontSize: 12.5 }}>{error}</Text>}
        {!inAppOnly && <GlassActionGroups main={[
          { key: "copy", label: "复制内容", icon: "copy-outline", disabled: busy, onPress: () => void copy() },
          { key: "share", label: "更多分享", icon: "share-outline", disabled: busy, onPress: () => void systemShare() },
        ]} />}
      </View>
    </BottomSheet>
  );
}

export function filterRecipients(items: Recipient[], value: string) {
  const query = value.trim().normalize("NFKC").toLowerCase();
  return query ? items.filter(item => item.name.normalize("NFKC").toLowerCase().includes(query)) : items;
}

export function RecipientSearch({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled: boolean;
}) {
  const { ui } = useSkin();
  return <View style={[styles.search, { borderColor: ui.line, backgroundColor: ui.accentWash }]}>
    <Ionicons name="search-outline" size={17} color={ui.muted} />
    <TextInput accessibilityLabel="筛选最近会话和家机" placeholder="筛选最近会话和家机"
      placeholderTextColor={ui.placeholder} value={value} onChangeText={onChange}
      editable={!disabled} maxLength={64} autoCorrect={false} returnKeyType="search"
      style={[styles.searchInput, { color: ui.ink }]} />
  </View>;
}

export function RecipientStrip({ title, items, pending, selected, busy, selectRecipient }: {
  pending?: boolean; title: string; items: Recipient[]; selected?: Recipient; busy: boolean; selectRecipient: (item: Recipient) => void;
}) {
    const { ui } = useSkin();
    if (!pending && !items.length) return null;
    return <View style={styles.group}>
      <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
      <Text style={{ color: ui.muted, fontSize: 12.5, fontWeight: "500" }}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          {pending && <View style={styles.person}>
            <View style={[styles.avatarRing, { justifyContent: "center", borderColor: "transparent" }]}>
              <DewdropLoader size="sm" accessibilityLabel={`正在读取${title}`} />
            </View>
            <Text style={styles.personName}> </Text>
          </View>}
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
                  <StableAvatar neutralFrame entityId={item.key} name={item.name} uri={item.avatar} role={item.dmId ? "owner" : "companion"} size={44} />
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

const styles = StyleSheet.create({
  content: { gap: SPACING.sectionGap, paddingBottom: 8 },
  group: { padding: SPACING.concentricPadding, gap: SPACING.concentricPadding },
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
  search: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding,
    minHeight: 44, paddingHorizontal: SPACING.gridGap, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.pill },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44 },
  note: { flex: 1, minWidth: 0, minHeight: 42, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.pill, paddingHorizontal: 14 },
});
