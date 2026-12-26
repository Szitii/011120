import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Keyboard, StyleSheet, Text, View } from "react-native";
import type { ChatModelList, ChatSettings, CompanionConnection, PersonaTemplate, PersonaTemplateList, ReplyRule, VoiceList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { formatCreationSourceLabel, resolveCompanionProvenance, type CompanionProvenanceRecord } from "../onboarding/companion-provenance";
import { companionModeLabel, type CompanionMode } from "../onboarding/companion-setup";
import { AgentKeySettings } from "./AgentKeySettings";
import { CompanionSecretSettings } from "./CompanionSecretSettings";
import { listAlbum } from "../album/store";
import { BadgeWallSettings } from "../community/BadgeWall";
import { CommunityButton } from "../community/components";
import { communitySuspended } from "../community/social-display";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassHeaderAction, GlassSettingsGroup as Group, GlassSettingsRow as SettingsRow } from "../components/GlassSettingsGroup";
import { GlassSegmentedControl } from "../components/GlassSegmentedControl";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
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
import { ChatKnowledgeSettings, KnowledgeEditor, type KnowledgeEdit } from "./ChatKnowledgeSettings";
import { ReplyRulesSettings, replyRuleError } from "./ReplyRulesSettings";
import { ConnectionSettings } from "./ConnectionSettings";
import { MemoryEditor, MemorySettings, type MemoryEdit } from "./MemorySettings";
import { ReminderSettings } from "./ReminderSettings";
import { PersonaSettings } from "./PersonaSettings";
import { VoicePicker } from "./VoicePicker";
import { preferredTitle, settingsPatchConfirmed, settingsPayload, type ChatSettingsPatch } from "./chat-settings-update";
import type { ChatClient } from "./client";
import { resetLabel } from "../wallet/wallet";
import { WalletEntries } from "../wallet/WalletEntries";
import { serverAtLeast } from "../settings/version";
import { FREQUENCY_OPTIONS, frequencyLabel, memorySummary, countSummary, personaSummary, skillSummary, MEMORY_LIMIT, WORLD_LIMIT } from "./settings-details";
import { useSettingsResource } from "./useSettingsResource";
import { deleteChatMessage, deleteCompanionMessage, unusedSettingsNote } from "./settings-notes";

const ACTIVITY = [["QUIET", "安静"], ["NORMAL", "适中"], ["ACTIVE", "活跃"]] as const;
const INTERACTION = [["NONE", "不互动"], ["RARE", "偶尔"], ["NORMAL", "适中"], ["LIVELY", "热络"]] as const;
const TIER = { ECONOMY: "回复更轻快，适合日常短聊", STANDARD: "兼顾回复速度与内容细节", PREMIUM: "适合需要更多细节的长对话" };
const REACH_COPY = { OFF: "关闭后，家机不会主动发起闲聊。", SOMETIMES: "至少 8 小时没聊时，家机可能主动联系你，每天最多发 1 次。", OFTEN: "至少 3 小时没聊时，家机可能主动联系你，每天最多发 2 次。" };
const MEMORY_COPY = { OFF: "只保留已有记忆和你手动添加的内容。", SOMETIMES: "聊上一阵子，或者聊完安静下来，就把值得记住的事记下来。", OFTEN: "记得更勤：几句话就看一次，聊完安静下来也会记。" };

const PAGES = {
  appearance: "气泡皮肤与聊天背景",
  title: "你的称呼",
  persona: "人设与示例对话",
  proactive: "主动找你",
  usage: "自动活动与用量",
  credits: "积分明细",
  memory: "记忆管理",
  world: "世界书",
  skills: "技能",
  reminders: "提醒事项",
  voice: "家机声音",
  advanced: "高级设置",
  connection: "家机连接方式",
  rules: "正则替换",
  secret: "私密暗号",
  agent: "Agent 接入与权限",
} as const;
type SettingsPage = keyof typeof PAGES;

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
  const s = useThemedStyles(createStyles);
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
  const [form, setForm] = useState<ChatSettings>();
  const saved = useRef<ChatSettings | undefined>(undefined);
  const [titleDraft, setTitleDraft] = useState("");
  const [rulesDraft, setRulesDraft] = useState<ReplyRule[]>();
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
  const [albumPhotos, setAlbumPhotos] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const worldSupported = !!(client.listWorldEntries && client.saveWorldEntry && client.deleteWorldEntry);
  const skillsSupported = !!(client.listSkills && client.toggleOfficialSkill && client.saveOwnSkill && client.deleteOwnSkill);
  const ownerCompanion = companions.find(item => item.companionId === companionId);
  const clearToast = useCallback(() => setToast(""), []);
  const knowsNewRequests = serverAtLeast(serverVersion, "0.11.0");
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);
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
    }
    if (chatId && ownerId) void loadChatTheme(ownerId, chatId).then(next => {
      if (generation === scope.current) setThemePref(next);
    });
    return () => { scope.current++; pending.current = false; themePending.current = false; };
  }, [applySettings, chatId, client, companionId, ownerId, reload]);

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

  async function save(patch: ChatSettingsPatch) {
    const previous = saved.current;
    if (!companionId || !previous || pending.current || settingsPatchConfirmed(patch, previous)) return;
    const generation = scope.current;
    pending.current = true;
    setSaving(true);
    setForm({ ...previous, ...patch });
    try {
      const result = await client.updateChatSettings(companionId, settingsPayload(previous, patch));
      if (left.current && !settingsPatchConfirmed(patch, result)) onLateNotice?.("刚才的聊天设置没有存上，请重新设置。");
      if (generation !== scope.current) return;
      saved.current = result;
      setForm(result);
      if ("replyRules" in patch) setRulesDraft(result.replyRules);
      if ("preferredUserTitle" in patch) setTitleDraft(result.preferredUserTitle ?? "");
      if (!settingsPatchConfirmed(patch, result)) setToast("服务端未确认更改，请重试。");
    } catch (failure) {
      // Gone on, not given up: it was still being saved when the page was left. A Companion deleted meanwhile needs no settings.
      if (left.current && !(failure instanceof ApiProblemError && failure.status === 404)) onLateNotice?.(`刚才的聊天设置没有存上。${safeClientMessage(failure).title}`);
      if (generation !== scope.current) return;
      setForm(previous);
      if ("preferredUserTitle" in patch) setTitleDraft(previous.preferredUserTitle ?? "");
      if (failure instanceof ApiProblemError && failure.status === 409) {
        try {
          const latest = await client.getChatSettings(companionId);
          if (generation === scope.current) {
            applySettings(latest);
            if (patch.replyRules) setRulesDraft(patch.replyRules);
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
      if (left.current) onLateNotice?.("外观设置未保存，请重试。");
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
      .catch(() => (left.current ? onLateNotice : setToast)?.("会话设置未保存，请重试。"));
  }

  function updateRules(rules: ReplyRule[], commit: boolean) {
    setRulesDraft(rules);
    if (commit && rules.every(rule => !replyRuleError(rule))) void save({ replyRules: rules });
  }

  const formExit = useRef<(() => void) | null>(null);
  /** Whatever is being saved goes on by itself; only a deletion has to be waited for. */
  function handleBack() {
    if (deletingRef.current) return;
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
    if (page === "credits") setPage("usage");
    else if ((page === "connection" && initialPage !== "connection") || page === "rules" || page === "secret" || page === "agent") setPage("advanced");
    else if (page && !initialPage) setPage(undefined);
    else onBack?.();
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

  async function askDeleteCompanion() {
    const items = ownerId && companionId ? await listAlbum({ ownerId, companionId }).catch(() => []) : [];
    setAlbumPhotos(items.filter(item => item.kind !== "chat_quote").length);
    setDeleteTarget("companion");
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return;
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
  const skillCounts = skillSummary(skills.data);
  const validRules = rulesDraft?.every(rule => !replyRuleError(rule)) ?? false;
  const resolvedProvenance = resolveCompanionProvenance(provenance, companionMode);
  const personaCreationSubtitle = resolvedProvenance && `创建方式：${formatCreationSourceLabel(resolvedProvenance)}`;
  const rawPersonaDetail = personaSummary(persona.data);
  const personaDetail = rawPersonaDetail === "已填 0 项" ? "待完善" : rawPersonaDetail;
  const connectionLabel = companionModeLabel({ ...companionMode, base: connection?.kind ?? companionMode?.base });
  const settingsNote = unusedSettingsNote(page, { base: connection?.kind ?? companionMode?.base, local: companionMode?.local });
  const pendingView = notice
    ? <GlassEmptyState compact icon="cloud-offline-outline" title={notice} actionLabel="重新加载" onAction={() => setReload(value => value + 1)} />
    : <DewdropLoader size="sm" label="正在读取聊天设置" />;

  function renderPage() {
    switch (page) {
      case "appearance":
        return themePref ? <Group><View style={s.padded}>
          <Text style={s.sectionTitle}>气泡皮肤</Text>
          <View style={s.options}>{BUBBLE_SKINS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={themeBusy}
            selected={item.id === themePref.bubbleSkin} onPress={() => void updateTheme({ bubbleSkin: item.id })} />)}</View>
          <Text style={s.sectionTitle}>聊天背景</Text>
          <View style={s.options}>{CHAT_BACKGROUNDS.map(item => <ThemeOption key={item.id} label={item.label} swatch={item.swatch} disabled={themeBusy}
            selected={item.id === themePref.background} onPress={() => void updateTheme({ background: item.id })} />)}</View>
        </View></Group> : pendingView;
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
      case "usage": {
        const credits = wallet.data;
        return <>
          {client.wallet && ownerId && <Group title="平台模型额度 · 当前账号">
            {wallet.error ? <GlassEmptyState compact icon="cloud-offline-outline" title="暂时无法读取额度"
              actionLabel="重试" onAction={wallet.retry} />
              : credits?.enabled ? <>
              <SettingsRow kind="content" label="可用积分" detail={credits.available.toLocaleString("zh-CN")} />
              <SettingsRow kind="content" label="调用中已预留" detail={credits.reserved.toLocaleString("zh-CN")}
                subtitle="预留额已从可用积分中扣除，最终用量以结算为准。" />
              {client.walletEntries && knowsNewRequests && <SettingsRow kind="link" label={PAGES.credits} onPress={open("credits")} />}
              {credits.state === "FROZEN" && <SettingsRow kind="content" label="积分已冻结"
                subtitle="解冻前无法用积分支付模型调用。" />}
            </> : credits?.daily ? <SettingsRow kind="content" label="今天还剩的免费次数"
              detail={`${Math.max(0, credits.daily.maxCalls - credits.daily.usedCalls)} / ${credits.daily.maxCalls}`}
              subtitle={`所有家机合计，回复、日记、主动联系都算。${resetLabel(Date.parse(credits.daily.resetsAt), Date.now())} 重新计算。`} />
              : credits ? <SettingsRow kind="content" label="平台积分未启用"
              subtitle="平台模型按家机的每日额度使用。" />
              : <DewdropLoader size="sm" label="正在读取平台额度" />}
            {credits && !wallet.error && <SettingsRow kind="action" icon="refresh-outline" label="刷新额度" onPress={wallet.retry} />}
          </Group>}
          {form?.ownKeyLife !== undefined && (connection?.kind ?? companionMode?.base) === "BYOK" && <Group title="用你的 Key">
            <SettingsRow kind="content" label="TA 自己的生活"
              subtitle="打开后，只要你最近 3 天和 TA 聊过，每天会用你的 Key 写几行 TA 今天做了什么，聊天时 TA 可能提起。费用由你的服务商向你收取，TA 的人设会发给它。">
              <ElasticSwitch accessibilityLabel="TA 自己的生活" value={form.ownKeyLife} disabled={saving}
                onValueChange={ownKeyLife => void save({ ownKeyLife })} />
            </SettingsRow>
          </Group>}
          <Group title="用量说明">
            <SettingsRow kind="content" label="自动活动"
              subtitle="主动联系、自动记忆、日记和动态可能调用模型。调用后即使没有发送或发布内容，也可能产生用量。" />
            <SettingsRow kind="content" label="自带 Key 与外部连接"
              subtitle="外部服务的用量请查看对应服务商。此页的平台额度不包含外部用量。" />
            <SettingsRow kind="content" label="社区操作次数"
              subtitle="发帖和评论次数在家机活动设置中查看，不能用来推算模型费用。" />
          </Group>
        </>;
      }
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
            companionName={companionName} baseMode={connection?.kind ?? companionMode?.base}
            serverVersion={serverVersion} socialReady={ownerCompanion?.socialReady}
            communityStopped={ownerCompanion && communitySuspended(ownerCompanion)}
            exitRequest={formExit} onChanged={onConnectionUpdated} onBack={() => setPage("advanced")} />;
      case "advanced": {
        const usableModels = (models?.items ?? []).filter(item => item.available);
        return <>
          <Group title="模型与连接">
            {companionId && client.saveConnection && <SettingsRow kind="link" label={PAGES.connection} detail={connectionLabel}
              subtitle={companionMode?.local ? "原连接用于其余对话场景" : "选择平台托管、自带 API 或外部 HTTPS"} onPress={open("connection")} />}
            {form ? <SettingsRow kind="choice" label="使用默认模型" subtitle="由平台为日常聊天选择模型"
              disabled={saving} selected={form.model === null} onPress={() => void save({ model: null })} /> : pendingView}
            {form && usableModels.map(item => <SettingsRow kind="choice" key={item.id} label={item.name} subtitle={TIER[item.tier]} disabled={saving}
              selected={form.model === item.id} onPress={() => void save({ model: item.id })} />)}
            {modelError && <View style={s.padded}><Text style={s.meta}>暂时无法读取模型列表。</Text></View>}
            {!modelError && models && form?.model && !usableModels.some(item => item.id === form.model)
              && <View style={s.padded}><Text style={s.meta}>当前所选模型暂不可用，原设置仍会保留。</Text></View>}
            {!modelError && models && !models.defaultModel
              && <View style={s.padded}><Text style={s.meta}>平台默认模型暂不可用。</Text></View>}
          </Group>
          <Group title="高级功能与连接">
            {ownerId && ownerCompanion && companionId && client.companionSecret && client.saveCompanionSecret &&
              <SettingsRow kind="link" label={PAGES.secret} subtitle="设置你和家机之间的暗号" onPress={open("secret")} />}
            {rulesDraft && <SettingsRow kind="link" label={PAGES.rules} subtitle="按规则替换或删掉回复里的文字" onPress={open("rules")} />}
            {ownerId && ownerCompanion && companionId && client.listAgentKeys && client.createAgentKey && client.revokeAgentKey
              && client.rotateAgentKey && client.updateAgentKey &&
              <SettingsRow kind="link" label={PAGES.agent} subtitle="连接外部助手并决定它能做什么" onPress={open("agent")} />}
            {form && groupSendEnabled && <View style={s.padded}>
              <Text style={s.sectionTitle}>群聊活跃度</Text>
              <View style={s.options}>{ACTIVITY.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
                selected={form.groupActivity === value} onPress={() => void save({ groupActivity: value })} />)}</View>
              <Text style={s.sectionTitle}>家机互动倾向</Text>
              <View style={s.options}>{INTERACTION.map(([value, label]) => <CommunityButton key={value} label={label} disabled={saving}
                selected={form.companionInteraction === value} onPress={() => void save({ companionInteraction: value })} />)}</View>
            </View>}
          </Group>
        </>;
      }
      default:
        return <>
          <Group title="聊天">
            {onOpenHistory && <SettingsRow kind="link" label="查找聊天记录" icon="search-outline" onPress={onOpenHistory} />}
            {chatId && ownerId && <SettingsRow kind="link" label={PAGES.appearance} icon="color-palette-outline"
              detail={BUBBLE_SKINS.find(item => item.id === themePref?.bubbleSkin)?.label} onPress={open("appearance")} />}
            {chatId && ownerId && <SettingsRow kind="content" label="置顶会话" icon="pin-outline"><ElasticSwitch accessibilityLabel="置顶会话" value={pref?.pinned === true}
              disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("pinned", value)} /></SettingsRow>}
            {chatId && ownerId && <SettingsRow kind="content" label="消息免打扰" icon="notifications-off-outline"><ElasticSwitch accessibilityLabel="消息免打扰" value={pref?.muted === true}
              disabled={!preferences.ready || preferences.busy} onValueChange={value => updatePreference("muted", value)} /></SettingsRow>}
            {chatId && ownerId && preferences.failed && <CommunityButton label="重试读取会话设置" onPress={preferences.retry} />}
          </Group>
          {companionId && <>
            <Group title="相处方式">
              <SettingsRow kind="link" label={PAGES.title} icon="chatbubble-outline" detail={form ? form.preferredUserTitle || "未设置" : undefined} onPress={open("title")} />
              {client.getPersona && client.savePersona && <SettingsRow kind="link" label={PAGES.persona} icon="person-outline" subtitle={personaCreationSubtitle} detail={personaDetail} onPress={open("persona")} />}
              {client.listVoices && <SettingsRow kind="link" label={PAGES.voice} detail={form ? voiceName : undefined} icon="volume-medium-outline" onPress={open("voice")} />}
              {companionReachEnabled && <SettingsRow kind="link" label={PAGES.proactive} icon="notifications-outline"
                detail={form && frequencyLabel(form.proactive ?? "OFF")} onPress={open("proactive")} />}
              <SettingsRow kind="link" label={PAGES.memory} icon="albums-outline"
                detail={form && memorySummary(form.autoMemory ?? "SOMETIMES", memory.data?.items.length)} onPress={open("memory")} />
              {worldSupported && <SettingsRow kind="link" label={PAGES.world} icon="book-outline" detail={countSummary(world.data?.items.length)} onPress={open("world")} />}
              {skillsSupported && <SettingsRow kind="link" label={PAGES.skills} icon="grid-outline"
                detail={skillCounts && `${skillCounts.enabled} / ${skillCounts.max}`} onPress={open("skills")} />}
              {client.listReminders && client.cancelReminder && <SettingsRow kind="link" label={PAGES.reminders} icon="time-outline"
                detail={countSummary(reminders.data?.items.length, "无")} onPress={open("reminders")} />}
            </Group>
            <Group>
              <SettingsRow kind="link" label={PAGES.usage} icon="speedometer-outline" onPress={open("usage")} />
              <SettingsRow kind="link" label={PAGES.advanced} icon="options-outline" onPress={open("advanced")} /></Group>
          </>}
          {(onConversationDeleted || onDeleteCompanion) && <Group>
            {onConversationDeleted && <SettingsRow kind="danger" label="删除会话" icon="trash-outline" onPress={() => setDeleteTarget("conversation")} />}
            {onDeleteCompanion && <SettingsRow kind="danger" label="删除这位家机" icon="person-remove-outline" onPress={() => void askDeleteCompanion()} />}
          </Group>}
        </>;
    }
  }

  const title = connectionMode === "key" ? "自带 API Key" : connectionMode === "external" ? "连接外部 HTTPS 服务" : page ? PAGES[page] : "聊天设置";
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
    <GlassConfirmSheet visible={!!deleteTarget} title={deleteTarget === "conversation" ? "删除会话？" : "删除这位家机？"}
      message={deleteTarget === "conversation" ? deleteChatMessage(!!companionId) : deleteCompanionMessage(albumPhotos)}
      danger busy={deleting} confirmLabel="确认删除" onClose={() => setDeleteTarget(undefined)} onConfirm={() => void confirmDelete()} />
    <TopGlassToast message={toast || undefined} onHide={clearToast} />
  </View>;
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
  padded: { padding: 12, gap: 8 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: ui.muted },
  meta: { color: ui.muted, fontSize: 13, lineHeight: 18, paddingVertical: 8 },
  note: { color: ui.accentInk, backgroundColor: ui.accentWash, borderRadius: RADIUS.cardInner, padding: 12, fontSize: 13, lineHeight: 19 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 6 },
  input: { minHeight: 44, color: ui.ink, paddingHorizontal: 12 },
  swatchWrap: { borderRadius: RADIUS.pill, overflow: "hidden" },
  swatchOption: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10 },
  swatchSelected: { backgroundColor: ui.accentWash },
  swatchDot: { width: 10, height: 10, borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.highlight },
  swatchLabel: { color: ui.ink, fontSize: 13, fontWeight: "600" },
});
