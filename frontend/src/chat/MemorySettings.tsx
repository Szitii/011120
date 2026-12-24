import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MemoryList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassHeaderAction, GlassSettingsGroup } from "../components/GlassSettingsGroup";
import { TopGlassToast } from "../components/TopGlassToast";
import { WellTextInput } from "../components/NeumorphicWell";
import { useCommandKeys } from "../state/useCommandKeys";
import { CHROME, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { ownerWordNote } from "../onboarding/import-card";
import type { ChatClient } from "./client";
import { knowledgeCapacity, MEMORY_LIMIT, MEMORY_TEXT_LIMIT, memoryInput } from "./settings-details";
import { SettingsEditPage } from "./SettingsEditPage";
import { useSettingsResource, type SettingsResource } from "./useSettingsResource";
import { SubPageHeader } from "../components/SubPageHeader";

const SOURCE_LABELS = { IMPORT: "导入时带来的", OWNER: "手动添加", AUTO: "自动记录" };

export function MemorySettings({ client, companionId, resource }: {
  client: ChatClient; companionId: string; resource: SettingsResource<MemoryList>;
}) {
  const { ui } = useSkin();
  const [confirmId, setConfirmId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const items = resource.data?.items;

  async function remove() {
    const id = confirmId;
    if (!id || !client.deleteMemory || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await client.deleteMemory(companionId, id);
      resource.setData(current => current && { items: current.items.filter(item => item.id !== id) });
      setConfirmId(undefined);
    } catch (error) {
      setConfirmId(undefined);
      setNotice(safeClientMessage(error).title);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!items) return resource.error
    ? <GlassEmptyState icon="cloud-offline-outline" title={resource.error} actionLabel="重试" onAction={resource.retry} compact />
    : <DewdropLoader size="sm" accessibilityLabel="正在读取记忆" />;
  if (!items.length) return <GlassEmptyState icon="albums-outline" title="还没有长期记忆"
    subtitle="可以从一句小事开始，比如「我喝咖啡不加糖」。" style={styles.empty} />;
  const wordNote = ownerWordNote(items.map(item => item.body));
  return <>
    {wordNote && <Text style={{ color: ui.muted }}>{wordNote}</Text>}
    <GlassSettingsGroup title={knowledgeCapacity("memory", items.length)}>
      {items.map(item => <View key={item.id} style={styles.entry}>
        <Text selectable style={{ color: ui.ink, lineHeight: 20 }}>{item.body}</Text>
        <View style={styles.footer}>
          <Text style={{ color: ui.muted, flexShrink: 1 }}>{SOURCE_LABELS[item.source] ?? "长期记忆"}</Text>
          {client.deleteMemory && <CommunityButton label="删除" disabled={busy} onPress={() => setConfirmId(item.id)} />}
        </View>
      </View>)}
    </GlassSettingsGroup>
    <GlassConfirmSheet visible={!!confirmId} title="删除这条记忆？" message="删除后，TA 不再记得这一条；TA 对更早聊天的小结也会一起清掉，以后聊天时重新写。"
      danger busy={busy} confirmLabel="删除" onClose={() => setConfirmId(undefined)} onConfirm={() => void remove()} />
    <TopGlassToast message={notice || undefined} onHide={() => setNotice("")} />
  </>;
}

export function HomeMemorySettings({ client, companionId }: { client: ChatClient; companionId: string }) {
  const resource = useSettingsResource(companionId, client.listMemories);
  const [edit, setEdit] = useState(false);
  return <>
    <KeyboardSafeFormView contentContainerStyle={styles.homeContent}
      header={<SubPageHeader title="长期记忆" right={resource.data && client.addMemory && <GlassHeaderAction label="新增长期记忆" icon="add"
        disabled={resource.data.items.length >= MEMORY_LIMIT} onPress={() => setEdit(true)} />} />}>
      <MemorySettings client={client} companionId={companionId} resource={resource} />
    </KeyboardSafeFormView>
    {edit && <MemoryEditor client={client} companionId={companionId} resource={resource} onClose={() => setEdit(false)} />}
  </>;
}

export function MemoryEditor({ client, companionId, resource, onClose }: {
  client: ChatClient; companionId: string; resource: SettingsResource<MemoryList>; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [draft, setDraft] = useState("");
  const keys = useCommandKeys();
  const count = Array.from(draft.trim()).length;
  const value = memoryInput(draft, resource.data?.items.length ?? 0);
  const addMemory = client.addMemory;
  return <SettingsEditPage title="新增长期记忆"
    errorMessage={error => error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE"
      ? "记忆有更新或已满。请先复制这段话，再返回查看。" : safeClientMessage(error).title}
    onClose={onClose} onSave={value && addMemory ? async () => {
    const item = await addMemory(companionId, value, keys.forRequest("memory", value));
    keys.complete("memory");
    resource.setData(current => ({ items: [item, ...(current?.items ?? []).filter(previous => previous.id !== item.id)] }));
  } : undefined}>
    {busy => <>
      <Text style={{ color: ui.muted }}>写下希望家机以后还记得的事。</Text>
      <WellTextInput accessibilityLabel="记忆正文" placeholder="例如，我家那只橘猫叫年糕。" placeholderTextColor={ui.placeholder}
        value={draft} onChangeText={setDraft} editable={!busy} multiline scrollEnabled
        style={[styles.input, { color: ui.ink }]} />
      <Text style={{ alignSelf: "flex-end", color: count > MEMORY_TEXT_LIMIT ? ui.danger : ui.muted }}>{count} / {MEMORY_TEXT_LIMIT}</Text>
    </>}
  </SettingsEditPage>;
}

const styles = StyleSheet.create({
  empty: { flexGrow: 1 },
  entry: { padding: SPACING.gridGap, gap: SPACING.concentricPadding },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  homeContent: { paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.sectionGap },
  input: { height: 152, padding: SPACING.gridGap, textAlignVertical: "top", fontSize: 15, lineHeight: 22 },
});
