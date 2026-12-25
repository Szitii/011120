import { getStringAsync, setStringAsync } from "expo-clipboard";
import { useEffect, useState } from "react";
import { Keyboard, Text } from "react-native";
import { safeClientMessage } from "../../api/errors";
import { DewdropLoader } from "../../components/DewdropLoader";
import { useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, GlassCard, createStyles } from "../BringControls";
import { hasSetupChanges } from "../companion-setup";
import type { BringShell } from "./shell";

const LETTER_LIMIT = 20_000;

interface LetterDraft { text: string; name: string; needsName: boolean }
const emptyLetter: LetterDraft = { text: "", name: "", needsName: false };

/** 搬家信: what TA answered to the letter, kept while its review is gone through. */
export function useLetter(shell: BringShell) {
  const { api, keys, mounted, run, say, openReview } = shell;
  const [letter, setLetter] = useState(emptyLetter);

  function submitLetter() {
    Keyboard.dismiss();
    const input = { text: letter.text.trim(), ...(letter.name.trim() ? { name: letter.name.trim() } : {}) };
    void run(async () => {
      const result = await api.createLetterImport!(input, keys.forRequest("letter-import", input));
      if (!mounted.current) return;
      keys.complete("letter-import");
      await openReview(result, "letter");
    });
  }

  return {
    value: letter,
    change: (next: LetterDraft) => { setLetter(next); say(""); },
    submit: submitLetter,
    /** The letter does not say what TA is called. */
    askForName: () => setLetter(current => ({ ...current, needsName: true })),
    dirty: hasSetupChanges(letter.text, letter.name),
    clear: () => setLetter(emptyLetter),
  };
}

export function LetterStep({ letter: { value, change: onChange, submit: onSubmit }, shell: { api, busy } }: { letter: ReturnType<typeof useLetter>; shell: BringShell }) {
  const s = useThemedStyles(createStyles);
  const [ask, setAsk] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [pasteNotice, setPasteNotice] = useState("");

  useEffect(() => {
    let current = true;
    setNotice("");
    api.letterRequest!().then(result => { if (current) setAsk(result.text); })
      .catch(error => { if (current) setNotice(safeClientMessage(error).title); });
    return () => { current = false; };
    // One text per visit is enough.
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
