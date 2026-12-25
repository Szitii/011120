import { useRecentChats } from "../messages/ConversationPreview";
import { GlassActionGroups } from "../components/GlassActionGroups";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { LayoutAnimation, Platform, ScrollView, Share, StyleSheet, Text, TextInput, UIManager, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setStringAsync } from "expo-clipboard";
import type { Chat } from "../../../contracts/chat.ts";
import { findConversation, type DmClient } from "../dms/client";
import { useDmDirectory } from "../dms/useDmDirectory";
import type { ActorContext } from "../../../contracts/community";
import { dmErrorMessage, dmPermission } from "../dms/permission";
import { useDmPages } from "../messages/useDmPages";
import { PageInFront } from "../state/KeptPage";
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
import { communityRequestKey } from "../utils/keys";
import type { CommunityClient } from "./client";
import { CommunityButton } from "../components/kit";
import { ApiProblemError, commonRefusal } from "../api/errors";
import { structuredShareInput, formatCommunityShare, SHARE_NOTE_LIMIT, type CommunityShare } from "./share-message";

export type Recipient = { dmId?: string; personId?: string; key: string; name: string; avatar?: string | null; chatId?: string; companionId?: string };

export function dmRecipients(conversations: readonly DmConversation[]): Recipient[] {
  return conversations.flatMap(item => item.state === "OPEN" && dmPermission(true, item).canWrite
    ? [{ key: `dm:${item.id}`, name: item.other.displayName, avatar: item.other.avatar, dmId: item.id, personId: item.other.id }] : []);
}

type ShareChat = Pick<Chat, "id" | "title" | "direct" | "members" | "activeAt">;


export function recipients(owned: readonly OwnerCompanionSummary[], chats: readonly ShareChat[], groupSendEnabled: boolean): { own: Recipient[]; recent: Recipient[] } {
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

export function CommunityShareSheet({ target, permalink, inAppOnly, client, dms, directoryClient, viewer, owned, groupSendEnabled, onClose, onNotice }: {
  target: CommunityShare;
  permalink?: string;
  inAppOnly?: boolean;
  client?: ChatClient;
  dms?: DmClient;
  directoryClient?: CommunityClient;
  viewer: ActorContext;
  owned: readonly OwnerCompanionSummary[];
  groupSendEnabled: boolean;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const inFront = useContext(PageInFront);
  const dmInbox = useDmPages(dms, undefined, useAppIsActive() && inFront, "inbox");
  const people = dmRecipients(dmInbox.items);
  const { items, error: chatError } = useRecentChats(client?.listChats);
  const loading = Boolean(client && !items && !chatError);
  const chats = useMemo(() => (items ?? []).map(({ id, title, direct, members, lastMessage, activeAt }) =>
    ({ id, title, direct, members, activeAt: lastMessage?.sentAt ?? activeAt }))
    .sort((a, b) => Date.parse(b.activeAt) - Date.parse(a.activeAt)), [items]);
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selectedItem, setSelectedItem] = useState<Recipient>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const active = useRef(true);
  const shareScope = useRef<object>(undefined);
  const retry = useRef<{ fingerprint: string; recipient: string; key: string; openKey: string; chatId?: string; dmTarget?: { id?: string } } | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    shareScope.current = {};
    setSelectedItem(undefined);
    setNote("");
    setBusy(false);
    setError("");
    retry.current = undefined;
    return () => {
      active.current = false;
      shareScope.current = undefined;
    };
  }, [client, dms, viewer.kind, viewer.id]);
  const { own, recent } = recipients(owned, chats, groupSendEnabled);
  const directory = useDmDirectory(directoryClient, viewer, Boolean(dms), recipientQuery);
  const directoryPeople: Recipient[] = directory.people
    .filter(person => !people.some(item => item.personId === person.id))
    .map(person => ({ key: `person:${person.id}`, name: person.displayName, avatar: person.avatar, personId: person.id }));
  const selected = [...own, ...recent, ...people].find(item => item.key === selectedItem?.key)
    ?? (dms && selectedItem?.personId && !selectedItem.dmId ? selectedItem : undefined);
  const matchingPeople = filterRecipients(people, recipientQuery);
  const matchingRecent = filterRecipients(recent, recipientQuery);
  const matchingOwn = filterRecipients(own, recipientQuery);
  const hasMatch = matchingPeople.length > 0 || matchingRecent.length > 0 || matchingOwn.length > 0;
  const content = [formatCommunityShare(target), permalink].filter(Boolean).join("\n");

  async function send() {
    const scope = shareScope.current;
    if (!selected || !scope || inFlight.current) return;
    const current = () => shareScope.current === scope;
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
      } else if (selected.personId && dms) {
        if (!attempt.dmTarget) {
          const thread = await findConversation(dms, selected.personId, current);
          if (!current()) return;
          const permission = dmPermission(true, thread);
          if (!permission.canWrite || permission.canRespond) {
            setError(permission.reason ?? "请先在消息里接受该用户的私信请求。");
            return;
          }
          attempt.dmTarget = { id: thread?.id };
        }
        if (attempt.dmTarget.id) await dms.send(attempt.dmTarget.id, input, attempt.key);
        else await dms.start({ ...input, recipientId: selected.personId }, attempt.key);
      } else if (client) {
        const chatId = attempt.chatId ?? selected.chatId ?? (selected.companionId
          ? (await client.openChat([selected.companionId], undefined, attempt.openKey)).id : undefined);
        if (!chatId) throw new Error();
        attempt.chatId = chatId;
        const result = await client.sendMessage(chatId, input.body ?? "", undefined, attempt.key, undefined, input.share);
        if (result.message.status !== "SENT") {
          retry.current = undefined;
          if (current()) setError("这条转发未能发送。");
          return;
        }
      } else {
        throw new Error();
      }
      if (!current()) return;
      onNotice(`已转发给 ${selected.name}`);
      onClose();
    } catch (failure) {
      if (current()) setError(failure instanceof ApiProblemError && failure.status === 404 && failure.code === "SHARE_UNAVAILABLE"
        ? "原内容已不可见，转发未发送。"
        : commonRefusal(failure)?.title ?? (selected.personId && failure instanceof ApiProblemError ? dmErrorMessage(failure.code) : "转发未完成，请重试。"));
    } finally {
      inFlight.current = false;
      if (current()) setBusy(false);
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
    setSelectedItem(prev => prev?.key === item.key ? undefined : item);
    setError("");
  }

  const renderRecipients = (title: string, items: Recipient[], pending = false) =>
    <RecipientStrip pending={pending} title={title} items={items} selected={selected} busy={busy} selectRecipient={selectRecipient} />;

  return (
    <BottomSheet visible glass grouped avoidKeyboard title="分享" onClose={() => { if (!inFlight.current) onClose(); }}>
      <View style={styles.content}>
        {(dms || client) && <RecipientSearch value={recipientQuery} onChange={setRecipientQuery} disabled={busy} directory={Boolean(dms && directoryClient)} />}
        {dms && renderRecipients("用户私信", matchingPeople, dmInbox.initializing)}
        {client && renderRecipients("最近会话", matchingRecent, loading)}
        {client && renderRecipients("我的家机", matchingOwn)}
        {dms && renderRecipients("搜索到的用户", directoryPeople, directory.loading)}
        {!!directory.error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{directory.error}</Text>}
        {!!recipientQuery.trim() && !hasMatch && !directoryPeople.length && !directory.loading && !directory.error && !loading && !dmInbox.initializing &&
          <Text style={{ color: ui.muted }}>没有找到匹配的收件人。</Text>}
        {dmInbox.failed ? <CommunityButton label="重试读取私信" disabled={busy} onPress={() => void dmInbox.refresh()} />
          : dmInbox.next && <CommunityButton label="加载更多私信联系人" disabled={busy || dmInbox.busy} onPress={() => void dmInbox.more()} />}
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

export function RecipientSearch({ value, onChange, disabled, directory = false }: {
  value: string; onChange: (value: string) => void; disabled: boolean; directory?: boolean;
}) {
  const { ui } = useSkin();
  const label = directory ? "搜索用户或家机" : "筛选最近会话和家机";
  return <View style={[styles.search, { borderColor: ui.line, backgroundColor: ui.accentWash }]}>
    <Ionicons name="search-outline" size={17} color={ui.muted} />
    <TextInput accessibilityLabel={label} placeholder={label}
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
                  <StableAvatar neutralFrame entityId={item.key} name={item.name} uri={item.avatar} role={item.personId ? "owner" : "companion"} size={44} />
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
