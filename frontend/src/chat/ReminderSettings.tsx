import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ReminderList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassSettingsGroup } from "../components/GlassSettingsGroup";
import { TopGlassToast } from "../components/TopGlassToast";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { ChatClient } from "./client";
import { formatReminderTime, remindersChanged } from "./reminders";
import type { SettingsResource } from "./useSettingsResource";

export function ReminderSettings({ client, companionId, resource }: {
  client: ChatClient; companionId: string; resource: SettingsResource<ReminderList>;
}) {
  const { ui } = useSkin();
  const [confirmId, setConfirmId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const items = resource.data?.items;

  async function cancel() {
    if (!confirmId || !client.cancelReminder || pending.current) return;
    const id = confirmId;
    pending.current = true;
    setBusy(true);
    try {
      const result = await client.cancelReminder(companionId, id);
      if (!result.deleted) throw new Error("提醒取消失败。");
      resource.setData(current => current && { ...current, items: current.items.filter(item => item.id !== id) });
      setNotice("提醒已取消");
      remindersChanged(companionId);
    } catch (failure) {
      if (failure instanceof ApiProblemError && failure.status === 404) {
        resource.retry();
        remindersChanged(companionId);
        setNotice("这条提醒的状态已更新");
      } else setNotice(safeClientMessage(failure).title);
    } finally {
      setConfirmId(undefined);
      pending.current = false;
      setBusy(false);
    }
  }

  if (!items) return resource.error
    ? <GlassEmptyState icon="cloud-offline-outline" title={resource.error} actionLabel="重试" onAction={resource.retry} compact />
    : <DewdropLoader size="sm" accessibilityLabel="正在读取提醒" />;

  return <>
    {items.length ? <GlassSettingsGroup>{items.map(item => (
      <View key={item.id} style={styles.row}>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: ui.ink }]}>{item.note}</Text>
          <Text style={{ color: ui.muted }}>{formatReminderTime(item.dueAt) ?? "提醒时间暂不可显示"}</Text>
        </View>
        <CommunityButton label="取消提醒" accessibilityLabel={`取消提醒：${item.note}`} disabled={busy} onPress={() => setConfirmId(item.id)} />
      </View>
    ))}</GlassSettingsGroup> : <GlassEmptyState icon="alarm-outline" title="还没有提醒事项"
      subtitle="试着在私聊里说「明早 8 点提醒我带伞」。设好后，提醒会出现在这里。" style={styles.empty} />}
    <GlassConfirmSheet visible={!!confirmId} title="取消这条提醒？" message="取消后，这条提醒将不会发送。"
      confirmLabel="取消提醒" cancelLabel="保留提醒" danger busy={busy}
      onClose={() => setConfirmId(undefined)} onConfirm={() => void cancel()} />
    <TopGlassToast message={notice || undefined} onHide={() => setNotice("")} />
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", padding: SPACING.gridGap, gap: SPACING.gridGap },
  copy: { flex: 1, gap: 4 },
  title: { fontSize: 15, fontWeight: "600" },
  empty: { flexGrow: 1 },
});
