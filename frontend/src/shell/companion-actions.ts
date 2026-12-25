import type { ManagedProfileActions } from "../community/CommunityScreen.tsx";
import type { ClientApi, OwnerCompanionSummary } from "../contracts.ts";
import type { NavigationState, Route } from "../state/navigation.ts";
import { companionChatRoute } from "./routes.ts";

/** What can be done on the page of one of the user's own companions: the buttons, and the menu as far as the server has the pages. */
export function companionActions(companion: OwnerCompanionSummary, { api: { chat, community }, canChat, chatId, nav, open, openCommunitySide, goBack, goHome }: {
  api: Pick<ClientApi, "chat" | "community">;
  canChat: boolean;
  /** The chat this page was opened from. */
  chatId: string | undefined;
  nav: NavigationState;
  open: (page: Route) => void;
  openCommunitySide: (companion: OwnerCompanionSummary) => void;
  goBack: () => void;
  goHome: (companionId: string) => void;
}): ManagedProfileActions {
  const { companionId } = companion;
  const onCommunitySettings = () => openCommunitySide(companion);
  const menu: ManagedProfileActions["menu"] = [];
  const add = (icon: typeof menu[number]["icon"], label: string, page: Route) => menu.push({ icon, label, onPress: () => open(page) });
  if (chat?.getPersona && chat.savePersona) add("person-outline", "编辑人设／资料", { type: "chat-settings", companionId, focusPersona: true });
  if (chat?.saveAvatar) add("image-outline", "更换头像", { type: "avatar-settings", companionId });
  if (canChat) add("chatbubble-ellipses-outline", "聊天设置", { type: "chat-settings", companionId, chatId });
  menu.push({ icon: "globe-outline", label: "社区公开设置", onPress: onCommunitySettings });
  if (companion.socialReady && community) add("time-outline", "家机活动设置", { type: "agent-settings", companionId });
  add("document-text-outline", "更新导入资料", { type: "bring-companion", companionId });

  return {
    onChat: canChat ? () => {
      const previous = nav.stack.at(-2);
      if (previous?.type === "chat" && (previous.companionId === companionId || (chatId && previous.chatId === chatId))) goBack();
      else open(companionChatRoute(companion, nav.rootTab, chatId));
    } : undefined,
    onHome: () => goHome(companionId),
    onCommunitySettings,
    menu,
  };
}
