import { Text, View } from "react-native";
import type { Chat } from "../../../contracts/chat";
import type { DmConversation } from "../../../contracts/dms";
import { BottomSheet } from "../components/BottomSheet";
import { GlassActionGroups, type GlassAction } from "../components/GlassActionGroups";
import { CommunityButton as Button } from "../components/kit";
import { useThemedStyles } from "../theme/SkinProvider";
import { dmPreferenceKey, SUPPORT_PREFERENCE_KEY } from "./chat-preference-model";
import type { useChatPreferences } from "./chat-preferences";
import { createStyles } from "./styles";
import type { ListedConversation, useConversationActions } from "./useConversationActions";

type Shared = {
  ownerId?: string;
  preferences: ReturnType<typeof useChatPreferences>;
  actions: ReturnType<typeof useConversationActions>;
  onClose: () => void;
};

/** What a long press on a conversation offers: one sheet for each kind, so that each keeps its title while it closes. */
export function ConversationMenus({ menu, chats, dms, supportUnread, ...shared }: Shared & {
  menu?: ListedConversation;
  /** As they are now: the menu may have been open for a while. */
  chats?: readonly Chat[];
  dms: readonly DmConversation[];
  supportUnread: number;
}) {
  const chat = menu?.kind === "chat" ? menu.chat : undefined;
  const currentChat = chat && (chats?.find(item => item.id === chat.id) ?? chat);
  const dm = menu?.kind === "dm" ? menu.dm : undefined;
  const currentDm = dm && (dms.find(item => item.id === dm.id) ?? dm);
  return <>
    <ConversationMenu {...shared} title={chat ? chat.title ?? (chat.members.map(member => member.displayName).join("、") || "会话") : ""}
      conversation={currentChat && { kind: "chat", chat: currentChat }} prefKey={currentChat?.id ?? ""} unread={!!currentChat?.unreadCount}
      footnote="设置仅保存在当前设备。免打扰会收起新消息横幅并淡化未读提示。" />
    <ConversationMenu {...shared} title={dm?.other.displayName ?? ""}
      conversation={currentDm && { kind: "dm", dm: currentDm }} prefKey={currentDm ? dmPreferenceKey(currentDm.id) : ""} unread={!!currentDm?.unread}
      footnote="设置仅保存在当前设备。免打扰会淡化未读提示，标为未读会在打开私信后自动清除。" />
    <ConversationMenu {...shared} title="官方"
      conversation={menu?.kind === "support" ? menu : undefined} prefKey={SUPPORT_PREFERENCE_KEY} unread={supportUnread > 0}
      footnote="设置仅保存在当前设备。免打扰会淡化未读提示。"
      removal={{ key: "hide", label: "隐藏会话", icon: "eye-off-outline" }} />
  </>;
}

function ConversationMenu({ title, conversation, prefKey, unread, footnote, removal = { key: "delete", label: "删除会话", icon: "trash-outline" }, ownerId, preferences, actions, onClose }: Shared & {
  title: string;
  /** Undefined: closed. */
  conversation?: ListedConversation;
  prefKey: string;
  unread: boolean;
  footnote: string;
  removal?: Pick<GlassAction, "key" | "label" | "icon">;
}) {
  const styles = useThemedStyles(createStyles);
  const { prefs, ready, failed, busy, retry } = preferences;
  const pref = prefs[prefKey];
  const markedUnread = Boolean(unread || pref?.unreadReminder);
  return (
    <BottomSheet visible={conversation !== undefined} title={title} onClose={onClose}>
      {dismiss => <>
        {conversation && !ready && (
          failed
            ? <Button label="重新加载会话偏好" onPress={retry} />
            : <Text style={styles.menuFootnote}>{ownerId ? "正在读取会话偏好…" : "当前账号无法保存会话偏好。"}</Text>
        )}
        {conversation && ready && (
          <View style={styles.menuList}>
            <GlassActionGroups main={[
              { key: "unread", label: markedUnread ? "标为已读" : "标为未读", icon: markedUnread ? "mail-open-outline" : "mail-unread-outline",
                disabled: busy || !!actions.marking, onPress: () => {
                  void actions.toggleUnread(conversation);
                  onClose();
                } },
              { key: "pin", label: pref?.pinned ? "取消置顶" : "置顶会话", icon: "pin-outline",
                disabled: busy, onPress: () => {
                  actions.change(prefKey, { pinned: !pref?.pinned });
                  onClose();
                } },
              { key: "mute", label: pref?.muted ? "取消免打扰" : "设为免打扰",
                icon: pref?.muted ? "notifications-off-outline" : "notifications-outline",
                disabled: busy, onPress: () => {
                  actions.change(prefKey, { muted: !pref?.muted });
                  onClose();
                } },
            ]} danger={[{ ...removal, onPress: () => dismiss(() => actions.setRemoving(conversation)) }]} />
            <Text style={styles.menuFootnote}>{footnote}</Text>
          </View>
        )}
      </>}
    </BottomSheet>
  );
}
