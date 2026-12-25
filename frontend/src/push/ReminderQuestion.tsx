import { useEffect } from "react";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { poll } from "../state/polling";
import { useUnaskedSheet } from "../state/useUnaskedSheet";
import type { ReminderNotices } from "./useReminderNotices";

const LOOK_EVERY_MS = 2_000;

/**
 * Whether this phone may ring for a reminder. It comes up right after someone asked for one, so usually in the
 * middle of a chat: it waits for a pause there. `ready`: the app is in front, with nothing of its own on top.
 */
export function ReminderQuestion({ notices, ready }: { notices: ReminderNotices | undefined; ready: boolean }) {
  const { visible, open, close, onShow } = useUnaskedSheet();
  const question = notices?.question;
  const waiting = ready && question !== undefined && !visible;
  useEffect(() => waiting ? poll(async () => { open(); }, LOOK_EVERY_MS, false) : undefined, [waiting, open]);
  // Answered, or nothing left to ring for.
  useEffect(() => { if (question === undefined) close(); }, [question, close]);

  return <GlassConfirmSheet visible={visible && question !== undefined} onShow={onShow} title="到点在手机上提醒你？"
    message={`家机记下了提醒（${question ?? ""}）。允许通知后，App 关着也会${notices?.exact === false
      ? "响，但可能晚一些。要准时响，再到「设置 → 家机消息提醒」里打开。锁屏上只写「到点提醒」，不显示内容。"
      : "到点响。锁屏上只写「到点提醒」，不显示内容，可以在「设置 → 家机消息提醒」里改。"}`}
    confirmLabel="允许通知" cancelLabel="先不用"
    onConfirm={() => void notices?.allow()} onClose={() => notices?.decline()} />;
}
