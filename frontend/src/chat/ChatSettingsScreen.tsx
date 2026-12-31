import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Keyboard, Text, View } from "react-native";
import type { ChatModelList, CompanionConnection, PersonaTemplateList, VoiceList } from "../../../contracts/chat";
import { BadgeWallSettings } from "../community/BadgeWall";
import { communitySuspended } from "../community/social-display";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassSegmentedControl } from "../components/GlassSegmentedControl";
import { GlassHeaderAction, GlassSettingsGroup as Group, GlassSettingsRow as SettingsRow } from "../components/GlassSettingsGroup";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { CommunityButton } from "../components/kit";
import { WellTextInput } from "../components/NeumorphicWell";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import type { OwnerCompanionSummary } from "../contracts";
import { useChatPreferences } from "../messages/chat-preferences";
import { formatCreationSourceLabel, resolveCompanionProvenance, type CompanionProvenanceRecord } from "../onboarding/companion-provenance";
import { companionModeLabel, type CompanionMode } from "../onboarding/companion-setup";
import { serverAtLeast } from "../state/version";
import { BUBBLE_SKINS } from "../theme/chatThemes";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { WalletEntries } from "../wallet/WalletEntries";
import { AdvancedSettings } from "./AdvancedSettings";
import { AgentKeySettings } from "./AgentKeySettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { preferredTitle } from "./chat-settings-update";
import { ChatKnowledgeSettings, KnowledgeEditor, type KnowledgeEdit } from "./ChatKnowledgeSettings";
import type { ChatClient } from "./client";
import { CompanionSecretSettings } from "./CompanionSecretSettings";
import { ConnectionSettings } from "./ConnectionSettings";
import { MemoryEditor, MemorySettings, type MemoryEdit } from "./MemorySettings";
import { PersonaSettings } from "./PersonaSettings";
import { ReminderSettings } from "./ReminderSettings";
import { ReplyRulesSettings, replyRuleError } from "./ReplyRulesSettings";
import { FREQUENCY_OPTIONS, frequencyLabel, memorySummary, countSummary, personaSummary, skillSummary, MEMORY_LIMIT, WORLD_LIMIT } from "./settings-details";
import { deleteChatMessage, deleteCompanionMessage, unusedSettingsNote } from "./settings-notes";
import { backFrom, SETTINGS_PAGES, type SettingsPage } from "./settings-pages";
import { createSettingsStyles } from "./settings-styles";
import { UsageSettings } from "./UsageSettings";
import { useChatSettings } from "./useChatSettings";
import { useSettingsDeletion } from "./useSettingsDeletion";
import { useSettingsResource } from "./useSettingsResource";
import { VoicePicker } from "./VoicePicker";

const REACH_COPY = { OFF: "关闭后，家机不会主动发起闲聊。", SOMETIMES: "至少 8 小时没聊时，家机可能主动联系你，每天最多发 1 次。", OFTEN: "至少 3 小时没聊时，家机可能主动联系你，每天最多发 2 次。" };
const MEMORY_COPY = { OFF: "只保留已有记忆和你手动添加的内容。", SOMETIMES: "聊上一阵子，或者聊完安静下来，就把值得记住的事记下来。", OFTEN: "记得更勤：几句话就看一次，聊完安静下来也会记。" };

export function ChatSettingsScreen({
  client, companionId, companions = [], connectionKind, connectionsEnabled, groupSendEnabled, companionReachEnabled,
  featureLoadNotice, retryFeatures, onAvailabilityChanged, onBack, chatId, ownerId, onDeleteCompanion,
  companionName, companionMode, provenance, listTemplates, onConnectionUpdated,
  onRename, onConversationDeleted, onOpenSkillHall, onOpenHistory, focusPersona = false, focusConnection, openAt, serverVersion, onLateNotice,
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
  companionName?: string;
  companionMode?: CompanionMode;
  provenance?: CompanionProvenanceRecord;
  listTemplates?: () => Promise<PersonaTemplateList>;
  onConnectionUpdated?: () => void;
  onRename?: () => void;
  onBack?: () => void;
  onDeleteCompanion?: () => Promise<void>;
  onConversationDeleted?: () => void;
  onOpenSkillHall?: (skillId?: string) => void;
  onOpenHistory?: () => void;
  focusPersona?: boolean;
  focusConnection?: boolean;
  /** The page to show at first; Back goes from it to the list of settings. */
  openAt?: "persona" | "skills";
  serverVersion?: string;
  /** What has to be told although the user is on another page by now. */
  onLateNotice?: (message: string) => void;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createSettingsStyles);
  const initialPage = focusPersona ? "persona" : focusConnection || connectionKind ? "connection" : undefined;
  const [page, setPage] = useState<SettingsPage | undefined>(initialPage ?? openAt);
  const [edit, setEdit] = useState<KnowledgeEdit | MemoryEdit>();
  const memory = useSettingsResource(page === "memory" ? companionId : undefined, client.listMemories);
  const world = useSettingsResource(page === "world" ? companionId : undefined, client.listWorldEntries);
  const skills = useSettingsResource(page === "skills" ? companionId : undefined, client.listSkills);
  const reminders = useSettingsResource(page === "reminders" ? companionId : undefined, client.listReminders);
  const persona = useSettingsResource(page === undefined || page === "persona" ? companionId : undefined, client.getPersona);
  const wallet = useSettingsResource(page === "usage" ? ownerId : undefined, client.wallet);
  const [connectionMode, setConnectionMode] = useState(connectionKind);
  const [connection, setConnection] = useState<CompanionConnection>();
  const [voices, setVoices] = useState<VoiceList>();
  const [models, setModels] = useState<ChatModelList>();
  const [modelError, setModelError] = useState(false);
  const [toast, setToast] = useState("");
  const { form, notice, saving, save, retry, reload, titleDraft, setTitleDraft, rulesDraft, updateRules, theme: themePref, themeBusy, updateTheme, scope, left } =
    useChatSettings({ client, companionId, chatId, ownerId, say: setToast, onLateNotice });
  const preferences = useChatPreferences(chatId ? ownerId : undefined);
  const deletion = useSettingsDeletion({ client, chatId, companionId, ownerId, scope, onConversationDeleted, onDeleteCompanion, say: setToast });
  const worldSupported = !!(client.listWorldEntries && client.saveWorldEntry && client.deleteWorldEntry);
  const skillsSupported = !!(client.listSkills && client.toggleOfficialSkill && client.saveOwnSkill && client.deleteOwnSkill);
  const ownerCompanion = companions.find(item => item.companionId === companionId);
  const clearToast = useCallback(() => setToast(""), []);
  const knowsNewRequests = serverAtLeast(serverVersion, "0.11.0");
  useEffect(() => {
    if (!companionId) return;
    let active = true;
    if (page === "voice") void client.listVoices?.().then(next => {
      if (active) setVoices(next);
    }).catch(() => { if (active) setVoices({ available: false, input: false, items: [] }); });
    if (page === "advanced" || page === "persona" || page === "connection") {
      void client.getConnection?.(companionId).then(next => {
        if (active) setConnection(next);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [client, page, companionId, reload]);

  useEffect(() => {
    if (page !== "advanced" || !client.listModels) return;
    let active = true;
    setModelError(false);
    void client.listModels().then(value => { if (active) setModels(value); })
      .catch(() => { if (active) setModelError(true); });
    return () => { active = false; };
  }, [client, page]);

  function updatePreference(key: "pinned" | "muted", value: boolean) {
    if (chatId) void preferences.update(chatId, { [key]: value })
      .catch(() => (left.current ? onLateNotice : setToast)?.("会话设置未保存，请重试。"));
  }

  const formExit = useRef<(() => void) | null>(null);
  /** Whatever is being saved goes on by itself; only a deletion has to be waited for. */
  function handleBack() {
    if (deletion.pending.current) return;
    if ((connectionMode || page === "agent") && formExit.current) { formExit.current(); return; }
    if (connectionMode) {
      Keyboard.dismiss();
      setConnectionMode(undefined);
      return;
    }
    if (page === "title") void save({ preferredUserTitle: preferredTitle(titleDraft) });
    if (page === "rules" && rulesDraft) {
      if (rulesDraft.every(rule => !replyRuleError(rule))) void save({ replyRules: rulesDraft });
      else setToast("未完成的正则规则尚未保存。");
    }
    Keyboard.dismiss();
    const next = backFrom(page, initialPage);
    if (next === "out") onBack?.();
    else setPage(next === "list" ? undefined : next);
  }
  const back = useRef(handleBack);
  back.current = handleBack;
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      back.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  const pref = chatId ? preferences.prefs[chatId] : undefined;
  const voiceName = form?.voice == null ? "只打字" : voices?.items.find(item => item.id === form.voice)?.name ?? "已选音色";
  const open = (next: SettingsPage) => () => setPage(next);
  const skillCounts = skillSummary(skills.data);
  const validRules = rulesDraft?.every(rule => !replyRuleError(rule)) ?? false;
  const resolvedProvenance = resolveCompanionProvenance(provenance, companionMode);
  const personaCreationSubtitle = resolvedProvenance && `创建方式：${formatCreationSourceLabel(resolvedProvenance)}`;
  const rawPersonaDetail = personaSummary(persona.data);
  const personaDetail = rawPersonaDetail === "已填 0 项" ? "待完善" : rawPersonaDetail;
  const baseMode = connection?.kind ?? companionMode?.base;
  const connectionLabel = companionModeLabel({ ...companionMode, base: baseMode });
  const settingsNote = unusedSettingsNote(page, { base: baseMode, local: companionMode?.local });
  const pendingView = notice
    ? <GlassEmptyState compact icon="cloud-offline-outline" title={notice} actionLabel="重新加载" onAction={retry} />
    : <DewdropLoader size="sm" label="正在读取聊天设置" />;

  function renderPage() {
    switch (page) {
      case "appearance":
        return themePref ? <AppearanceSettings theme={themePref} busy={themeBusy} onChange={patch => void updateTheme(patch)} /> : pendingView;
      case "title":
        return form ? <Group><View style={s.padded}>
          <Text style={s.meta}>填了以后，私聊和日记都这样叫你。留空时，TA 照平时的叫法；还没有叫法的，就叫你的社区名字。</Text>
          <WellTextInput accessibilityLabel="你的称呼" maxLength={40} editable={!saving} value={titleDraft}
            placeholder="填写昵称或称呼" placeholderTextColor={ui.placeholder}
            onChangeText={value => setTitleDraft(Array.from(value.replace(/[\r\n]+/g, "")).slice(0, 20).join(""))}
            onBlur={() => void save({ preferredUserTitle: preferredTitle(titleDraft) })}
            onSubmitEditing={() => void save({ preferredUserTitle: preferredTitle(titleDraft) })}
            returnKeyType="done" style={s.input} />
        </View></Group> : pendingView;
      case "persona":
        return companionId && <>
          {ownerCompanion?.socialReady && <Text style={s.meta}>改了名字和人设，社区主页不会跟着变。主页上的名字和公开简介，在家机主页的「社区公开设置」里改。</Text>}
          <PersonaSettings
            key={companionId}
            client={client}
            companionId={companionId}
            resource={persona}
            isExternal={connection?.kind === "EXTERNAL"}
            provenance={provenance}
            companionMode={companionMode}
            listTemplates={listTemplates}
            onRename={onRename}
          />
          {focusPersona && ownerId && ownerCompanion && client.companionBadges
            && <BadgeWallSettings key={JSON.stringify([ownerId, companionId])} client={client} id={companionId} />}
        </>;
      case "usage":
        return <UsageSettings credits={client.wallet && ownerId ? wallet : undefined} onOpenEntries={client.walletEntries && knowsNewRequests ? open("credits") : undefined}
          ownKeyLife={baseMode === "BYOK" ? form?.ownKeyLife : undefined} saving={saving} onOwnKeyLife={ownKeyLife => void save({ ownKeyLife })} />;
      case "credits":
        return client.walletEntries && <WalletEntries read={client.walletEntries} />;
      case "proactive": {
        if (!form) return pendingView;
        const value = form.proactive ?? "OFF";
        return <Group><View style={s.padded}>
          <GlassSegmentedControl options={FREQUENCY_OPTIONS} value={value} disabled={saving} onChange={proactive => void save({ proactive })} />
          <Text style={s.meta}>{REACH_COPY[value]}</Text>
          {value !== "OFF" && <>
            <Text style={s.meta}>当地时间 23:00–08:00 免打扰，早晨可能延后。上一次主动消息未获回复，或超过 7 天没有聊天时，家机会暂停主动联系。</Text>
            <Text style={s.meta}>主动联系可能调用模型，即使这次没有发出消息。用量和费用取决于连接及模型，发送上限不能用来计算费用。</Text>
          </>}
        </View></Group>;
      }
      case "memory": {
        const value = form?.autoMemory ?? "SOMETIMES";
        return <>
          {form ? <Group title="自动记忆"><View style={s.padded}>
            <GlassSegmentedControl options={FREQUENCY_OPTIONS} value={value} disabled={saving} onChange={autoMemory => void save({ autoMemory })} />
            <Text style={s.meta}>{MEMORY_COPY[value]}</Text>
            {value !== "OFF" && <Text style={s.meta}>整理时可能调用模型，用量取决于当前连接。没有值得记的，就不会有新记忆。</Text>}
          </View></Group> : pendingView}
          {companionId && client.listMemories && <MemorySettings client={client} companionId={companionId} resource={memory}
            onEdit={client.updateMemory && knowsNewRequests ? setEdit : undefined} />}
        </>;
      }
      case "world":
      case "skills":
        return companionId && <ChatKnowledgeSettings key={page} client={client} companionId={companionId} kind={page}
          world={world} skills={skills} onEdit={setEdit} onOpenSkillHall={page === "skills" ? onOpenSkillHall : undefined} />;
      case "reminders":
        return companionId && <ReminderSettings client={client} companionId={companionId} resource={reminders} />;
      case "voice":
        return !form ? pendingView : !voices ? <DewdropLoader size="sm" label="正在读取家机声音" /> : voices.available
          ? <VoicePicker voices={voices.items} sample={client.voiceSample} selected={form.voice}
              disabled={saving} onSelect={voice => void save({ voice })} />
          : <GlassEmptyState compact icon="volume-mute-outline" title="暂时无法使用家机声音" />;
      case "connection":
        return companionId && client.saveConnection && <ConnectionSettings client={client} companionId={companionId} companions={companions}
          mode={connectionMode} onModeChange={setConnectionMode} enabled={connectionsEnabled}
          featureLoadNotice={featureLoadNotice} retryFeatures={retryFeatures} onAvailabilityChanged={onAvailabilityChanged}
          companionName={companionName} exitRequest={formExit} onConnectionChange={setConnection} onSaved={onConnectionUpdated} />;
      case "rules":
        return rulesDraft && <ReplyRulesSettings rules={rulesDraft} disabled={saving} onChange={updateRules} />;
      case "secret":
        return companionId && <CompanionSecretSettings client={client} id={companionId} />;
      case "agent":
        return companionId && client.listAgentKeys && client.createAgentKey && client.revokeAgentKey
          && client.rotateAgentKey && client.updateAgentKey && <AgentKeySettings
            companionId={companionId} list={client.listAgentKeys} create={client.createAgentKey} revoke={client.revokeAgentKey}
            rotate={client.rotateAgentKey} update={client.updateAgentKey}
            companionName={companionName} baseMode={baseMode}
            serverVersion={serverVersion} socialReady={ownerCompanion?.socialReady}
            communityStopped={ownerCompanion && communitySuspended(ownerCompanion)}
            exitRequest={formExit} onChanged={onConnectionUpdated} onBack={() => setPage("advanced")} />;
      case "advanced":
        return <AdvancedSettings settings={form} saving={saving} onSave={patch => void save(patch)} pendingView={pendingView}
          models={models} modelError={modelError} connection={companionId && client.saveConnection ? connectionLabel : undefined} local={!!companionMode?.local}
          showSecret={!!(ownerId && ownerCompanion && companionId && client.companionSecret && client.saveCompanionSecret)} showRules={!!rulesDraft}
          showAgent={!!(ownerId && ownerCompanion && companionId && client.listAgentKeys && client.createAgentKey && client.revokeAgentKey
            && client.rotateAgentKey && client.updateAgentKey)}
          showGroups={groupSendEnabled} onOpen={setPage} />;
      default:
        return <>
          <Group title="聊天">
            {onOpenHistory && <SettingsRow kind="link" label="查找聊天记录" icon="search-outline" onPress={onOpenHistory} />}
            {chatId && ownerId && <SettingsRow kind="link" label={SETTINGS_PAGES.appearance} icon="color-palette-outline"
              detail={BUBBLE_SKINS.find(item => item.id === themePref?.bubbleSkin)?.label} onPress={open("appearance")} />}
            {chatId && ownerId && <SettingsRow kind="content" label="置顶会话" icon="pin-outline"><ElasticSwitch accessibilityLabel="置顶会话" value={pref?.pinned === true}
              disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("pinned", value)} /></SettingsRow>}
            {chatId && ownerId && <SettingsRow kind="content" label="消息免打扰" icon="notifications-off-outline"><ElasticSwitch accessibilityLabel="消息免打扰" value={pref?.muted === true}
              disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("muted", value)} /></SettingsRow>}
            {chatId && ownerId && preferences.failed && <CommunityButton label="重试读取会话设置" onPress={preferences.retry} />}
          </Group>
          {companionId && <>
            <Group title="相处方式">
              <SettingsRow kind="link" label={SETTINGS_PAGES.title} icon="chatbubble-outline" detail={form ? form.preferredUserTitle || "未设置" : undefined} onPress={open("title")} />
              {client.getPersona && client.savePersona && <SettingsRow kind="link" label={SETTINGS_PAGES.persona} icon="person-outline" subtitle={personaCreationSubtitle} detail={personaDetail} onPress={open("persona")} />}
              {client.listVoices && <SettingsRow kind="link" label={SETTINGS_PAGES.voice} detail={form ? voiceName : undefined} icon="volume-medium-outline" onPress={open("voice")} />}
              {companionReachEnabled && <SettingsRow kind="link" label={SETTINGS_PAGES.proactive} icon="notifications-outline"
                detail={form && frequencyLabel(form.proactive ?? "OFF")} onPress={open("proactive")} />}
              <SettingsRow kind="link" label={SETTINGS_PAGES.memory} icon="albums-outline"
                detail={form && memorySummary(form.autoMemory ?? "SOMETIMES", memory.data?.items.length)} onPress={open("memory")} />
              {worldSupported && <SettingsRow kind="link" label={SETTINGS_PAGES.world} icon="book-outline" detail={countSummary(world.data?.items.length)} onPress={open("world")} />}
              {skillsSupported && <SettingsRow kind="link" label={SETTINGS_PAGES.skills} icon="grid-outline"
                detail={skillCounts && `${skillCounts.enabled} / ${skillCounts.max}`} onPress={open("skills")} />}
              {client.listReminders && client.cancelReminder && <SettingsRow kind="link" label={SETTINGS_PAGES.reminders} icon="time-outline"
                detail={countSummary(reminders.data?.items.length, "无")} onPress={open("reminders")} />}
            </Group>
            <Group>
              <SettingsRow kind="link" label={SETTINGS_PAGES.usage} icon="speedometer-outline" onPress={open("usage")} />
              <SettingsRow kind="link" label={SETTINGS_PAGES.advanced} icon="options-outline" onPress={open("advanced")} /></Group>
          </>}
          {(onConversationDeleted || onDeleteCompanion) && <Group>
            {onConversationDeleted && <SettingsRow kind="danger" label="删除会话" icon="trash-outline" onPress={() => deletion.setTarget("conversation")} />}
            {onDeleteCompanion && <SettingsRow kind="danger" label="删除这位家机" icon="person-remove-outline" onPress={() => void deletion.askForCompanion()} />}
          </Group>}
        </>;
    }
  }

  const title = connectionMode === "key" ? "自带 API Key" : connectionMode === "external" ? "连接外部 HTTPS 服务" : page ? SETTINGS_PAGES[page] : "聊天设置";
  let headerAction: ReactNode;
  if (page === "memory" && client.addMemory && memory.data) headerAction = <GlassHeaderAction label="新增长期记忆" icon="add"
    disabled={memory.data.items.length >= MEMORY_LIMIT} onPress={() => setEdit({ kind: "memory" })} />;
  if (page === "world" && world.data) headerAction = <GlassHeaderAction label="新增世界书条目" icon="add"
    disabled={world.data.items.length >= WORLD_LIMIT} onPress={() => setEdit({ kind: "world" })} />;
  if (page === "rules" && rulesDraft) headerAction = saving ? <DewdropLoader size="sm" accessibilityLabel="正在保存规则" />
    : <GlassHeaderAction label="保存" disabled={!validRules} onPress={() => {
      Keyboard.dismiss();
      void save({ replyRules: rulesDraft });
    }} />;
  if (page === "skills" && onOpenSkillHall) headerAction = <GlassHeaderAction label="技能广场" onPress={() => onOpenSkillHall()} />;
  return <View style={s.root}>
    <KeyboardSafeFormView key={page ?? "settings"} contentContainerStyle={s.content}
      header={<SubPageHeader title={title} right={headerAction} onBack={onBack ? handleBack : undefined} />}>
      {settingsNote && <Text style={s.note}>{settingsNote}</Text>}
      {renderPage()}
    </KeyboardSafeFormView>
    {companionId && edit?.kind === "memory" && <MemoryEditor client={client} companionId={companionId} resource={memory} entry={edit.entry} onClose={() => setEdit(undefined)} />}
    {companionId && edit && edit.kind !== "memory" && <KnowledgeEditor client={client} companionId={companionId}
      world={world} skills={skills} edit={edit} onClose={() => setEdit(undefined)} />}
    <GlassConfirmSheet visible={!!deletion.target} title={deletion.target === "conversation" ? "删除会话？" : "删除这位家机？"}
      message={deletion.target === "conversation" ? deleteChatMessage(!!companionId) : deleteCompanionMessage(deletion.albumPhotos)}
      danger busy={deletion.busy} confirmLabel="确认删除" onClose={() => deletion.setTarget(undefined)} onConfirm={() => void deletion.confirm()} />
    <TopGlassToast message={toast || undefined} onHide={clearToast} />
  </View>;
}
