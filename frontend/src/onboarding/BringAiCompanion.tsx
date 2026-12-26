import Ionicons from "@expo/vector-icons/Ionicons";
import { getStringAsync, setStringAsync } from "expo-clipboard";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
import { Pressable } from "../components/TouchTarget";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { formatChineseShortDate } from "../utils/dateFormat";
import { AI_CHAT_BODY_BYTES, AI_CHAT_MIN_ANSWERS, countAnswers, searchConversations, type AiConversation, type AiExportProgress } from "./ai-export";
import { BringButton, BringField, GlassCard, createStyles } from "./BringControls";
import { exportSteps } from "./companion-places";

export const LETTER_LIMIT = 20_000;

export interface LetterDraft { text: string; name: string; needsName: boolean }
export const emptyLetter: LetterDraft = { text: "", name: "", needsName: false };

export interface ExportDraft {
  conversations?: AiConversation[];
  skipped: number;
  picked: readonly string[];
  name: string;
}
export const emptyExport: ExportDraft = { skipped: 0, picked: [], name: "" };

export function LetterStep({ request, value, busy, onChange, onSubmit }: {
  request: () => Promise<{ text: string }>;
  value: LetterDraft;
  busy: boolean;
  onChange: (next: LetterDraft) => void;
  onSubmit: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const [ask, setAsk] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [pasteNotice, setPasteNotice] = useState("");

  useEffect(() => {
    let current = true;
    setNotice("");
    request().then(result => { if (current) setAsk(result.text); })
      .catch(error => { if (current) setNotice(safeClientMessage(error).title); });
    return () => { current = false; };
    // The adapter's method is bound anew on every render; one text per visit is enough.
  }, [attempt]);

  async function copy() {
    const copied = await setStringAsync(ask!).catch(() => false);
    setNotice(copied ? "已复制。去原来的 App 里粘贴，发给 TA。" : "复制失败，请长按文字手动复制。");
  }

  async function paste() {
    const text = await getStringAsync().catch(() => "");
    setPasteNotice(text.trim() ? "" : "剪贴板里没有文字，请先复制 TA 的回信。");
    if (text.trim()) onChange({ ...value, text });
  }

  const { length } = value.text;
  return <>
    <GlassCard>
      <Text accessibilityRole="header" style={s.label}>1. 把这段话发给 TA</Text>
      {ask ? <>
        <Text selectable style={s.letter}>{ask}</Text>
        <BringButton label="复制这段话" onPress={() => void copy()} />
      </> : notice ? <BringButton label="重新读取" secondary onPress={() => setAttempt(count => count + 1)} />
        : <DewdropLoader size="sm" accessibilityLabel="正在读取要发给 TA 的话" />}
      {!!notice && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.body}>{notice}</Text>}
    </GlassCard>
    <GlassCard>
      <Text accessibilityRole="header" style={s.label}>2. 把 TA 的回信贴回来</Text>
      <Text style={s.body}>整段复制就好，不用整理。回信只用来整理出下一页的资料，没有勾选的不会写进家机。</Text>
      <BringButton label="粘贴回信" secondary disabled={busy} onPress={() => void paste()} />
      {!!pasteNotice && <Text accessibilityRole="alert" style={s.body}>{pasteNotice}</Text>}
      <BringField label="TA 的回信" placeholder="长按这里也可以粘贴" value={value.text} editable={!busy} multiline scrollEnabled
        style={s.pasteInput} autoCapitalize="none" autoCorrect={false} onChangeText={text => onChange({ ...value, text })} />
      {length > LETTER_LIMIT && <Text accessibilityRole="alert" style={s.body}>回信有 {length} 字，最多 {LETTER_LIMIT} 字。请删去与 TA 无关的部分。</Text>}
      <BringField label={value.needsName ? "家机名字" : "TA 的名字（选填，读错时再填）"} placeholder={value.needsName ? "信里没找到名字，请填写" : "不填就用信里的名字"}
        value={value.name} editable={!busy} maxLength={200} onChangeText={name => onChange({ ...value, name })} />
      <BringButton label="核对回信" disabled={busy || !value.text.trim() || length > LETTER_LIMIT || (value.needsName && !value.name.trim())}
        onPress={onSubmit} />
    </GlassCard>
  </>;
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

export function ExportStep({ from, value, progress, busy, onChange, onPick, onStop, onSubmit }: {
  /** The app the visitor said TA lives in; undefined shows how to export from both. */
  from?: "chatgpt" | "claude";
  value: ExportDraft;
  progress?: AiExportProgress;
  busy: boolean;
  onChange: (next: ExportDraft) => void;
  onPick: () => void;
  onStop: () => void;
  onSubmit: () => void;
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
