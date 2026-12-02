import { AgentKeySettings } from "./AgentKeySettings";
import { CompanionSecretSettings } from "./CompanionSecretSettings";
import { BadgeWallSettings } from "../community/BadgeWall";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ChatModelList, ChatSettings, CompanionConnection, VoiceList } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { ProgressiveBlurEdge } from "../components/ProgressiveBlurEdge";
import { SubPageHeader } from "../components/SubPageHeader";
import { useReducedMotion } from "../theme/motionTokens";
import { CommunityButton } from "../community/components";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { ChatKnowledgeSettings } from "./ChatKnowledgeSettings";
import { ReplyRulesSettings, replyRuleError } from "./ReplyRulesSettings";
import { ConnectionSettings } from "./ConnectionSettings";
import { MemorySettings } from "./MemorySettings";
import { ReminderSettings } from "./ReminderSettings";
import { PersonaSettings } from "./PersonaSettings";
import { VoicePicker } from "./VoicePicker";
import { BUBBLE_SKINS, CHAT_BACKGROUNDS, loadChatTheme, saveChatTheme, type ChatThemePreference } from "../theme/chatThemes";
import type { ChatClient } from "./client";

const ACTIVITY = [["QUIET", "安静"], ["NORMAL", "适中"], ["ACTIVE", "活跃"]] as const;
const INTERACTION = [["NONE", "不互动"], ["RARE", "偶尔"], ["NORMAL", "适中"], ["LIVELY", "热络"]] as const;
const PROACTIVE = [["OFF", "关"], ["SOMETIMES", "偶尔"], ["OFTEN", "经常"]] as const;
const AUTO_MEMORY = [["OFF", "关"], ["SOMETIMES", "偶尔"], ["OFTEN", "经常"]] as const;
const TIER = { ECONOMY: "经济", STANDARD: "均衡", PREMIUM: "高级" };

export function ChatSettingsScreen({
  client,
  companionId,
  companions = [],
  connectionKind,
  connectionsEnabled,
  groupSendEnabled,
  companionReachEnabled,
  featureLoadNotice,
  retryFeatures,
  onAvailabilityChanged,
  onBack,
  chatId,
  ownerId,
  onDeleteCompanion,
  onConversationDeleted,
  onOpenSkillHall,
  focusPersona = false,
  focusConnection,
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
  focusPersona?: boolean;
  focusConnection?: boolean;
}) {
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const proactiveBellSwing = useRef(new Animated.Value(0)).current;
  const s = useThemedStyles(createStyles);
  const [connectionMode, setConnectionMode] = useState<"key" | "external" | undefined>(connectionKind);
  const [activeConnection, setActiveConnection] = useState<CompanionConnection>();
  const [form, setForm] = useState<ChatSettings>();
  const [voices, setVoices] = useState<VoiceList>();
  const [voiceDraft, setVoiceDraft] = useState<string | null>();
  const [models, setModels] = useState<ChatModelList>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [leaveSheetOpen, setLeaveSheetOpen] = useState(false);
  const [modelError, setModelError] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<"companion" | "conversation">();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deletingRef = useRef(false);
  const [reload, setReload] = useState(0);
  const [themePref, setThemePref] = useState<ChatThemePreference>();
  useEffect(() => {
    if (!chatId || !ownerId) return;
    let current = true;
    void loadChatTheme(ownerId, chatId).then(p => { if (current) setThemePref(p); });
    return () => { current = false; };
  }, [chatId, ownerId]);
  function updateTheme(patch: Partial<ChatThemePreference>) {
    if (!themePref || !chatId || !ownerId) return;
    const next = { ...themePref, ...patch };
    setThemePref(next);
    void saveChatTheme(ownerId, chatId, next);
  }
  const pending = useRef(false);
  const settingsRead = useRef(0);
  const voiceChanged = voiceDraft !== undefined;
  const titleLen = Array.from((form?.preferredUserTitle ?? "").trim()).length;
  const saveDisabled = busy || (voiceChanged && !voices?.available) || titleLen > 20 || form?.replyRules?.some(rule => !!replyRuleError(rule));

  const handleBack = useCallback(() => {
    if (pending.current || deletingRef.current) return;
    if (connectionMode) {
      setConnectionMode(undefined);
      return;
    }
    if (voiceChanged) {
      setLeaveSheetOpen(true);
      return;
    }
    onBack?.();
  }, [connectionMode, onBack, voiceChanged]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!connectionMode && !onBack) return false;
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [connectionMode, handleBack, onBack]);

  useEffect(() => {
    if (!companionId) return;
    const read = ++settingsRead.current;
    setBusy(true);
    setNotice("");
    setVoices(undefined);
    void client.listVoices?.().then(value => { if (read === settingsRead.current) setVoices(value); }).catch(() => { /* Older servers omit voices. */ });
    void client.getChatSettings(companionId).then(value => {
      if (read !== settingsRead.current) return;
      setForm(value);
      setVoiceDraft(draft => draft === value.voice ? undefined : draft);
    })
      .catch(problem => { if (read === settingsRead.current) setNotice(safeClientMessage(problem).title); })
      .finally(() => { if (read === settingsRead.current) setBusy(false); });
    setModelError(false);
    void client.listModels?.().then(value => { if (read === settingsRead.current) setModels(value); })
      .catch(() => { if (read === settingsRead.current) setModelError(true); });
    return () => { settingsRead.current++; pending.current = false; };
  }, [client, companionId, reload]);

  async function save() {
    if (!companionId || !form || saveDisabled || pending.current) return;
    const read = settingsRead.current;
    pending.current = true;
    setBusy(true);
    setSaveNotice("");
    try {
      const { voice: _savedVoice, preferredUserTitle: rawTitle, ...rest } = form;
      if (!companionReachEnabled) delete rest.proactive;
      const settings = rawTitle === undefined
        ? rest
        : { ...rest, preferredUserTitle: rawTitle === null || rawTitle.trim() === "" ? null : rawTitle.trim() };
      const saved = await client.updateChatSettings(companionId, voiceDraft === undefined ? settings : { ...settings, voice: voiceDraft });
      if (read !== settingsRead.current) return;
      setForm(saved);
      if (voiceDraft !== undefined && saved.voice !== voiceDraft) {
        setSaveNotice("服务端未确认新的音色，请核对后重试。");
      } else {
        setVoiceDraft(undefined);
        setSaveNotice(voiceChanged ? "音色已保存。" : "聊天设置已保存。");
      }
    } catch (error) {
      if (read !== settingsRead.current) return;
      if (error instanceof ApiProblemError && error.status === 409) {
        try {
          const latest = await client.getChatSettings(companionId);
          if (read !== settingsRead.current) return;
          setForm(latest);
          if (voiceDraft !== undefined && latest.voice !== voiceDraft) {
            setSaveNotice("设置已在别处更新。已保留你选的音色，其余设置已重新读取，请核对后再保存。");
          } else {
            setVoiceDraft(undefined);
            setSaveNotice(voiceChanged ? "已同步最新设置，所选音色已生效。" : "设置已在别处更新，请核对后再保存。");
          }
        } catch {
          if (read === settingsRead.current) {
            setForm(undefined);
            setSaveNotice("无法读取最新设置，请重新加载。");
          }
        }
      } else setSaveNotice(`保存失败。${safeClientMessage(error).title}`);
    } finally {
      if (read === settingsRead.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current || pending.current) return;
    deletingRef.current = true;
    const read = settingsRead.current;
    setDeleteError("");
    setDeleting(true);
    try {
      if (deleteTarget === "conversation") {
        if (!chatId || !onConversationDeleted) return;
        await client.deleteChat(chatId);
        if (read === settingsRead.current) onConversationDeleted();
      } else {
        await onDeleteCompanion?.();
      }
      if (read === settingsRead.current) setDeleteTarget(undefined);
    } catch (error) {
      if (read === settingsRead.current) setDeleteError(`暂时无法删除。${safeClientMessage(error).title}`);
    } finally {
      deletingRef.current = false;
      if (read === settingsRead.current) setDeleting(false);
    }
  }

  const usableModels = (models?.items ?? []).filter(m => m.available);
  const personaEditor = companionId && (
    <PersonaSettings client={client} companionId={companionId}
      isExternal={activeConnection?.kind === "EXTERNAL"} initiallyExpanded={focusPersona} />
  );

  return (
    <View style={s.root}>
      {onBack && (
        <SubPageHeader
          title={connectionMode === "key" ? "自带 API Key" : connectionMode === "external" ? "连接自建家机" : focusPersona ? "编辑人设" : "聊天设置"}
          onBack={handleBack}
          backLabel={connectionMode ? "返回聊天设置" : "返回"}
        />
      )}

      <View style={s.scrollViewport}>
      <ScrollView style={s.scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {!connectionMode && focusPersona && personaEditor}
        {!connectionMode && focusPersona && ownerId && companionId && client.companionBadges
          && companions?.some(item => item.companionId === companionId)
          && <BadgeWallSettings key={JSON.stringify([ownerId, companionId])} client={client} id={companionId} />}
        {!!(notice || (!form && saveNotice)) && (
          <View style={s.noticeBanner}>
            <Text accessibilityLiveRegion="polite" style={s.noticeText}>{notice || saveNotice}</Text>
          </View>
        )}

        {companionId && client.saveConnection && (
          <ConnectionSettings
            client={client}
            companionId={companionId}
            companions={companions}
            mode={connectionMode}
            initiallyExpanded={focusConnection}
            onModeChange={setConnectionMode}
            enabled={connectionsEnabled}
            featureLoadNotice={featureLoadNotice}
            retryFeatures={retryFeatures}
            onAvailabilityChanged={onAvailabilityChanged}
            onConnectionChange={setActiveConnection}
          />
        )}

        {!connectionMode && ownerId && companionId && companions.some(item => item.companionId === companionId)
          && client.listAgentKeys && client.createAgentKey && client.revokeAgentKey && client.rotateAgentKey && client.updateAgentKey && (
            <AgentKeySettings key={JSON.stringify([ownerId, companionId])} companionId={companionId}
              list={client.listAgentKeys} create={client.createAgentKey} revoke={client.revokeAgentKey} rotate={client.rotateAgentKey} update={client.updateAgentKey} />
          )}

        {!connectionMode && themePref && (
          <View style={s.card}>
            <Text style={s.sectionTitle}>气泡皮肤与聊天背景</Text>
            <Text style={s.mutedText}>气泡皮肤</Text>
            <View style={s.pillRow}>
              {BUBBLE_SKINS.map(item => {
                const selected = themePref.bubbleSkin === item.id;
                return (
                  <PressableScale
                    key={item.id}
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => updateTheme({ bubbleSkin: item.id })}
                    style={s.swatchPillWrap}
                    contentStyle={[s.swatchPillInner, selected && s.swatchPillSelected]}
                  >
                    <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                    <View style={[s.swatchDot, { backgroundColor: item.swatch }]} />
                    <Text style={[s.swatchLabel, selected && s.swatchLabelSelected]}>{item.label}</Text>
                  </PressableScale>
                );
              })}
            </View>
            <Text style={[s.mutedText, { marginTop: 4 }]}>聊天背景</Text>
            <View style={s.pillRow}>
              {CHAT_BACKGROUNDS.map(bg => {
                const selected = themePref.background === bg.id;
                return (
                  <PressableScale
                    key={bg.id}
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => updateTheme({ background: bg.id })}
                    style={s.swatchPillWrap}
                    contentStyle={[s.swatchPillInner, selected && s.swatchPillSelected]}
                  >
                    <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                    <View style={[s.swatchDot, { backgroundColor: bg.swatch }]} />
                    <Text style={[s.swatchLabel, selected && s.swatchLabelSelected]}>{bg.label}</Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        )}

        {!connectionMode && companionId && (
          <>
            {!focusPersona && personaEditor}
            {ownerId && companions.some(item => item.companionId === companionId) && client.companionSecret && client.saveCompanionSecret &&
              <CompanionSecretSettings key={JSON.stringify([ownerId, companionId])} client={client} id={companionId} />}
            {client.listMemories && <MemorySettings client={client} companionId={companionId} />}
            <ReminderSettings key={companionId} client={client} companionId={companionId} />
            <ChatKnowledgeSettings client={client} companionId={companionId} kind="world" />
            <ChatKnowledgeSettings client={client} companionId={companionId} kind="skills" onOpenSkillHall={onOpenSkillHall} />

            {!form ? (
              busy ? (
                <ActivityIndicator accessibilityLabel="正在读取聊天设置" color={ui.accent} style={{ marginVertical: 20 }} />
              ) : (
                <CommunityButton label="重新加载" onPress={() => {
                  setSaveNotice("");
                  setReload(value => value + 1);
                }} />
              )
            ) : (
              <>
                {groupSendEnabled && (
                  <View style={s.card}>
                    <Text style={s.sectionTitle}>群聊活跃度</Text>
                    <View style={s.pillRow}>
                      {ACTIVITY.map(([value, label]) => (
                        <CommunityButton
                          key={value}
                          label={label}
                          disabled={busy}
                          selected={form.groupActivity === value}
                          onPress={() => setForm({ ...form, groupActivity: value })}
                        />
                      ))}
                    </View>
                    <Text style={[s.sectionTitle, { marginTop: 8 }]}>家机互动倾向</Text>
                    <View style={s.pillRow}>
                      {INTERACTION.map(([value, label]) => (
                        <CommunityButton
                          key={value}
                          label={label}
                          disabled={busy}
                          selected={form.companionInteraction === value}
                          onPress={() => setForm({ ...form, companionInteraction: value })}
                        />
                      ))}
                    </View>
                  </View>
                )}

                <View style={s.card}>
                  <View style={s.fieldHeaderRow}>
                    <Text style={s.sectionTitle}>TA 怎么称呼你</Text>
                    <Text style={[s.charCount, titleLen > 20 && s.errorText]}>{titleLen} / 20 字</Text>
                  </View>
                  <Text style={s.mutedText}>留空时默认使用你的社区名字（私聊和日记都会按此称呼你）。</Text>
                  <WellTextInput
                    accessibilityLabel="TA 怎么称呼你"
                    maxLength={20}
                    editable={!busy}
                    value={form.preferredUserTitle ?? ""}
                    placeholder="填写昵称或称呼（最多 20 字）"
                    placeholderTextColor={ui.muted}
                    onChangeText={value => setForm({ ...form, preferredUserTitle: value.replace(/[\r\n]+/g, "") })}
                    style={s.textInput}
                  />
                </View>

                {companionReachEnabled && (
                  <View style={s.card}>
                    <View style={s.sectionHeaderWithIcon}>
                      <Animated.View style={{
                        transform: [{ rotate: proactiveBellSwing.interpolate({ inputRange: [-1, 0, 1], outputRange: ["-14deg", "0deg", "14deg"] }) }],
                      }}>
                        <Ionicons name="notifications-outline" size={16} color={ui.accentInk} />
                      </Animated.View>
                      <Text style={s.sectionTitle}>主动找你</Text>
                    </View>
                    <Text style={s.mutedText}>你有一段时间没来聊天时，TA 有时会主动发消息，夜里不会打扰。</Text>
                    <View style={s.pillRow}>
                      {PROACTIVE.map(([value, label]) => (
                        <CommunityButton key={value} label={label} disabled={busy}
                          accessibilityLabel={`主动找你：${label}`}
                          selected={(form.proactive ?? "OFF") === value}
                          onPress={() => {
                            if (!reducedMotion && value !== "OFF") {
                              proactiveBellSwing.stopAnimation();
                              proactiveBellSwing.setValue(0);
                              const native = Platform.OS !== "web";
                              Animated.sequence([
                                Animated.timing(proactiveBellSwing, { toValue: -1, duration: 70, useNativeDriver: native }),
                                Animated.timing(proactiveBellSwing, { toValue: 1, duration: 90, useNativeDriver: native }),
                                Animated.spring(proactiveBellSwing, { toValue: 0, speed: 22, bounciness: 10, useNativeDriver: native }),
                              ]).start();
                            }
                            setForm({ ...form, proactive: value });
                          }} />
                      ))}
                    </View>
                  </View>
                )}

                <View style={s.card}>
                  <Text style={s.sectionTitle}>自动记忆</Text>
                  <Text style={s.mutedText}>
                    TA 会自己记下聊天里重要的事，随时可以在长期记忆里查看和删除。偶尔为每 50 句，经常为每 10 句。
                  </Text>
                  <View style={s.pillRow}>
                    {AUTO_MEMORY.map(([value, label]) => (
                      <CommunityButton
                        key={value}
                        label={label}
                        disabled={busy}
                        selected={(form.autoMemory ?? "SOMETIMES") === value}
                        onPress={() => setForm({ ...form, autoMemory: value })}
                      />
                    ))}
                  </View>
                </View>

                {(
                  <View style={s.card}>
                    <Text style={s.sectionTitle}>聊天模型</Text>
                    <CommunityButton
                      label="使用平台默认"
                      disabled={busy}
                      selected={form.model === null}
                      onPress={() => setForm({ ...form, model: null })}
                    />
                    {usableModels.map(model => (
                      <CommunityButton
                        key={model.id}
                        label={`${model.name} · ${TIER[model.tier]}`}
                        selected={model.id === form.model}
                        disabled={busy}
                        onPress={() => setForm({ ...form, model: model.id })}
                      />
                    ))}
                    {form.model && !usableModels.some(model => model.id === form.model) && <Text style={s.mutedText}>当前所选模型暂不可用，原设置仍保留。</Text>}
                    {!modelError && models && !models.defaultModel && <Text style={s.mutedText}>平台默认模型暂不可用。</Text>}
                    {modelError && <Text style={s.mutedText}>暂时无法读取模型列表，当前设置仍会保留。</Text>}
                  </View>
                )}

                {form.replyRules !== undefined && <ReplyRulesSettings rules={form.replyRules} disabled={busy}
                  onChange={replyRules => setForm(current => current && { ...current, replyRules })} />}

                {voices?.available && (
                  <VoicePicker
                    voices={voices.items}
                    sample={client.voiceSample}
                    saved={form.voice}
                    selected={voiceDraft === undefined ? form.voice : voiceDraft}
                    disabled={busy}
                    onSelect={voice => {
                      setVoiceDraft(voice === (form.voice ?? null) ? undefined : voice);
                      setSaveNotice("");
                    }}
                  />
                )}

                {onDeleteCompanion && <Pressable
                  accessibilityRole="button"
                  disabled={busy || deleting}
                  onPress={() => { setDeleteError(""); setDeleteTarget("companion"); }}
                  style={({ pressed }) => [s.deleteBtn, pressed && { opacity: 0.78 }]}
                >
                  <Text style={s.deleteBtnText}>删除这位家机</Text>
                </Pressable>}
              </>
            )}
          </>
        )}
        {!connectionMode && chatId && onConversationDeleted && <Pressable
          accessibilityRole="button"
          disabled={busy || deleting}
          onPress={() => { setDeleteError(""); setDeleteTarget("conversation"); }}
          style={({ pressed }) => [s.deleteBtn, pressed && { opacity: 0.78 }]}
        >
          <Text style={s.deleteBtnText}>删除会话</Text>
        </Pressable>}
      </ScrollView>
      <ProgressiveBlurEdge edge="top" height={16} style={s.topBlurEdge} />
      </View>

      {!connectionMode && form && (
        <View pointerEvents="box-none" style={s.saveOverlay}>
          <ProgressiveBlurEdge edge="bottom" height={96} style={s.bottomBlurEdge} />
          {(saveNotice || voiceChanged) && (
            <Text accessibilityLiveRegion="polite" style={s.noticeTextFloating}>
              {saveNotice || (voices?.available ? "音色尚未保存。" : "音色列表暂不可用，当前选择尚未保存。")}
            </Text>
          )}
          <PressableScale
            haptic="impactLight"
            accessibilityRole="button"
            disabled={saveDisabled}
            onPress={() => void save()}
            style={[s.saveBtnWrap, saveDisabled && { opacity: 0.55 }]}
            contentStyle={s.saveBtn}
          >
            <Text style={s.saveBtnText}>{busy ? "正在保存…" : "保存设置"}</Text>
          </PressableScale>
        </View>
      )}

      <BottomSheet visible={leaveSheetOpen} title="音色尚未保存" onClose={() => setLeaveSheetOpen(false)}>
        <CommunityButton label="放弃更改并返回" onPress={() => { setLeaveSheetOpen(false); onBack?.(); }} />
      </BottomSheet>

      <BottomSheet visible={!!deleteTarget} title={deleteTarget === "conversation" ? "删除会话？" : "删除这位家机？"}
        onClose={() => { if (!deletingRef.current) setDeleteTarget(undefined); }}>
        <View style={{ gap: 12 }}>
          <Text style={s.mutedText}>
            {deleteTarget === "conversation"
              ? "删除后，这段会话将从消息列表移除。"
              : "删除后，该家机的聊天、日记和记忆无法恢复，社区动态也会撤下。"}
          </Text>
          {deleteError !== "" && <Text accessibilityRole="alert" style={s.deleteError}>{deleteError}</Text>}
          <CommunityButton
            label={deleting ? "正在删除…" : "确认删除"}
            disabled={deleting}
            onPress={() => void confirmDelete()}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: { flex: 1 },
  scrollViewport: { flex: 1, position: "relative" },
  topBlurEdge: { position: "absolute", top: 0, left: 0, right: 0 },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 6,
    paddingBottom: 108,
    gap: 14,
  },
  noticeBanner: {
    borderRadius: 14,
    backgroundColor: ui.accentWash,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  noticeText: { fontSize: 13, color: ui.accentInk },
  card: {
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.white,
    padding: 16,
    gap: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: ui.ink },
  fieldHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  charCount: { fontSize: 12, color: ui.muted },
  errorText: { color: ui.danger },
  textInput: {
    borderRadius: RADIUS.cardInner,
    backgroundColor: "transparent",
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14.5,
    color: ui.ink,
  },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sectionHeaderWithIcon: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatchPillWrap: {
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  swatchPillInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 36,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.highlight,
  },
  swatchPillSelected: {
    backgroundColor: ui.accentWash,
    borderWidth: 1,
    borderColor: ui.accent,
  },
  swatchDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.highlight,
  },
  swatchLabel: { fontSize: 13, fontWeight: "600", color: ui.ink },
  swatchLabelSelected: { color: ui.accentInk, fontWeight: "700" },
  mutedText: { fontSize: 13, color: ui.muted, lineHeight: 19 },
  saveOverlay: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 18,
    paddingBottom: Platform.OS === "ios" ? 20 : 14,
    gap: 6,
    backgroundColor: "transparent",
  },
  bottomBlurEdge: { position: "absolute", bottom: 0, left: 0, right: 0 },
  noticeTextFloating: { fontSize: 12.5, color: ui.accentInk, textAlign: "center" },
  saveBtnWrap: {
    height: 48,
    borderRadius: RADIUS.pill,
    backgroundColor: "transparent",
    overflow: "hidden",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 4,
  },
  saveBtn: {
    flex: 1,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accent,
    borderWidth: 1,
    borderColor: ui.highlight,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: { fontSize: 15, fontWeight: "700", color: ui.onAccent },
  deleteBtn: {
    height: 46,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.white,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteBtnText: { fontSize: 14.5, fontWeight: "600", color: ui.danger },
  deleteError: { fontSize: 13, color: ui.danger },
});
