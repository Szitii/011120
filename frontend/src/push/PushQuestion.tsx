import { useEffect } from "react";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { poll } from "../state/polling";
import { useUnaskedSheet } from "../state/useUnaskedSheet";
import { askNoticePermission } from "./reminder-notices";
import type { ReminderNotices } from "./useReminderNotices";

const LOOK_EVERY_MS = 2_000;

/**
 * Whether messages may be announced on this phone, before the system asks: its own question comes once, and a "no" there
 * silences the reminders too. `wanted`: push waits for the permission, and a companion's reply has been read.
 */
export function PushQuestion({ wanted, notices, ready }: { wanted: boolean; notices: ReminderNotices | undefined; ready: boolean }) {
  const { visible, open, close, onShow } = useUnaskedSheet();
  const asking = wanted && notices?.askAboutPush === true;
  const waiting = ready && asking && !visible;
  useEffect(() => waiting ? poll(async () => { open(); }, LOOK_EVERY_MS, false) : undefined, [waiting, open]);
  useEffect(() => { if (!asking) close(); }, [asking, close]);

  return <GlassConfirmSheet visible={visible && asking} onShow={onShow} title="有新消息时，在手机上告诉你？"
    message="允许通知后，App 关着也能收到回复和到点提醒。可以随时在「设置 → 家机消息提醒」里改。"
    confirmLabel="允许通知" cancelLabel="先不用"
    onConfirm={() => void askNoticePermission().catch(() => "denied" as const).then(answer => { if (answer !== "granted") notices?.declinePush(); })}
    onClose={() => notices?.declinePush()} />;
}
