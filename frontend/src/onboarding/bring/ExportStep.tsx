import Ionicons from "@expo/vector-icons/Ionicons";
import * as DocumentPicker from "expo-document-picker";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { DewdropLoader } from "../../components/DewdropLoader";
import { Pressable } from "../../components/TouchTarget";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { formatChineseShortDate } from "../../utils/dateFormat";
import { AI_CHAT_BODY_BYTES, AI_CHAT_MIN_ANSWERS, aiChatInput, aiExportMessage, countAnswers, readAiExport, searchConversations, type AiConversation, type AiExportProgress } from "../ai-export";
import { BringButton, BringField, GlassCard, createStyles } from "../BringControls";
import { exportSteps } from "../companion-places";
import { hasSetupChanges } from "../companion-setup";
import { openPickedFile, type PickedFile } from "../picked-file";
import type { BringShell } from "./shell";

interface ExportDraft {
  conversations?: AiConversation[];
  skipped: number;
  picked: readonly string[];
  name: string;
}
const emptyExport: ExportDraft = { skipped: 0, picked: [], name: "" };

/** 官方导出的对话: read on this phone, which takes a while; only what is picked is sent. */
export function useAiExport(shell: BringShell) {
  const { api, keys, mounted, run, say, openReview } = shell;
  const [aiExport, setAiExport] = useState(emptyExport);
  const [progress, setProgress] = useState<AiExportProgress>();
  const stopReading = useRef(false);

  function pickExport() {
    Keyboard.dismiss();
    void run(async () => {
      const pick = await DocumentPicker.getDocumentAsync({ multiple: true,
        type: ["application/zip", "application/x-zip-compressed", "application/json", "application/octet-stream"] });
      if (pick.canceled || !mounted.current) return;
      const files: PickedFile[] = [];
      stopReading.current = false;
      setProgress({ percent: 0, conversations: 0 });
      try {
        for (const asset of pick.assets) files.push(openPickedFile(asset));
        const { conversations, skipped } = await readAiExport(files, {
          onProgress: next => { if (mounted.current) setProgress(next); },
          stopped: () => stopReading.current || !mounted.current,
        });
        if (mounted.current) setAiExport(current => ({ ...emptyExport, name: current.name, conversations, skipped }));
      } catch (error) {
        if (mounted.current) say(aiExportMessage(error));
      } finally {
        for (const file of files) file.close();
        if (mounted.current) setProgress(undefined);
      }
    });
  }

  function submitExport() {
    Keyboard.dismiss();
    const chosen = new Set(aiExport.picked);
    const picked = aiExport.conversations?.filter(item => chosen.has(item.id)) ?? [];
    void run(async () => {
      const result = await api.createAiChatImport!(aiChatInput(aiExport.name, picked),
        keys.forRequest("ai-chat-import", [aiExport.name.trim(), picked.map(item => [item.id, item.total])]));
      if (!mounted.current) return;
      keys.complete("ai-chat-import");
      await openReview(result, "ai-chat");
    });
  }

  return {
    value: aiExport, progress,
    change: (next: ExportDraft) => { setAiExport(next); say(""); },
    pick: pickExport,
    stop: () => { stopReading.current = true; },
    submit: submitExport,
    dirty: hasSetupChanges(!!aiExport.conversations),
    clear: () => setAiExport(emptyExport),
  };
}

const PAGE = 20;

function days(conversation: AiConversation): string {
  const [from, to] = [conversation.from, conversation.to].map(at => at === undefined ? "" : formatChineseShortDate(new Date(at).toISOString()));
  return !to ? "没有日期" : from === to ? to : `${from} – ${to}`;
}

function ConversationRow({ item, checked, disabled, onPress }: { item: AiConversation; checked: boolean; disabled: boolean; onPress: () => void }) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress} style={s.conversation}>
    <Ionicons name={checked ? "checkbox" : "square-outline"} size={22} color={ui.accentInk} />
    <View style={s.flex}>
      <Text numberOfLines={2} style={s.label}>{item.title}</Text>
      <Text style={s.note}>{days(item)} · {item.total} 条消息</Text>
    </View>
  </Pressable>;
}

export function ExportStep({ from, exported: { value, progress, change: onChange, pick: onPick, stop: onStop, submit: onSubmit }, shell: { busy } }: {
  /** The app the visitor said TA lives in; undefined shows how to export from both. */
  from?: "chatgpt" | "claude";
  exported: ReturnType<typeof useAiExport>;
  shell: BringShell;
}) {
  const s = useThemedStyles(createStyles);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const wanted = useDeferredValue(query);
  const { conversations } = value;
  const found = useMemo(() => conversations && searchConversations(conversations, wanted), [conversations, wanted]);
  const picked = useMemo(() => {
    const ids = new Set(value.picked);
    return conversations?.filter(item => ids.has(item.id)) ?? [];
  }, [conversations, value.picked]);
  const answers = useMemo(() => countAnswers(picked), [picked]);
  const tooFew = picked.length > 0 && answers < AI_CHAT_MIN_ANSWERS;
  const trimmed = picked.reduce((sum, item) => sum + item.bytes, 0) > AI_CHAT_BODY_BYTES || picked.some(item => item.messages.length < item.total);
  const toggle = (id: string) => onChange({ ...value, picked: value.picked.includes(id) ? value.picked.filter(item => item !== id) : [...value.picked, id] });

  if (progress) return <GlassCard>
    <DewdropLoader size="sm" label={`正在手机上读取 ${progress.percent}%`} />
    <Text accessibilityLiveRegion="polite" style={s.body}>已找到 {progress.conversations} 个对话。文件大时要等一两分钟，请停在这一页。</Text>
    <BringButton label="停止读取" secondary onPress={onStop} />
  </GlassCard>;

  if (!found) return <GlassCard>
    {(from ? [from] : ["chatgpt", "claude"] as const).map(id => <Text key={id} style={s.body}>{exportSteps[id]}</Text>)}
    <Text style={s.body}>分成几个文件的，可以一次全选。文件只在手机上读，不会上传。读完由你挑出和 TA 的对话。</Text>
    <BringButton label="选择导出文件" disabled={busy} onPress={onPick} />
    <Text style={s.note}>支持 zip 压缩包，或解开后名字以 conversations 开头的 .json 文件。</Text>
  </GlassCard>;

  return <>
    <GlassCard>
      <Text accessibilityRole="header" style={s.label}>1. 挑出和 TA 的对话</Text>
      <Text style={s.body}>共 {conversations!.length} 个对话，从新到旧排列。{value.skipped > 0 && `另有 ${value.skipped} 个太大，手机读不下。`}</Text>
      <BringField label="查找" placeholder="搜标题，或你们说过的话" value={query} editable={!busy} autoCorrect={false}
        onChangeText={text => { setQuery(text); setShown(PAGE); }} />
      {found.slice(0, shown).map(item => <ConversationRow key={item.id} item={item} checked={value.picked.includes(item.id)}
        disabled={busy} onPress={() => toggle(item.id)} />)}
      {!found.length && <Text style={s.body}>没有找到。换个词试试，比如 TA 对你的称呼。</Text>}
      {found.length > shown && <BringButton label={`再看 ${Math.min(PAGE, found.length - shown)} 个`} secondary onPress={() => setShown(count => count + PAGE)} />}
      <BringButton label="换一个文件" secondary disabled={busy} onPress={onPick} />
    </GlassCard>
    <GlassCard>
      <Text accessibilityRole="header" style={s.label}>2. TA 叫什么</Text>
      <BringField label="家机名字" placeholder="平时怎么称呼 TA" value={value.name} editable={!busy} maxLength={200}
        onChangeText={name => onChange({ ...value, name })} />
      <Text accessibilityLiveRegion="polite" style={s.body}>
        {picked.length ? `已选 ${picked.length} 个对话，其中 TA 说了 ${answers} 条。` : "还没有选对话。"}
        {tooFew && `至少要有 TA 的 ${AI_CHAT_MIN_ANSWERS} 条回复。`}
        {trimmed && "内容超过 4 MB，会从最新的开始带，较早的留在手机上。"}
      </Text>
      <Text style={s.body}>只有选中的对话会发给平台，用来整理说话方式、示例和你提过的几件事。平台不保存对话原文。整理出的资料会先存成草稿等你核对，里面有几段你们真实说过的话；没有勾选的不会写进家机。</Text>
      <BringButton label="发送并整理" disabled={busy || !picked.length || tooFew || !value.name.trim()} onPress={onSubmit} />
    </GlassCard>
  </>;
}
