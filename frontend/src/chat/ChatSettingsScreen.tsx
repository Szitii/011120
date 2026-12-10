import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from "react";
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ChatModelList, ChatSettings, CompanionConnection, ReplyRule, VoiceList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { AgentKeySettings } from "./AgentKeySettings";
import { CompanionSecretSettings } from "./CompanionSecretSettings";
import { BadgeWallSettings } from "../community/BadgeWall";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { PressableScale } from "../components/PressableScale";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import type { OwnerCompanionSummary } from "../contracts";
import { useChatPreferences } from "../messages/chat-preferences";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { BUBBLE_SKINS, CHAT_BACKGROUNDS, loadChatTheme, saveChatTheme, type ChatThemePreference } from "../theme/chatThemes";
import { ChatKnowledgeSettings } from "./ChatKnowledgeSettings";
import { ReplyRulesSettings, replyRuleError } from "./ReplyRulesSettings";
import { ConnectionSettings } from "./ConnectionSettings";
import { MemorySettings } from "./MemorySettings";
import { ReminderSettings } from "./ReminderSettings";
import { PersonaSettings } from "./PersonaSettings";
import { VoicePicker } from "./VoicePicker";
import { preferredTitle, settingsPatchConfirmed, settingsPayload, type ChatSettingsPatch } from "./chat-settings-update";
import type { ChatClient } from "./client";

const ACTIVITY = [["QUIET", "安静"], ["NORMAL", "适中"], ["ACTIVE", "活跃"]] as const;
const INTERACTION = [["NONE", "不互动"], ["RARE", "偶尔"], ["NORMAL", "适中"], ["LIVELY", "热络"]] as const;
const FREQUENCY = [["OFF", "关"], ["SOMETIMES", "偶尔"], ["OFTEN", "经常"]] as const;
const TIER = { ECONOMY: "经济", STANDARD: "均衡", PREMIUM: "高级" };

const PAGES = {
  appearance: "气泡皮肤与聊天背景",
  title: "TA 怎么称呼你",
  persona: "家机说明（人设）",
  proactive: "主动找你",
  memory: "记忆管理",
  world: "世界书",
  skills: "技能",
  reminders: "待提醒",
  voice: "家机声音",
  advanced: "高级与开发者选项",
} as const;
type SettingsPage = keyof typeof PAGES;

export function ChatSettingsScreen({
  client, companionId, companions = [], connectionKind, connectionsEnabled, groupSendEnabled, companionReachEnabled,
  featureLoadNotice, retryFeatures, onAvailabilityChanged, onBack, chatId, ownerId, onDeleteCompanion,
  onConversationDeleted, onOpenSkillHall, onOpenHistory, focusPersona = false, focusConnection,
}: {
  client: ChatClient;
  companionId?: string;
  companions?: OwnerCompanionSummary[];
  chatId?: string;
  ownerId?: string;
  connectionKind?: "key" | "external";
  connectionsEnabled: boolean;
  groupSendEnabled: boolean;
  companionReachEnabled: boolean;
  featureLoadNotice?: string;
  retryFeatures?: () => void;
  onAvailabilityChanged: () => void;
  onBack?: () => void;
  onDeleteCompanion?: () => Promise<void>;
  onConversationDeleted?: () => void;
  onOpenSkillHall?: (skillId?: string) => void;
  onOpenHistory?: () => void;
  focusPersona?: boolean;
  focusConnection?: boolean;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const initialPage = focusPersona ? "persona" : focusConnection || connectionKind ? "advanced" : undefined;
  const [page, setPage] = useState<SettingsPage | undefined>(initialPage);
  const [connectionMode, setConnectionMode] = useState(connectionKind);
  const [connection, setConnection] = useState<CompanionConnection>();
  const [form, setForm] = useState<ChatSettings>();
  const saved = useRef<ChatSettings | undefined>(undefined);
  const [titleDraft, setTitleDraft] = useState("");
  const [rulesDraft, setRulesDraft] = useState<ReplyRule[]>();
  const flushPersona = useRef<(() => Promise<boolean>) | undefined>(undefined);
  const [voices, setVoices] = useState<VoiceList>();
  const [models, setModels] = useState<ChatModelList>();
  const [modelError, setModelError] = useState(false);
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [themePref, setThemePref] = useState<ChatThemePreference>();
  const [themeBusy, setThemeBusy] = useState(false);
  const themePending = useRef(false);
  const pending = useRef(false);
  const scope = useRef(0);
  const preferences = useChatPreferences(chatId ? ownerId : undefined);
  const [deleteTarget, setDeleteTarget] = useState<"conversation" | "companion">();
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const worldSupported = !!(client.listWorldEntries && client.saveWorldEntry && client.deleteWorldEntry);
  const skillsSupported = !!(client.listSkills && client.toggleOfficialSkill && client.saveOwnSkill && client.deleteOwnSkill);
  const ownerCompanion = companions.some(item => item.companionId === companionId);
  const clearToast = useCallback(() => setToast(""), []);
  const applySettings = useCallback((next: ChatSettings) => {
    saved.current = next;
    setForm(next);
    setRulesDraft(next.replyRules);
    setTitleDraft(next.preferredUserTitle ?? "");
  }, []);

  useEffect(() => {
    const generation = ++scope.current;
    setSaving(false);
    setThemeBusy(false);
    if (companionId) {
      setNotice("");
      void client.getChatSettings(companionId).then(next => {
        if (generation === scope.current) applySettings(next);
      }).catch(failure => { if (generation === scope.current) setNotice(safeClientMessage(failure).title); });
      void client.listVoices?.().then(next => {
        if (generation === scope.current) setVoices(next);
      }).catch(() => { if (generation === scope.current) setVoices({ available: false, input: false, items: [] }); });
      if (client.getConnection) void client.getConnection(companionId).then(next => {
        if (generation === scope.current) setConnection(next);
      }).catch(() => undefined);
    }
    if (chatId && ownerId) void loadChatTheme(ownerId, chatId).then(next => {
      if (generation === scope.current) setThemePref(next);
    });
    return () => { scope.current++; pending.current = false; themePending.current = false; };
  }, [applySettings, chatId, client, companionId, ownerId, reload]);

  useEffect(() => {
    if (page !== "advanced" || !client.listModels) return;
    let active = true;
    setModelError(false);
    void client.listModels().then(value => { if (active) setModels(value); })
      .catch(() => { if (active) setModelError(true); });
    return () => { active = false; };
  }, [client, page]);

  async function save(patch: ChatSettingsPatch) {
    const previous = saved.current;
    if (!companionId || !previous || pending.current || settingsPatchConfirmed(patch, previous)) return;
    const generation = scope.current;
    pending.current = true;
    setSaving(true);
    setForm({ ...previous, ...patch });
    try {
      const result = await client.updateChatSettings(companionId, settingsPayload(previous, patch));
      if (generation !== scope.current) return;
      saved.current = result;
      setForm(result);
      if ("replyRules" in patch) setRulesDraft(result.replyRules);
      if ("preferredUserTitle" in patch) setTitleDraft(result.preferredUserTitle ?? "");
      if (!settingsPatchConfirmed(patch, result)) setToast("服务端未确认更改，请重试。");
    } catch (failure) {
      if (generation !== scope.current) return;
      setForm(previous);
      if ("preferredUserTitle" in patch) setTitleDraft(previous.preferredUserTitle ?? "");
      if ("replyRules" in patch) setRulesDraft(previous.replyRules);
      if (failure instanceof ApiProblemError && failure.status === 409) {
        try {
          const latest = await client.getChatSettings(companionId);
          if (generation === scope.current) {
            applySettings(latest);
            setToast("设置已在别处更新，请按最新设置重试。");
          }
        } catch {
          if (generation === scope.current) setToast("暂时无法同步最新设置，请稍后重试。");
        }
      } else setToast(`保存失败。${safeClientMessage(failure).title}`);
    } finally {
      if (generation === scope.current) {
        pending.current = false;
        setSaving(false);
      }
    }
  }

  async function updateTheme(patch: Partial<ChatThemePreference>) {
    if (!themePref || !chatId || !ownerId || themePending.current) return;
    const generation = scope.current;
    const previous = themePref;
    const next = { ...previous, ...patch };
    if (next.background === previous.background && next.bubbleSkin === previous.bubbleSkin) return;
    themePending.current = true;
    setThemeBusy(true);
    setThemePref(next);
    try {
      await saveChatTheme(ownerId, chatId, next);
    } catch {
      if (generation === scope.current) {
        setThemePref(previous);
        setToast("外观设置未保存，请重试。");
      }
    } finally {
      if (generation === scope.current) {
        themePending.current = false;
        setThemeBusy(false);
      }
    }
  }

  function updatePreference(key: "pinned" | "muted", value: boolean) {
    if (chatId) void preferences.update(chatId, { [key]: value })
      .catch(() => setToast("会话设置未保存，请重试。"));
  }

  function updateRules(rules: ReplyRule[], commit: boolean) {
    setRulesDraft(rules);
    if (commit && rules.every(rule => !replyRuleError(rule))) void save({ replyRules: rules });
  }

  const exitRef = useRef(false);
  async function handleBack() {
    if (pending.current || themePending.current || preferences.busy || deletingRef.current || exitRef.current) return;
    exitRef.current = true;
    try {
      if (connectionMode) {
        setConnectionMode(undefined);
        return;
      }
      if (page === "title") await save({ preferredUserTitle: preferredTitle(titleDraft) });
      if (page === "persona" && flushPersona.current && !await flushPersona.current()) return;
      if (page === "advanced" && rulesDraft) {
        if (rulesDraft.every(rule => !replyRuleError(rule))) await save({ replyRules: rulesDraft });
        else setToast("未完成的正则规则尚未保存。");
      }
      Keyboard.dismiss();
      if (page && !initialPage) setPage(undefined);
      else onBack?.();
    } finally { exitRef.current = false; }
  }
  const back = useRef(handleBack);
  back.current = handleBack;
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void back.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current || pending.current) return;
    deletingRef.current = true;
    const generation = scope.current;
    setDeleting(true);
    try {
      if (deleteTarget === "conversation" && chatId && onConversationDeleted) {
        const result = await client.deleteChat(chatId);
        if (!result.deleted) throw new Error("Conversation deletion was not confirmed.");
        if (generation === scope.current) onConversationDeleted();
      } else if (deleteTarget === "companion") await onDeleteCompanion?.();
      if (generation === scope.current) setDeleteTarget(undefined);
    } catch (failure) {
      if (generation === scope.current) {
        setDeleteTarget(undefined);
        setToast(`暂时无法删除。${safeClientMessage(failure).title}`);
      }
    } finally {
      deletingRef.current = false;
      if (generation === scope.current) setDeleting(false);
    }
  }

  const pref = chatId ? preferences.prefs[chatId] : undefined;
  const voiceName = form?.voice == null ? "只打字" : voices?.items.find(item => item.id === form.voice)?.name ?? "已选音色";
  const open = (next: SettingsPage) => () => setPage(next);
  const pendingView = notice
    ? <GlassEmptyState compact icon="cloud-offline-outline" title={notice} actionLabel="重新加载" onAction={() => setReload(value => value + 1)} />
    : <DewdropLoader size="sm" label="正在读取聊天设置" />;

  function renderPage() {
    switch (page) {
      case "appearance":
        return themePref ? <Group>
          <Text style={s.sectionTitle}>气泡皮肤</Text>
          <View style={s.options}>{BUBBLE_SKINS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={themeBusy}
            selected={item.id === themePref.bubbleSkin} onPress={() => void updateTheme({ bubbleSkin: item.id })} />)}</View>
          <Text style={s.sectionTitle}>聊天背景</Text>
          <View style={s.options}>{CHAT_BACKGROUNDS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={themeBusy}
            selected={item.id === themePref.background} onPress={() => void updateTheme({ background: item.id })} />)}</View>
        </Group> : pendingView;
      case "title":
        return form ? <Group>
          <Text style={s.meta}>留空时使用你的社区名字，私聊和日记都会按此称呼你。</Text>
          <WellTextInput accessibilityLabel="TA 怎么称呼你" maxLength={40} editable={!saving} value={titleDraft}
            placeholder="填写昵称或称呼" placeholderTextColor={ui.placeholder}
            onChangeText={value => setTitleDraft(Array.from(value.replace(/[\r\n]+/g, "")).slice(0, 20).join(""))}
            onBlur={() => void save({ preferredUserTitle: preferredTitle(titleDraft) })}
            onSubmitEditing={() => void save({ preferredUserTitle: preferredTitle(titleDraft) })}
            returnKeyType="done" style={s.input} />
        </Group> : pendingView;
      case "persona":
        return companionId && <>
          <PersonaSettings client={client} companionId={companionId} isExternal={connection?.kind === "EXTERNAL"}
            initiallyExpanded saveRef={flushPersona} />
          {focusPersona && ownerId && ownerCompanion && client.companionBadges
            && <BadgeWallSettings key={JSON.stringify([ownerId, companionId])} client={client} id={companionId} />}
        </>;
      case "proactive":
        return form ? <Group>
          <Text style={s.meta}>一段时间没聊天时，TA 有时会主动发消息。夜里不会打扰。</Text>
          <View style={s.options}>{FREQUENCY.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
            selected={(form.proactive ?? "OFF") === value} onPress={() => void save({ proactive: value })} />)}</View>
        </Group> : pendingView;
      case "memory":
        return <>
          {form ? <Group title="自动记忆">
            <Text style={s.meta}>偶尔为每 50 句，经常为每 10 句。TA 自己记下的内容会出现在长期记忆中。</Text>
            <View style={s.options}>{FREQUENCY.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
              selected={(form.autoMemory ?? "SOMETIMES") === value} onPress={() => void save({ autoMemory: value })} />)}</View>
          </Group> : pendingView}
          {companionId && client.listMemories && <MemorySettings client={client} companionId={companionId} initiallyExpanded />}
        </>;
      case "world":
      case "skills":
        return companionId && <ChatKnowledgeSettings client={client} companionId={companionId} kind={page}
          onOpenSkillHall={page === "skills" ? onOpenSkillHall : undefined} initiallyExpanded />;
      case "reminders":
        return companionId && <ReminderSettings client={client} companionId={companionId} initiallyExpanded />;
      case "voice":
        return !form ? pendingView : !voices ? <DewdropLoader size="sm" label="正在读取家机声音" /> : voices.available
          ? <VoicePicker voices={voices.items} sample={client.voiceSample} saved={saved.current?.voice} selected={form.voice}
              disabled={saving} onSelect={voice => void save({ voice })} />
          : <GlassEmptyState compact icon="volume-mute-outline" title="暂时无法使用家机声音" />;
      case "advanced": {
        const usableModels = (models?.items ?? []).filter(item => item.available);
        return <>
          {companionId && client.saveConnection && <ConnectionSettings client={client} companionId={companionId} companions={companions}
            mode={connectionMode} initiallyExpanded={focusConnection} onModeChange={setConnectionMode} enabled={connectionsEnabled}
            featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures} onAvailabilityChanged={onAvailabilityChanged}
            onConnectionChange={setConnection} />}
          {!connectionMode && <>
            {form ? <>
              <Group title="聊天模型">
                <CommunityButton label="使用平台默认" disabled={saving} selected={form.model === null} onPress={() => void save({ model: null })} />
                {usableModels.map(item => <CommunityButton key={item.id} label={`${item.name} · ${TIER[item.tier]}`} disabled={saving}
                  selected={item.id === form.model} onPress={() => void save({ model: item.id })} />)}
                {modelError && <Text style={s.meta}>暂时无法读取模型列表。</Text>}
                {form.model && !usableModels.some(item => item.id === form.model)
                  && <Text style={s.meta}>当前所选模型暂不可用，原设置仍会保留。</Text>}
                {!modelError && models && !models.defaultModel && <Text style={s.meta}>平台默认模型暂不可用。</Text>}
              </Group>
              {groupSendEnabled && <Group title="群聊参与">
                <Text style={s.meta}>群聊活跃度</Text>
                <View style={s.options}>{ACTIVITY.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
                  selected={form.groupActivity === value} onPress={() => void save({ groupActivity: value })} />)}</View>
                <Text style={s.meta}>家机互动倾向</Text>
                <View style={s.options}>{INTERACTION.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
                  selected={form.companionInteraction === value} onPress={() => void save({ companionInteraction: value })} />)}</View>
              </Group>}
              {rulesDraft && <ReplyRulesSettings rules={rulesDraft} disabled={saving} onChange={updateRules} />}
            </> : pendingView}
            {ownerId && ownerCompanion && companionId && client.listAgentKeys && client.createAgentKey && client.revokeAgentKey
              && client.rotateAgentKey && client.updateAgentKey && <AgentKeySettings key={JSON.stringify([ownerId, companionId])}
                companionId={companionId} list={client.listAgentKeys} create={client.createAgentKey} revoke={client.revokeAgentKey}
                rotate={client.rotateAgentKey} update={client.updateAgentKey} />}
            {ownerId && ownerCompanion && companionId && client.companionSecret && client.saveCompanionSecret
              && <CompanionSecretSettings client={client} id={companionId} />}
          </>}
        </>;
      }
      default:
        return <>
          <Group title="聊天与外观">
            {onOpenHistory && <SettingsRow label="查找聊天记录" icon="search-outline" onPress={onOpenHistory} />}
            {chatId && ownerId && <>
              <SettingsRow label={PAGES.appearance} icon="color-palette-outline" onPress={open("appearance")} />
              <SettingsRow label="置顶会话" icon="pin-outline"><ElasticSwitch accessibilityLabel="置顶会话" value={pref?.pinned === true}
                disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("pinned", value)} /></SettingsRow>
              <SettingsRow label="消息免打扰" icon="notifications-off-outline"><ElasticSwitch accessibilityLabel="消息免打扰" value={pref?.muted === true}
                disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("muted", value)} /></SettingsRow>
              {preferences.failed && <CommunityButton label="重试读取会话设置" onPress={preferences.retry} />}
            </>}
          </Group>
          {companionId && <>
            <Group title="家机陪伴与记忆">
              <SettingsRow label={PAGES.title} icon="chatbubble-outline" detail={form?.preferredUserTitle ?? undefined} onPress={open("title")} />
              {client.getPersona && client.savePersona && <SettingsRow label={PAGES.persona} icon="person-outline" onPress={open("persona")} />}
              {companionReachEnabled && <SettingsRow label={PAGES.proactive} icon="notifications-outline"
                detail={FREQUENCY.find(([value]) => value === (form?.proactive ?? "OFF"))?.[1]} onPress={open("proactive")} />}
              <SettingsRow label={PAGES.memory} icon="albums-outline" onPress={open("memory")} />
              {worldSupported && <SettingsRow label={PAGES.world} subtitle="为家机留一份随时可查的背景资料" icon="book-outline" onPress={open("world")} />}
              {skillsSupported && <SettingsRow label={PAGES.skills} icon="grid-outline" onPress={open("skills")} />}
              {client.listReminders && client.cancelReminder && <SettingsRow label={PAGES.reminders} icon="time-outline" onPress={open("reminders")} />}
            </Group>
            {client.listVoices && <Group title="声音设置">
              <SettingsRow label={PAGES.voice} detail={form ? voiceName : undefined} icon="volume-medium-outline" onPress={open("voice")} />
            </Group>}
            <Group title="高级与开发者选项">
              <SettingsRow label="高级与开发者选项" icon="options-outline" onPress={open("advanced")} />
            </Group>
          </>}
          {(onConversationDeleted || onDeleteCompanion) && <Group title="危险区">
            {onConversationDeleted && <SettingsRow label="删除会话" danger icon="trash-outline" onPress={() => setDeleteTarget("conversation")} />}
            {onDeleteCompanion && <SettingsRow label="删除这位家机" danger icon="person-remove-outline" onPress={() => setDeleteTarget("companion")} />}
          </Group>}
        </>;
    }
  }

  const title = connectionMode === "key" ? "自带 API Key" : connectionMode === "external" ? "连接自建家机" : page ? PAGES[page] : "聊天设置";
  return <KeyboardAvoidingView style={s.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    {onBack && <SubPageHeader title={title} onBack={() => void handleBack()} />}
    <ScrollView key={page ?? "settings"} style={s.root} contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {renderPage()}
    </ScrollView>
    <GlassConfirmSheet visible={!!deleteTarget} title={deleteTarget === "conversation" ? "删除会话？" : "删除这位家机？"}
      message={deleteTarget === "conversation" ? "删除后，这段会话将从消息列表移除。"
        : "删除后，该家机的聊天、日记和记忆无法恢复，社区动态也会撤下。"}
      danger busy={deleting} confirmLabel="确认删除" onClose={() => setDeleteTarget(undefined)} onConfirm={() => void confirmDelete()} />
    <TopGlassToast message={toast || undefined} onHide={clearToast} />
  </KeyboardAvoidingView>;
}

function Group({ title, children }: PropsWithChildren<{ title?: string }>) {
  const s = useThemedStyles(createStyles);
  return <View style={s.group}>
    {title && <Text accessibilityRole="header" style={s.sectionTitle}>{title}</Text>}
    <View style={s.groupBody}>
      <LiquidGlassSurface glass blur={false} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
      <View style={s.groupContents}>{children}</View>
    </View>
  </View>;
}

function SettingsRow({ label, icon, detail, subtitle, onPress, danger, children }: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  detail?: string;
  subtitle?: string;
  onPress?: () => void;
  danger?: boolean;
  children?: ReactNode;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const copy = <>
    <Ionicons size={18} name={icon} color={danger ? ui.danger : ui.secondaryIcon} />
    <View style={s.rowCopy}>
      <Text style={[s.rowLabel, danger && s.danger]}>{label}</Text>
      {!!subtitle && <Text numberOfLines={1} style={s.rowSubtitle}>{subtitle}</Text>}
    </View>
    {!!detail && <Text numberOfLines={1} style={s.detail}>{detail}</Text>}
    {onPress && <Ionicons size={15} name="chevron-forward" color={ui.secondaryIcon} />}
    {children}
  </>;
  return onPress
    ? <Pressable accessibilityRole="button" style={({ pressed }) => [s.row, pressed && s.pressed]} onPress={onPress}>{copy}</Pressable>
    : <View style={s.row}>{copy}</View>;
}

function ThemeOption({ label, swatch, selected, disabled, onPress }: {
  label: string; swatch: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  const s = useThemedStyles(createStyles);
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
    disabled={disabled} haptic="selection" onPress={onPress} variant="capsule" style={s.swatchWrap}
    contentStyle={[s.swatchOption, selected && s.swatchSelected]}>
    <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
    <View style={[s.swatchDot, { backgroundColor: swatch }]} />
    <Text style={s.swatchLabel}>{label}</Text>
  </PressableScale>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 6, paddingBottom: 24, gap: 16 },
  group: { gap: 5 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: ui.muted, marginHorizontal: 10, marginTop: 4 },
  groupBody: { borderRadius: RADIUS.cardInner, overflow: "hidden" },
  groupContents: { paddingHorizontal: 10, paddingVertical: 3 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
  rowCopy: { flex: 1, gap: 3 },
  rowSubtitle: { fontSize: 12, color: ui.muted },
  rowLabel: { fontSize: 14, fontWeight: "600", color: ui.ink },
  detail: { maxWidth: "40%", color: ui.muted, fontSize: 12 },
  danger: { color: ui.danger },
  meta: { color: ui.muted, fontSize: 13, lineHeight: 18, paddingVertical: 8 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 6 },
  input: { minHeight: 44, color: ui.ink, paddingHorizontal: 12 },
  swatchWrap: { borderRadius: RADIUS.pill, overflow: "hidden" },
  swatchOption: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10 },
  swatchSelected: { backgroundColor: ui.accentWash },
  swatchDot: { width: 10, height: 10, borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.highlight },
  swatchLabel: { color: ui.ink, fontSize: 13, fontWeight: "600" },
  pressed: { opacity: 0.65 },
});
