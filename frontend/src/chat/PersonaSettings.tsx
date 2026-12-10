import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, SafeAreaView,
  ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import type { CompanionPersona, PersonaWithExamplesInput } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { ChatClient } from "./client";

type PersonaField = keyof Omit<PersonaWithExamplesInput, "version">;
type Field = readonly [key: PersonaField, label: string, placeholder: string];

const FIELDS: readonly Field[] = [
  ["identitySummary", "简介", "TA 是谁、和你的基本背景…"],
  ["personaTraits", "性格", "性格特点、小习惯…"],
  ["speakingStyle", "说话风格", "语气、用词偏好…"],
  ["values", "在意的事", "看重的原则或珍视的事物…"],
  ["boundaries", "边界", "不希望 TA 说或做的事…"],
  ["aspirations", "向往", "TA 的心愿或期待…"],
  ["dialogueExamples", "示例对话", "写几句你说的话和 TA 可能的回应…"],
];

// Match the PUT contract: Unicode code points after trimming outer whitespace.
const personaCount = (text: string) => Array.from(text.trim()).length;
const fieldLimit = (field: PersonaField) => field === "dialogueExamples" ? 1500 : 600;
const PERSONA_WARNING_FRACTION = 0.9;

function personaRefusalMessage(reason?: string): string {
  switch (reason) {
    case "CREDENTIAL": return "这一栏里好像有密码或密钥，请去掉。";
    case "PRIVATE_DATA": return "这一栏里好像有邮箱或电话号码，请去掉（日期请写成 12月3日）。";
    case "INSTRUCTION": return "这一栏里有不能保存的指令，请换个说法。";
    case "LINK": return "这一栏里不能放链接。";
    default: return "这一栏包含不允许保存的内容，请修改后重试。";
  }
}

export function PersonaSettings({ client, companionId, isExternal = false }: {
  client: ChatClient;
  companionId: string;
  isExternal?: boolean;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [persona, setPersona] = useState<CompanionPersona>();
  const [field, setField] = useState<Field>();
  const [loadError, setLoadError] = useState("");
  const generation = useRef(0);
  const getPersona = client.getPersona;
  const savePersona = client.savePersona;

  const load = useCallback(async () => {
    if (!getPersona) return;
    const request = ++generation.current;
    setLoadError("");
    try {
      const loaded = await getPersona(companionId);
      if (request === generation.current) setPersona(loaded);
    } catch (error) {
      if (request === generation.current) setLoadError(safeClientMessage(error).title);
    }
  }, [companionId, getPersona]);

  useEffect(() => {
    setPersona(undefined);
    setField(undefined);
    void load();
    return () => { generation.current++; };
  }, [load]);

  if (!getPersona || !savePersona) return null;

  async function saveField(key: PersonaField, value: string): Promise<string | undefined> {
    if (!persona || !savePersona || !getPersona) return "暂时无法保存，请重试。";
    const request = generation.current;
    try {
      const updated = await savePersona(companionId, { version: persona.version, [key]: value });
      if (request === generation.current) setPersona(updated);
    } catch (error) {
      if (error instanceof ApiProblemError && error.status === 422 && error.code === "PERSONA_REFUSED") {
        return personaRefusalMessage(error.reason);
      }
      if (error instanceof ApiProblemError && error.status === 409) {
        try {
          const latest = await getPersona(companionId);
          if (request === generation.current) setPersona(latest);
          if (latest.version !== persona.version) return "已读取最新人设。此处的编辑仍保留，确认后可再次保存。";
        } catch {
          return "暂时无法读取最新人设，请重试。";
        }
      }
      return safeClientMessage(error).title;
    }
  }

  if (!persona) {
    return loadError
      ? <GlassEmptyState icon="cloud-offline-outline" title={loadError} actionLabel="重试" onAction={() => void load()} compact />
      : <DewdropLoader size="sm" accessibilityLabel="正在读取家机说明" />;
  }

  return <View style={s.previews}>
    {isExternal && <Text style={s.previewMuted}>此处人设仅在使用平台模型写日记和发动态时参考。</Text>}
    {FIELDS.map(item => {
      const [key, label] = item;
      const value = persona[key] ?? "";
      const hasText = value.trim().length > 0;
      return <Pressable key={key} accessibilityRole="button" accessibilityHint={`编辑${label}`}
        onPress={() => setField(item)} style={({ pressed }) => [s.previewCard, pressed && s.pressed]}>
        <LiquidGlassSurface glass blur={false} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        <View style={s.previewHeader}>
          <Text accessibilityRole="header" style={s.previewTitle}>{label}</Text>
          <PersonaCounter label={label} count={personaCount(value)} limit={fieldLimit(key)} />
          <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
        </View>
        <Text numberOfLines={3} style={hasText ? s.previewText : s.previewMuted}>{hasText ? value : "尚未填写"}</Text>
      </Pressable>;
    })}
    {field && <PersonaFieldEditor key={field[0]} field={field} initialValue={persona[field[0]] ?? ""}
      onClose={() => setField(undefined)} onSave={value => saveField(field[0], value)} />}
  </View>;
}

function PersonaFieldEditor({ field: [key, label, placeholder], initialValue, onSave, onClose }: {
  field: Field;
  initialValue: string;
  onSave: (value: string) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const { skin, ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const original = useRef(initialValue);
  const pending = useRef(false);
  const discardOnDismiss = useRef(false);
  const [draft, setDraft] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState("");
  const count = personaCount(draft);
  const limit = fieldLimit(key);
  const overLimit = count > limit;

  function close() {
    Keyboard.dismiss();
    onClose();
  }

  function back() {
    if (pending.current) return;
    if (draft.trim() === original.current.trim()) close();
    else {
      Keyboard.dismiss();
      setConfirmDiscard(true);
    }
  }

  async function finish() {
    if (pending.current || overLimit) return;
    Keyboard.dismiss();
    if (draft.trim() === original.current.trim()) {
      onClose();
      return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    const failure = await onSave(draft);
    pending.current = false;
    if (failure) {
      setSaving(false);
      setError(failure);
    } else onClose();
  }

  return <Modal presentationStyle="fullScreen" animationType={reducedMotion ? "none" : "slide"}
    onRequestClose={back} onShow={() => input.current?.focus()}>
    <SafeAreaView style={s.page} accessibilityViewIsModal>
      <View style={s.editorHeader}>
        <PressableScale accessibilityRole="button" accessibilityLabel="返回人设列表"
          onPress={back} disabled={saving} style={s.headerBack} contentStyle={s.headerBackInner} haptic="selection">
          <LiquidGlassSurface glass tint={skin.isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={19} color={ui.ink} />
        </PressableScale>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.headerCenter]}>
          <Text accessibilityRole="header" numberOfLines={1} style={s.editorTitle}>{label}</Text>
        </View>
        {saving ? <DewdropLoader size="sm" accessibilityLabel="正在保存人设" />
          : <CommunityButton label="完成" primary disabled={overLimit} onPress={() => void finish()} />}
      </View>

      <KeyboardAvoidingView style={s.editorBody} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <TextInput ref={input} accessibilityLabel={label} multiline textAlignVertical="top" scrollEnabled
          editable={!saving} value={draft} placeholder={placeholder} placeholderTextColor={ui.muted}
          onChangeText={value => { setDraft(value); if (error) setError(""); }}
          style={s.input} />
        {overLimit && <Text accessibilityRole="alert" style={s.error}>超出 {count - limit} 字，缩短后可保存。</Text>}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        {/* Keep the native dismissal gesture beside the editor so the text view owns its scroll. */}
        <ScrollView style={s.counterLane} contentContainerStyle={s.counterLaneContent}
          alwaysBounceVertical={Platform.OS === "ios"} keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Pressable accessibilityRole="button" accessibilityHint="收起键盘"
            onPress={Keyboard.dismiss} style={s.counterHitArea}>
            <PersonaCounter label={label} count={count} limit={limit} />
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
      <GlassConfirmSheet visible={confirmDiscard} title="丢弃本次编辑？" message="本次修改尚未保存。"
        danger confirmLabel="丢弃" cancelLabel="继续编辑"
        onClose={() => setConfirmDiscard(false)} onConfirm={() => {
          if (Platform.OS !== "ios") { close(); return; }
          discardOnDismiss.current = true;
          setConfirmDiscard(false);
        }} onDismiss={() => {
          if (discardOnDismiss.current) close();
        }} />
    </SafeAreaView>
  </Modal>;
}

function PersonaCounter({ label, count, limit }: { label: string; count: number; limit: number }) {
  const s = useThemedStyles(createStyles);
  const warning = count >= Math.ceil(limit * PERSONA_WARNING_FRACTION);
  return <Text accessibilityLabel={`${label}字数，${count} 字，上限 ${limit} 字`}
    style={[s.count, warning && s.countWarning]}>{count} / {limit}</Text>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  previews: { gap: SPACING.gridGap },
  previewCard: { padding: SPACING.gridGap, gap: SPACING.concentricPadding },
  pressed: { opacity: 0.75 },
  previewHeader: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  previewTitle: { flex: 1, color: ui.ink, fontSize: 14, fontWeight: "600" },
  previewText: { color: ui.ink, fontSize: 14, lineHeight: 20 },
  previewMuted: { color: ui.muted, fontSize: 13, lineHeight: 19 },
  page: { flex: 1, backgroundColor: ui.background[0] },
  editorHeader: { minHeight: 56, paddingHorizontal: CHROME.screenInset, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerBack: { width: 44, height: 44 },
  headerBackInner: { flex: 1, alignItems: "center", justifyContent: "center" },
  headerCenter: { alignItems: "center", justifyContent: "center" },
  editorTitle: { color: ui.ink, fontSize: 17, fontWeight: "700" },
  editorBody: { flex: 1, minHeight: 0, paddingHorizontal: CHROME.screenInset },
  input: { flex: 1, minHeight: 0, padding: SPACING.concentricPadding, color: ui.ink, fontSize: 16, lineHeight: 24 },
  counterLane: { flexGrow: 0 },
  counterLaneContent: { alignItems: "stretch" },
  counterHitArea: { minHeight: 44, justifyContent: "center", alignItems: "flex-end", paddingHorizontal: SPACING.concentricPadding },
  count: { color: ui.muted, fontSize: 11.5, fontVariant: ["tabular-nums"] },
  countWarning: { color: ui.danger },
  error: { color: ui.danger, fontSize: 13, paddingHorizontal: SPACING.concentricPadding },
});
