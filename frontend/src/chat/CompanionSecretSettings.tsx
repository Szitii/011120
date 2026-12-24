import { useEffect, useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { phraseIssue } from "./settings-details";
import { ApiProblemError, commonRefusal, safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { WellTextInput } from "../components/NeumorphicWell";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { ChatClient } from "./client";

export function CompanionSecretSettings({ client, id }: { client: ChatClient; id: string }) {
  const { ui } = useSkin();
  const [stored, setStored] = useState<boolean>();
  const [phrase, setPhrase] = useState("");
  const [meaning, setMeaning] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [attempt, retry] = useState(0);
  const pending = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let current = true;
    setError("");
    void client.companionSecret?.(id).then(value => {
      if (!current) return;
      setStored(value.phrase !== null);
      setPhrase(value.phrase ?? "");
      setMeaning(value.meaning ?? "");
    }).catch(problem => { if (current) setError(safeClientMessage(problem).title); });
    return () => { current = false; active.current = false; };
  }, [attempt, client, id]);

  const issue = phraseIssue(phrase, meaning);
  async function save(clear: boolean) {
    if (!clear && (issue || !phrase.trim())) return;
    if (stored === undefined || pending.current || !client.saveCompanionSecret) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await client.saveCompanionSecret(id, clear ? { phrase: null } : { phrase: phrase.trim(), meaning: meaning.trim() || null });
      if (!active.current) return;
      setStored(value.phrase !== null);
      setPhrase(value.phrase ?? "");
      setMeaning(value.meaning ?? "");
      setConfirm(false);
      Keyboard.dismiss();
    } catch (problem) {
      if (active.current) { setConfirm(false); setError(!clear && problem instanceof ApiProblemError && [400, 422].includes(problem.status) && !commonRefusal(problem)
        ? "请检查暗号和含义，不要包含密码、密钥或操作指令。" : safeClientMessage(problem).title); }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  if (stored === undefined) return error
    ? <GlassEmptyState icon="lock-closed-outline" title={error} actionLabel="重试" onAction={() => retry(value => value + 1)} compact />
    : <DewdropLoader size="sm" accessibilityLabel="正在读取暗号" />;

  const input = { color: ui.ink, minHeight: 44, paddingHorizontal: SPACING.gridGap };
  return <>
    <Text style={{ color: ui.muted }}>暗号和含义会随一对一对话提供给模型。请勿填写真实密码或密钥。</Text>
    <WellTextInput accessibilityLabel="暗号" placeholder="暗号" placeholderTextColor={ui.placeholder}
      secureTextEntry style={input} editable={!busy} value={phrase} onChangeText={value => { setError(""); setPhrase(value); }} />
    <WellTextInput accessibilityLabel="暗号含义" placeholder="含义（选填）" placeholderTextColor={ui.placeholder}
      style={input} editable={!busy} value={meaning} onChangeText={value => { setError(""); setMeaning(value); }} />
    {!!issue && <Text style={{ color: ui.danger }}>{issue}</Text>}
    {!!error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
    <View style={{ gap: SPACING.concentricPadding }}>
      <CommunityButton label="保存暗号" primary disabled={busy || !!issue || !phrase.trim()} onPress={() => void save(false)} />
      {stored && <CommunityButton label="移除暗号" disabled={busy} onPress={() => { Keyboard.dismiss(); setConfirm(true); }} />}
    </View>
    {busy && !confirm && <DewdropLoader size="sm" />}
    <GlassConfirmSheet visible={confirm} title="移除暗号？" message="移除后，家机将无法通过这个暗号识别你。"
      danger confirmLabel="移除" busy={busy} onClose={() => setConfirm(false)} onConfirm={() => void save(true)} />
  </>;
}
