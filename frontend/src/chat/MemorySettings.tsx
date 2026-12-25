import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable } from "../components/TouchTarget";
import type { CompanionMemory, MemoryList } from "../../../contracts/chat";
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

/** One memory in the editor, or a new one. */
export type MemoryEdit = { kind: "memory"; entry?: CompanionMemory };

export function MemorySettings({ client, companionId, resource, onEdit }: {
  client: ChatClient; companionId: string; resource: SettingsResource<MemoryList>;
  /** Left out for a server before 0.11.0, which cannot change one. */
  onEdit?: (edit: MemoryEdit) => void;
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
        {onEdit ? <Pressable accessibilityRole="button" accessibilityLabel={`编辑记忆：${item.body}`} disabled={busy}
          onPress={() => onEdit({ kind: "memory", entry: item })} style={({ pressed }) => [styles.words, pressed && styles.pressed]}>
          <Text style={{ flex: 1, color: ui.ink, lineHeight: 20 }}>{item.body}</Text>
          <Ionicons name="create-outline" size={16} color={ui.secondaryIcon} />
        </Pressable> : <Text selectable style={{ color: ui.ink, lineHeight: 20 }}>{item.body}</Text>}
        <View style={styles.footer}>
          <Text style={{ color: ui.muted, flexShrink: 1 }}>{SOURCE_LABELS[item.source] ?? "长期记忆"}</Text>
          {client.deleteMemory && <CommunityButton label="删除" disabled={busy} onPress={() => setConfirmId(item.id)} />}
        </View>
      </View>)}
    </GlassSettingsGroup>
    <GlassConfirmSheet visible={!!confirmId} title="删除这条记忆？" message="删除后，TA 不再记得这一条；TA 对更早聊天的小结也会一起清掉，不会补回来，以后只从新的聊天接着写。"
      danger busy={busy} confirmLabel="删除" onClose={() => setConfirmId(undefined)} onConfirm={() => void remove()} />
    <TopGlassToast message={notice || undefined} onHide={() => setNotice("")} />
  </>;
}

export function HomeMemorySettings({ client, companionId, editable }: { client: ChatClient; companionId: string; editable: boolean }) {
  const resource = useSettingsResource(companionId, client.listMemories);
  const [edit, setEdit] = useState<MemoryEdit>();
  return <>
    <KeyboardSafeFormView contentContainerStyle={styles.homeContent}
      header={<SubPageHeader title="长期记忆" right={resource.data && client.addMemory && <GlassHeaderAction label="新增长期记忆" icon="add"
        disabled={resource.data.items.length >= MEMORY_LIMIT} onPress={() => setEdit({ kind: "memory" })} />} />}>
      <MemorySettings client={client} companionId={companionId} resource={resource} onEdit={editable ? setEdit : undefined} />
    </KeyboardSafeFormView>
    {edit && <MemoryEditor client={client} companionId={companionId} resource={resource} entry={edit.entry} onClose={() => setEdit(undefined)} />}
  </>;
}

export function MemoryEditor({ client, companionId, resource, entry, onClose }: {
  client: ChatClient; companionId: string; resource: SettingsResource<MemoryList>; entry?: CompanionMemory; onClose: () => void;
}) {
  const { ui } = useSkin();
  const [draft, setDraft] = useState(entry?.body ?? "");
  const keys = useCommandKeys();
  const count = Array.from(draft.trim()).length;
  const value = memoryInput(draft, resource.data?.items.length ?? 0, entry?.body);
  const { addMemory, updateMemory } = client;
  async function save() {
    if (!value) return;
    if (entry) {
      const item = await updateMemory!(companionId, entry.id, value);
      resource.setData(current => current && { items: current.items.map(previous => previous.id === item.id ? item : previous) });
      return;
    }
    const item = await addMemory!(companionId, value, keys.forRequest("memory", value));
    keys.complete("memory");
    resource.setData(current => ({ items: [item, ...(current?.items ?? []).filter(previous => previous.id !== item.id)] }));
  }
  return <SettingsEditPage title={entry ? "编辑长期记忆" : "新增长期记忆"}
    errorMessage={error => {
      if (entry && error instanceof ApiProblemError && error.status === 404) {
        // Tidied away by the Companion, or deleted on another phone.
        resource.retry();
        return "这条记忆已经不在了。想留下这段话，可以先复制，再新增一条。";
      }
      return !entry && error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE"
        ? "记忆有更新或已满。请先复制这段话，再返回查看。" : safeClientMessage(error).title;
    }}
    onClose={onClose} onSave={value && (entry ? updateMemory : addMemory) ? save : undefined}>
    {busy => <>
      <Text style={{ color: ui.muted }}>{entry ? "改过以后，TA 自己整理记忆时不会再换掉这一条。" : "写下希望家机以后还记得的事。"}</Text>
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
  words: { flexDirection: "row", alignItems: "flex-start", gap: SPACING.concentricPadding },
  pressed: { opacity: 0.72 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  homeContent: { paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.sectionGap },
  input: { height: 152, padding: SPACING.gridGap, textAlignVertical: "top", fontSize: 15, lineHeight: 22 },
});
