import Ionicons from "@expo/vector-icons/Ionicons";
import { useRef, useState, type ComponentRef } from "react";
import {
  Keyboard, Modal, Platform, SafeAreaView,
  ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { CompanionPersona } from "../../../contracts/chat";
import { ApiProblemError } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { TopGlassToast } from "../components/TopGlassToast";
import { PressableScale } from "../components/PressableScale";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { ChatClient } from "./client";
import { personaConflict, personaCount, personaLimit, personaPatch, readPersonaText, type PersonaField } from "./persona-content";
import type { SettingsResource } from "./useSettingsResource";

type SaveFailure = { message: string; version?: number };
type Field = readonly [key: PersonaField, label: string, placeholder: string];

const FIELDS: readonly Field[] = [
  ["body", "人设正文", "比如，平时话少，聊起电影就停不下来。我们意见不同时，会直接说自己的看法。"],
  ["dialogueExamples", "示例对话", "例如：\n我：今天又错过末班车了。\n你：又是那班差两分钟的？"],
];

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

export function PersonaSettings({ client, companionId, resource, isExternal = false }: {
  client: ChatClient;
  companionId: string;
  resource: SettingsResource<CompanionPersona>;
  isExternal?: boolean;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [field, setField] = useState<Field>();
  const { data: persona, setData: setPersona } = resource;
  const { getPersona, savePersona } = client;

  if (!getPersona || !savePersona) return null;

  async function saveField(key: PersonaField, value: string, version: number): Promise<SaveFailure | undefined> {
    if (!savePersona || !getPersona) return { message: "暂时无法保存，请重试。" };
    const patch = personaPatch(key, value, version);
    if (!patch) return { message: "超出字数上限，缩短后可保存。" };
    try {
      const updated = await savePersona(companionId, patch);
      setPersona(updated);
    } catch (error) {
      if (error instanceof ApiProblemError && error.status === 422 && error.code === "PERSONA_REFUSED") {
        return { message: personaRefusalMessage(error.reason) };
      }
      if (error instanceof ApiProblemError && error.status === 409) {
        try {
          const latest = await getPersona(companionId);
          setPersona(latest);
          const conflict = personaConflict(latest, key, value, version);
          if (conflict.kind === "saved") return;
          if (conflict.kind === "new-version") return {
            version: conflict.version, message: "已读取最新版本，你的编辑还在。再次点「完成」会用此处内容更新这一项。",
          };
          return { message: "暂时保存太频繁，你的编辑还在，请稍后重试。" };
        } catch {
          return { message: "暂时无法读取最新人设，你的编辑还在，请重试。" };
        }
      }
      return { message: "暂时保存不了，你的编辑还在，请重试。" };
    }
  }

  if (!persona) {
    return resource.error
      ? <GlassEmptyState icon="cloud-offline-outline" title={resource.error} actionLabel="重试" onAction={resource.retry} compact />
      : <DewdropLoader size="sm" accessibilityLabel="正在读取家机说明" />;
  }

  const text = readPersonaText(persona);
  const allEmpty = !text.body.trim() && !text.dialogueExamples.trim();
  return <View style={s.previews}>
    {isExternal && <Text style={s.previewMuted}>家机使用外部连接时，此处的人设用于平台模型写日记和动态。外部家机的对话人设由你的连接决定。</Text>}
    {allEmpty && <Text style={s.previewMuted}>还没有填写人设，写下性格和说话方式，让回应更贴近你的期待。</Text>}
    {FIELDS.map(item => {
      const [key, label] = item;
      const value = text[key];
      const hasText = value.trim().length > 0;
      return <Pressable key={key} accessibilityRole="button" accessibilityHint={`编辑${label}`}
        onPress={() => setField(item)} style={({ pressed }) => [s.previewCard, pressed && s.pressed]}>
        <LiquidGlassSurface glass blur={false} variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        <View style={s.previewHeader}>
          <Text accessibilityRole="header" style={s.previewTitle}>{label}</Text>
          <PersonaCounter label={label} count={personaCount(value)} limit={personaLimit(key)} />
          <Ionicons name="chevron-forward" size={15} color={ui.secondaryIcon} />
        </View>
        <Text numberOfLines={3} style={hasText ? s.previewText : s.previewMuted}>{hasText ? value : key === "body" ? "还没有填写人设，点这里编辑。" : "还没有示例对话，点这里添加。"}</Text>
      </Pressable>;
    })}
    {field && <PersonaFieldEditor key={field[0]} field={field} initialValue={text[field[0]]} initialVersion={persona.version}
      onClose={() => setField(undefined)} onSave={(value, version) => saveField(field[0], value, version)} />}
  </View>;
}

function PersonaFieldEditor({ field: [key, label, placeholder], initialValue, initialVersion, onSave, onClose }: {
  field: Field;
  initialValue: string;
  initialVersion: number;
  onSave: (value: string, version: number) => Promise<SaveFailure | undefined>;
  onClose: () => void;
}) {
  const { skin, ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const original = useRef(initialValue);
  const version = useRef(initialVersion);
  const pending = useRef(false);
  const discardOnDismiss = useRef(false);
  const [draft, setDraft] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const count = personaCount(draft);
  const limit = personaLimit(key);
  const overLimit = count > limit;
  const hasChanges = draft.trim() !== original.current.trim();

  function close() {
    Keyboard.dismiss();
    onClose();
  }

  function back() {
    if (pending.current) return;
    if (!hasChanges) close();
    else {
      Keyboard.dismiss();
      setConfirmDiscard(true);
    }
  }

  async function finish() {
    if (pending.current) return;
    if (!hasChanges) { close(); return; }
    if (overLimit) return;
    Keyboard.dismiss();
    pending.current = true;
    setSaving(true);
    setError("");
    setToast("");
    const failure = await onSave(draft, version.current);
    pending.current = false;
    if (failure) {
      setSaving(false);
      if (failure.version !== undefined) version.current = failure.version;
      setError(failure.message);
      setToast(failure.version === undefined ? failure.message : "已读取最新版本，编辑内容已保留。");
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
          : <CommunityButton label="完成" primary disabled={overLimit && hasChanges} onPress={() => void finish()} />}
      </View>

      <KeyboardSafeFormView fixedContent><View style={s.editorBody}>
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
      </View></KeyboardSafeFormView>
      <TopGlassToast message={toast || undefined} topOffset={60} />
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
