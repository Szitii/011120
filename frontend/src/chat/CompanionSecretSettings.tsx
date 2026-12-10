import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { safeClientMessage } from "../adapters/real-api";
import { CommunityButton as Button, useCommunityStyles } from "../community/components";
import { WellTextInput } from "../components/NeumorphicWell";
import { BottomSheet } from "../components/BottomSheet";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { ChatClient } from "./client";

export function CompanionSecretSettings({ client, id }: { client: ChatClient; id: string }) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [stored, setStored] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [meaning, setMeaning] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const pending = useRef(false);

  useEffect(() => {
    if (!open || !client.companionSecret) return;
    let current = true;
    setError("");
    void client.companionSecret(id).then(value => {
      if (!current) return;
      setStored(value.phrase !== null);
      setPhrase(value.phrase ?? "");
      setMeaning(value.meaning ?? "");
      setLoaded(true);
    }).catch(problem => { if (current) setError(safeClientMessage(problem).title); });
    return () => { current = false; };
  }, [attempt, client, id, open]);

  function close() {
    setOpen(false);
    setLoaded(false);
    setStored(false);
    setError("");
    setPhrase("");
    setMeaning("");
  }

  async function save(clear: boolean) {
    if (!loaded || pending.current || !client.saveCompanionSecret) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await client.saveCompanionSecret(id, clear ? { phrase: null } : { phrase: phrase.trim(), meaning: meaning.trim() || null });
      close();
    } catch (problem) { setError(safeClientMessage(problem).title); }
    finally { pending.current = false; setBusy(false); }
  }

  return <>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="私密暗号"
      onPress={() => setOpen(true)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        borderRadius: RADIUS.cardOuter,
        backgroundColor: ui.white,
        paddingHorizontal: 16,
        paddingVertical: 14,
        minHeight: 52,
      }}
    >
      <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 15.5, fontWeight: "700", color: ui.ink }}>私密暗号</Text>
          <Text numberOfLines={1} style={{ fontSize: 12, color: ui.muted }}>设置你和家机之间的暗号</Text>
        </View>
      <Ionicons name="chevron-forward" size={17} color={ui.secondaryIcon} />
    </Pressable>
    <BottomSheet visible={open} title="私密暗号" avoidKeyboard onClose={() => { if (!pending.current) close(); }}
      actions={loaded && <>
        <Button label="保存暗号" primary disabled={busy || !phrase.trim()} onPress={() => void save(false)} />
        {stored && <Button label="移除暗号" disabled={busy} onPress={() => void save(true)} />}
      </>}>
      <View style={s.card}>
        <Text style={s.meta}>暗号只用于和这台家机的一对一私聊。请勿使用真实密码或密钥。</Text>
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        {loaded ? <>
          <WellTextInput accessibilityLabel="暗号" placeholder="暗号" placeholderTextColor={ui.placeholder}
            secureTextEntry style={s.input} maxLength={40} editable={!busy} value={phrase} onChangeText={setPhrase} />
          <WellTextInput accessibilityLabel="暗号含义" placeholder="含义（选填）" placeholderTextColor={ui.placeholder}
            style={s.input} maxLength={200} editable={!busy} value={meaning} onChangeText={setMeaning} />
        </> : error ? <Button label="重试" onPress={() => retry(value => value + 1)} /> : <Text style={s.meta}>正在读取暗号…</Text>}
      </View>
    </BottomSheet>
  </>;
}
