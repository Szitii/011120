import type { ReactNode } from "react";
import { Text, View } from "react-native";
import type { ChatModelList, ChatSettings } from "../../../contracts/chat";
import { GlassSettingsGroup as Group, GlassSettingsRow as SettingsRow } from "../components/GlassSettingsGroup";
import { CommunityButton } from "../components/kit";
import { useThemedStyles } from "../theme/SkinProvider";
import type { ChatSettingsPatch } from "./chat-settings-update";
import { SETTINGS_PAGES, type SettingsPage } from "./settings-pages";
import { createSettingsStyles } from "./settings-styles";

const ACTIVITY = [["QUIET", "安静"], ["NORMAL", "适中"], ["ACTIVE", "活跃"]] as const;
const INTERACTION = [["NONE", "不互动"], ["RARE", "偶尔"], ["NORMAL", "适中"], ["LIVELY", "热络"]] as const;
const TIER = { ECONOMY: "回复更轻快，适合日常短聊", STANDARD: "兼顾回复速度与内容细节", PREMIUM: "适合需要更多细节的长对话" };

/** Which model answers, how it behaves among others, and the ways to the pages few people need. */
export function AdvancedSettings({ settings, saving, onSave, pendingView, models, modelError, connection, local, showSecret, showRules, showAgent, showGroups, onOpen }: {
  /** Undefined until they are read: `pendingView` stands in. */
  settings?: ChatSettings;
  saving: boolean;
  onSave: (patch: ChatSettingsPatch) => void;
  pendingView: ReactNode;
  models?: ChatModelList;
  modelError: boolean;
  /** How it is connected now; undefined where that cannot be changed. */
  connection?: string;
  /** Private chat goes to an agent on the user's own computer. */
  local: boolean;
  showSecret: boolean;
  showRules: boolean;
  showAgent: boolean;
  showGroups: boolean;
  onOpen: (page: SettingsPage) => void;
}) {
  const s = useThemedStyles(createSettingsStyles);
  const usableModels = (models?.items ?? []).filter(item => item.available);
  return <>
    <Group title="模型与连接">
      {connection !== undefined && <SettingsRow kind="link" label={SETTINGS_PAGES.connection} detail={connection}
        subtitle={local ? "原连接用于其余对话场景" : "选择平台托管、自带 API 或外部 HTTPS"} onPress={() => onOpen("connection")} />}
      {settings ? <SettingsRow kind="choice" label="使用默认模型" subtitle="由平台为日常聊天选择模型"
        disabled={saving} selected={settings.model === null} onPress={() => onSave({ model: null })} /> : pendingView}
      {settings && usableModels.map(item => <SettingsRow kind="choice" key={item.id} label={item.name} subtitle={TIER[item.tier]} disabled={saving}
        selected={settings.model === item.id} onPress={() => onSave({ model: item.id })} />)}
      {modelError && <View style={s.padded}><Text style={s.meta}>暂时无法读取模型列表。</Text></View>}
      {!modelError && models && settings?.model && !usableModels.some(item => item.id === settings.model)
        && <View style={s.padded}><Text style={s.meta}>当前所选模型暂不可用，原设置仍会保留。</Text></View>}
      {!modelError && models && !models.defaultModel
        && <View style={s.padded}><Text style={s.meta}>平台默认模型暂不可用。</Text></View>}
    </Group>
    <Group title="高级功能与连接">
      {showSecret &&
        <SettingsRow kind="link" label={SETTINGS_PAGES.secret} subtitle="设置你和家机之间的暗号" onPress={() => onOpen("secret")} />}
      {showRules && <SettingsRow kind="link" label={SETTINGS_PAGES.rules} subtitle="按规则替换或删掉回复里的文字" onPress={() => onOpen("rules")} />}
      {showAgent &&
        <SettingsRow kind="link" label={SETTINGS_PAGES.agent} subtitle="连接外部助手并决定它能做什么" onPress={() => onOpen("agent")} />}
      {settings && showGroups && <View style={s.padded}>
        <Text style={s.sectionTitle}>群聊活跃度</Text>
        <View style={s.options}>{ACTIVITY.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
          selected={settings.groupActivity === value} onPress={() => onSave({ groupActivity: value })} />)}</View>
        <Text style={s.sectionTitle}>家机互动倾向</Text>
        <View style={s.options}>{INTERACTION.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
          selected={settings.companionInteraction === value} onPress={() => onSave({ companionInteraction: value })} />)}</View>
      </View>}
    </Group>
  </>;
}
