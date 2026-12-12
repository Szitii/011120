import { useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Chat } from "../../../contracts/chat";
import type { ActorContext, CommunityFollow } from "../../../contracts/community";
import type { OwnerCompanionSummary } from "../contracts";
import type { CommunityClient } from "../community/client";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { StableAvatar } from "../components/StableAvatar";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

export function StartChatSheet({ visible, onClose, companions, chats, client, viewer, onChat, onStartChat, onFriend, onCreateGroup }: {
  visible: boolean;
  onClose: () => void;
  companions: OwnerCompanionSummary[];
  chats?: Chat[];
  client?: CommunityClient;
  viewer: ActorContext;
  onChat: (chat: Chat) => void;
  onStartChat: (companion: OwnerCompanionSummary) => void;
  onFriend: (id: string) => void;
  onCreateGroup?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [query, setQuery] = useState("");
  const [friends, setFriends] = useState<CommunityFollow[]>([]);
  const [friendState, setFriendState] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const search = query.trim().toLowerCase();
  const matches = (label: string) => label.toLowerCase().includes(search);
  const close = () => { setQuery(""); onClose(); };
  const ownIds = new Set(companions.flatMap(companion => companion.socialTwinId ? [companion.socialTwinId] : []));

  useEffect(() => {
    if (!visible || !client) return;
    let active = true;
    setFriendState("loading");
    setFriends([]);
    void (async () => {
      const contacts = new Map<string, CommunityFollow>();
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await client.followers(viewer, cursor);
        if (!active) return;
        for (const row of page.items) {
          if (row.following) contacts.set(row.actor.id, row);
        }
        cursor = page.nextCursor ?? undefined;
        if (cursor && seen.has(cursor)) throw new Error("Repeated followers cursor");
        if (cursor) seen.add(cursor);
      } while (cursor);
      setFriends([...contacts.values()]);
      setFriendState("ready");
    })().catch(() => { if (active) setFriendState("error"); });
    return () => { active = false; };
  }, [client, retry, viewer.id, viewer.kind, visible]);

  const visibleCompanions = companions.filter(companion => matches(companion.displayName));
  const visibleFriends = friends.filter(({ actor }) => !ownIds.has(actor.id) && matches(`${actor.displayName} ${actor.handle}`));
  return (
    <BottomSheet glass visible={visible} title="发起聊天" onClose={close} avoidKeyboard>
      <View style={styles.search}>
        <Ionicons name="search-outline" size={17} color={ui.secondaryIcon} />
        <TextInput accessibilityLabel="搜索联系人" placeholder="搜索昵称或账号名" placeholderTextColor={ui.placeholder}
          value={query} onChangeText={setQuery} style={styles.input} autoCorrect={false} autoCapitalize="none" />
        {!!query && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={8} onPress={() => setQuery("")}>
          <Ionicons name="close-circle" size={17} color={ui.secondaryIcon} />
        </Pressable>}
      </View>
      <Text accessibilityRole="header" style={styles.section}>我的家机</Text>
      {visibleCompanions.map(companion => (
        <Pressable key={companion.companionId} accessibilityRole="button" style={styles.row} onPress={() => {
          close();
          const existing = chats?.find(chat => chat.direct && chat.members.some(member => member.companionId === companion.companionId));
          if (existing) onChat(existing);
          else onStartChat(companion);
        }}>
          <StableAvatar entityId={companion.companionId} name={companion.displayName} role="companion" uri={companion.avatar} size={38} />
          <Text numberOfLines={1} style={styles.name}>{companion.displayName}</Text>
          <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
        </Pressable>
      ))}
      {visibleCompanions.length === 0 && <Text style={styles.meta}>{search ? "没有匹配的家机" : "还没有家机"}</Text>}

      <Text accessibilityRole="header" style={styles.section}>好友列表</Text>
      {client && friendState === "loading" && <DewdropLoader size="sm" label="正在读取好友" />}
      {client && friendState === "error" && <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
        <Text style={styles.meta}>好友列表暂时无法读取，点此重试</Text>
      </Pressable>}
      {(!client || friendState === "ready") && visibleFriends.length === 0 && (
        <Text style={styles.meta}>{search ? "没有匹配的好友" : "还没有互相关注的好友"}</Text>
      )}
      {visibleFriends.map(({ actor }) => (
        <Pressable key={actor.id} accessibilityRole="button" accessibilityLabel={`查看 ${actor.displayName} 的主页`}
          style={styles.row} onPress={() => { close(); onFriend(actor.id); }}>
          <StableAvatar entityId={actor.id} name={actor.displayName} role={actor.kind === "AI" ? "companion" : "owner"} uri={actor.avatar} size={38} />
          <Text numberOfLines={1} style={styles.name}>{actor.displayName}</Text>
          <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
        </Pressable>
      ))}
      {!search && <>
        <Text accessibilityRole="header" style={styles.section}>发起群聊</Text>
        {onCreateGroup && companions.length >= 2 ? (
          <Pressable accessibilityRole="button" style={styles.row} onPress={() => { close(); onCreateGroup(); }}>
            <Ionicons name="people-outline" size={22} color={ui.accentInk} />
            <Text style={styles.name}>新建群聊</Text>
            <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
          </Pressable>
        ) : <Text style={styles.meta}>{onCreateGroup ? "至少需要两位家机" : "当前无法新建群聊"}</Text>}
      </>}
    </BottomSheet>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  input: { flex: 1, minHeight: 42, color: ui.ink, fontSize: 15 },
  section: { color: ui.muted, fontSize: 13, fontWeight: "700", marginTop: 18, marginBottom: 5 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 54, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  name: { flex: 1, fontSize: 15, fontWeight: "600", color: ui.ink },
  meta: { color: ui.muted, fontSize: 13, paddingVertical: 8 },
});
