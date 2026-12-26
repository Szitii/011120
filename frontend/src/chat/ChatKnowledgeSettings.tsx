import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { CompanionSkills, OwnSkill, WorldEntry, WorldEntryList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { TopGlassToast } from "../components/TopGlassToast";
import { WellTextInput } from "../components/NeumorphicWell";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { ownerWordNote } from "../onboarding/import-card";
import type { ChatClient } from "./client";
import { knowledgeCapacity, OWN_SKILL_LIMIT, skillLimitMessage, skillSummary, WORLD_TEXT_LIMIT, worldEntryInput, worldTriggers } from "./settings-details";
import { SettingsEditPage } from "./SettingsEditPage";
import type { SettingsResource } from "./useSettingsResource";

type Common = {
  client: ChatClient; companionId: string;
  world: SettingsResource<WorldEntryList>; skills: SettingsResource<CompanionSkills>;
};

export type KnowledgeEdit =
  | { kind: "world"; entry?: WorldEntry }
  | { kind: "skills"; entry?: OwnSkill };

const refusedState = (error: unknown) => error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE";

const replace = <T extends { id: string }>(items: T[], saved: T) =>
  items.some(item => item.id === saved.id) ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved];

export function ChatKnowledgeSettings({ client, companionId, world, skills, kind, onEdit, onOpenSkillHall }: Common & {
  kind: KnowledgeEdit["kind"]; onEdit: (edit: KnowledgeEdit) => void; onOpenSkillHall?: (id: string) => void;
}) {
  const { ui } = useSkin();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<KnowledgeEdit>();
  const pending = useRef(false);
  const isWorld = kind === "world";
  const resource = isWorld ? world : skills;

  async function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try { await operation(); }
    catch (error) { setNotice(!isWorld && refusedState(error) ? skillLimitMessage(skills.data) : safeClientMessage(error).title); }
    finally { pending.current = false; setBusy(false); }
  }

  function deleteEntry() {
    const id = confirm?.entry?.id;
    if (!id) return;
    void run(async () => {
      if (confirm.kind === "world" && client.deleteWorldEntry) {
        await client.deleteWorldEntry(companionId, id);
        world.setData(current => current && { ...current, items: current.items.filter(entry => entry.id !== id) });
      } else if (client.deleteOwnSkill) {
        await client.deleteOwnSkill(companionId, id);
        skills.setData(current => current && { ...current, own: current.own.filter(entry => entry.id !== id) });
      }
    }).finally(() => setConfirm(undefined));
  }

  if (!resource.data) return resource.error
    ? <GlassEmptyState icon="cloud-offline-outline" title={resource.error} actionLabel="重试" onAction={resource.retry} compact />
    : <DewdropLoader size="sm" accessibilityLabel={isWorld ? "正在读取世界书" : "正在读取技能"} />;

  const worldItems = world.data?.items ?? [];
  const catalog = skills.data;
  if (isWorld && !worldItems.length) return <GlassEmptyState icon="book-outline" title="世界书还是空的"
    subtitle="可以写下朋友的昵称、宠物的名字，或只有你们懂的玩笑。聊到关键词时，家机可以参考这些内容。" style={styles.empty} />;
  const tally = skillSummary(catalog);
  const wordNote = ownerWordNote(worldItems.map(entry => entry.body));
  const text = { color: ui.ink };
  const muted = { color: ui.muted, lineHeight: 19 };

  return <View style={styles.stack}>
    {isWorld && <Text style={muted}>{knowledgeCapacity("world", worldItems.length)}</Text>}
    {wordNote && <Text style={muted}>{wordNote}</Text>}
    {isWorld ? worldItems.map(entry => (
      <GlassSettingsGroup key={entry.id}>
        <View style={styles.entry}>
          <Pressable accessibilityRole="button" accessibilityLabel={`编辑世界书：${entry.keys.join("、")}`}
            disabled={busy} onPress={() => onEdit({ kind: "world", entry })} style={styles.copy}>
            <View style={styles.chips}>{entry.keys.map((key, index) =>
              <Text key={`${index}:${key}`} numberOfLines={1} style={[styles.chip, { color: ui.accentInk, backgroundColor: ui.accentWash }]}>{key}</Text>)}</View>
            <Text style={muted} numberOfLines={2}>{entry.body}</Text>
          </Pressable>
          <View style={styles.row}>
            <ElasticSwitch value={entry.enabled} disabled={busy || !client.saveWorldEntry} accessibilityLabel={`启用条目：${entry.keys.join("、")}`}
              onValueChange={enabled => void run(async () => {
                const saved = await client.saveWorldEntry!(companionId, { keys: entry.keys, body: entry.body, enabled }, entry.id);
                world.setData(current => current && { ...current, items: replace(current.items, saved) });
              })} />
            <CommunityButton label="删除" disabled={busy} onPress={() => setConfirm({ kind: "world", entry })} />
          </View>
        </View>
      </GlassSettingsGroup>
    )) : catalog && <>
      <GlassSettingsGroup title={tally && `已开启 ${tally.enabled} / ${tally.max}`}>
        {[
          ...catalog.official.map(skill => <GlassSettingsRow kind="content" key={skill.id} label={skill.title} subtitle={skill.summary}>
            <ElasticSwitch value={skill.enabled} disabled={busy} accessibilityLabel={skill.title}
              onValueChange={enabled => void run(async () => skills.setData(await client.toggleOfficialSkill!(companionId, skill.id, enabled)))} />
          </GlassSettingsRow>),
          ...(catalog.shared ?? []).map(skill => <GlassSettingsRow kind="content" key={`shared:${skill.id}`} label={skill.title} subtitle="技能广场">
            <CommunityButton label="停用" disabled={busy} onPress={() => void run(async () =>
              skills.setData(await client.toggleOfficialSkill!(companionId, skill.id, false)))} />
          </GlassSettingsRow>),
          ...catalog.own.map(entry => <View key={`own:${entry.id}`} style={styles.entry}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => onEdit({ kind: "skills", entry })} style={styles.copy}>
              <Text style={text}>{entry.title}</Text>
              <Text numberOfLines={2} style={muted}>{entry.body}</Text>
            </Pressable>
            <View style={styles.row}>
              <ElasticSwitch value={entry.enabled} disabled={busy} accessibilityLabel={entry.title}
                onValueChange={enabled => void run(async () => {
                  const saved = await client.saveOwnSkill!(companionId, { title: entry.title, body: entry.body, enabled }, entry.id);
                  skills.setData(current => current && { ...current, own: replace(current.own, saved) });
                })} />
              {onOpenSkillHall && <CommunityButton label="投稿" onPress={() => onOpenSkillHall(entry.id)} disabled={busy} />}
              <CommunityButton label="删除" disabled={busy} onPress={() => setConfirm({ kind: "skills", entry })} />
            </View>
          </View>),
        ]}
      </GlassSettingsGroup>
      <CommunityButton label="新增自定义技能" disabled={busy || catalog.own.length >= OWN_SKILL_LIMIT} onPress={() => onEdit({ kind: "skills" })} />
    </>}
    {busy && !confirm && <DewdropLoader size="sm" />}
    <GlassConfirmSheet visible={!!confirm} title={isWorld ? "删除这条世界书？" : "删除这项自定义技能？"}
      message="删除后无法恢复。" danger busy={busy} confirmLabel="删除" onClose={() => setConfirm(undefined)} onConfirm={deleteEntry} />
    <TopGlassToast message={notice || undefined} onHide={() => setNotice("")} />
  </View>;
}

export function KnowledgeEditor({ client, companionId, world, skills, edit, onClose }: Common & {
  edit: KnowledgeEdit; onClose: () => void;
}) {
  const { ui } = useSkin();
  const isWorld = edit.kind === "world";
  const [label, setLabel] = useState(edit.kind === "world" ? edit.entry?.keys.join("\n") ?? "" : edit.entry?.title ?? "");
  const [body, setBody] = useState(edit.entry?.body ?? "");
  // A new skill cannot be on when there is no place left, and would then not be saved at all.
  const [enabled, setEnabled] = useState(() => {
    const tally = edit.kind === "skills" ? skillSummary(skills.data) : undefined;
    return edit.entry?.enabled ?? !(tally && tally.enabled >= tally.max);
  });
  const bodyCount = Array.from(body.trim()).length;
  const max = isWorld ? WORLD_TEXT_LIMIT : 600;
  const kept = edit.kind === "world" ? edit.entry?.keys : undefined;
  const input = isWorld ? worldEntryInput(label, body, enabled, kept) : undefined;
  const ownTitle = label.trim();
  const valid = isWorld ? !!input : ownTitle.length > 0 && Array.from(ownTitle).length <= 20 && !/[\r\n]/.test(ownTitle)
    && bodyCount > 0 && bodyCount <= max;
  async function save() {
    if (input && client.saveWorldEntry) {
      const entry = await client.saveWorldEntry(companionId, input, edit.entry?.id);
      world.setData(current => ({ items: replace(current?.items ?? [], entry) }));
    } else if (edit.kind === "skills" && client.saveOwnSkill) {
      const entry = await client.saveOwnSkill(companionId, { title: ownTitle, body: body.trim(), enabled }, edit.entry?.id);
      skills.setData(current => current && { ...current, own: replace(current.own, entry) });
    }
  }
  return <SettingsEditPage title={`${edit.entry ? "编辑" : "新增"}${isWorld ? "世界书条目" : "自定义技能"}`}
    onClose={onClose} onSave={valid ? save : undefined}
    errorMessage={error => {
      if (refusedState(error)) return isWorld ? "世界书可能已变化或已满。请先复制输入内容，再返回检查条目。" : skillLimitMessage(skills.data, !edit.entry);
      if (error instanceof ApiProblemError && error.status === 422) {
        const field = error.field === "body" ? "正文" : isWorld ? "触发词" : "技能名称";
        const reasons: Record<string, string> = { CREDENTIAL: "看起来含有密码或密钥", PRIVATE_DATA: "看起来含有邮箱或电话",
          INSTRUCTION: "含有不能作为设定保存的指令", LINK: "含有链接" };
        return `${field}${reasons[error.reason ?? ""] ?? "未通过检查"}，请修改后重试。`;
      }
      return safeClientMessage(error).title;
    }}>
    {busy => <>
      <Text style={{ color: ui.muted }}>{isWorld ? "触发词用逗号、顿号、分号或换行隔开，最多 8 个，每个最多 40 字" : "技能名称，最多 20 字"}</Text>
      <WellTextInput accessibilityLabel={isWorld ? "触发词" : "技能名称"} value={label} onChangeText={setLabel}
        editable={!busy} multiline={isWorld} scrollEnabled={isWorld} style={[styles.input, isWorld && styles.triggerInput, { color: ui.ink }]} />
      {isWorld && !!label.trim() && !worldTriggers(label, kept) &&
        <Text style={{ color: ui.danger }}>请检查触发词的个数、长度和特殊字符。</Text>}
      <Text style={{ color: ui.muted }}>正文</Text>
      <WellTextInput accessibilityLabel={isWorld ? "世界书正文" : "技能正文"} value={body} onChangeText={setBody}
        editable={!busy} multiline scrollEnabled style={[styles.input, styles.body, { color: ui.ink }]} />
      <Text style={{ color: bodyCount > max ? ui.danger : ui.muted, alignSelf: "flex-end" }}>{bodyCount} / {max}</Text>
      <GlassSettingsGroup><GlassSettingsRow kind="content" label="启用">
        <ElasticSwitch accessibilityLabel="启用条目" value={enabled} onValueChange={setEnabled} disabled={busy} />
      </GlassSettingsRow></GlassSettingsGroup>
    </>}
  </SettingsEditPage>;
}

const styles = StyleSheet.create({
  stack: { gap: SPACING.gridGap },
  empty: { flexGrow: 1 },
  entry: { padding: SPACING.gridGap, gap: SPACING.concentricPadding },
  copy: { gap: 4, paddingVertical: SPACING.concentricPadding },
  row: { flexDirection: "row", alignItems: "center", gap: SPACING.gridGap },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
  chip: { maxWidth: "100%", borderRadius: RADIUS.pill, paddingVertical: 3, paddingHorizontal: SPACING.concentricPadding, fontSize: 12 },
  input: { minHeight: 44, padding: SPACING.gridGap, fontSize: 15, textAlignVertical: "top" },
  triggerInput: { height: 88 },
  body: { height: 152, lineHeight: 22 },
});
