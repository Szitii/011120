import { useCallback, useMemo, useState } from "react";
import type { PlatformFeatures } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import { mutedChats } from "../messages/chat-preference-model";
import type { ChatPreferenceMap } from "../messages/chat-preferences";
import { usePreferences } from "../push/usePreferences";
import { usePushRegistration, usePushUnbindCompensation } from "../push/usePush";
import { useReminderDelivery, useReminderNotices } from "../push/useReminderNotices";
import type { ShellAccount } from "./account";
import type { useRoster } from "./useRoster";

/** What rings on this phone, and what is muted: the server's notifications, or its own reminders where there is no push. */
export function useNotifications({ account, chat, ownerId, active, features, roster }: {
  account: ShellAccount | undefined;
  chat: ChatClient | undefined;
  ownerId: string | undefined;
  active: boolean;
  features: PlatformFeatures | undefined;
  roster: Pick<ReturnType<typeof useRoster>, "state">;
}) {
  const notifications = usePreferences(ownerId);
  const [chatPreferences, receiveChatPreferences] = useState<ChatPreferenceMap>();
  const isChatMuted = useCallback((id: string) => chatPreferences?.[id]?.muted === true, [chatPreferences]);
  const pushStatus = usePushRegistration(account ? chat : undefined, features?.push, active, notifications.value,
    mutedChats(chatPreferences, features?.version));
  usePushUnbindCompensation(active, async () => account?.accessToken?.().catch(() => undefined));
  const companions = useMemo(() => roster.state.kind === "success" ? roster.state.value.items
    : roster.state.kind === "empty" ? [] : undefined, [roster.state]);
  const reminderNotices = useReminderNotices({ client: chat, ownerId: account ? ownerId : undefined, companions, active,
    signal: account?.signal, delivery: useReminderDelivery(notifications.value?.messages, pushStatus) });
  return { notifications, pushStatus, reminderNotices, isChatMuted, receiveChatPreferences };
}
