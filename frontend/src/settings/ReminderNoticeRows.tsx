import { Linking } from "react-native";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassSettingsRow } from "../components/GlassSettingsGroup";
import type { ReminderNotices } from "../push/useReminderNotices";

export function ReminderNoticeRows({ notices }: { notices: ReminderNotices }) {
  if (notices.delivery === "off") return <GlassSettingsRow kind="content" icon="alarm-outline" label="到点提醒"
    subtitle="「一对一消息」关着时，提醒到点也不会响。" />;
  if (notices.delivery === "push") return <GlassSettingsRow kind="content" icon="alarm-outline" label="到点提醒" detail="由系统推送送达" />;
  if (notices.permission !== "granted") return <GlassSettingsRow kind="link" icon="alarm-outline" label="到点提醒" detail="打开通知"
    subtitle="没有通知权限，App 关着时提醒不会响。"
    onPress={() => { if (notices.permission === "ask") void notices.allow(); else void Linking.openSettings().catch(() => undefined); }} />;
  return <>
    {notices.exact ? <GlassSettingsRow kind="content" icon="alarm-outline" label="到点提醒" detail="到点在这台手机响" />
      : <GlassSettingsRow kind="link" icon="alarm-outline" label="到点提醒" detail="允许准时响"
        subtitle="现在会响，但可能晚一些。在系统里允许「闹钟和提醒」后才准时。" onPress={() => void notices.allowExact()} />}
    <GlassSettingsRow kind="content" icon="eye-outline" label="通知里写出提醒内容" subtitle="打开后，锁屏上能看到家机的名字和提醒的内容。">
      <ElasticSwitch accessibilityLabel="通知里写出提醒内容" value={notices.showContent} onValueChange={notices.setShowContent} />
    </GlassSettingsRow>
  </>;
}
