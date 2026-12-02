import { WellTextInput } from "../components/NeumorphicWell";
import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { CompanionDays } from "../../../contracts/chat.ts";
import { safeClientMessage } from "../adapters/real-api";
import { makeIdempotencyKey, type ChatClient } from "../chat/client";
import { CommunityButton as Button, SecondaryHeading, useCommunityStyles } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { useSkin } from "../theme/SkinProvider";
import { AnniversaryPill } from "./AnniversaryPill";
import type { HomeScope } from "./keys";

const FIRSTS = {
  FIRST_MESSAGE: "第一次私聊", FIRST_ACTION: "第一次小家互动", FIRST_VOICE: "第一次语音",
  FIRST_DIARY: "第一篇日记", FIRST_POST: "第一条社区动态",
};

type Form = { kind: "add" | "marry" | "divorce" } | { kind: "delete"; id: string };

export function ImportantDaysScreen({ client, scope }: { client: ChatClient; scope: HomeScope }) {
  const s = useCommunityStyles();
  const { ui, typography } = useSkin();
  const [data, setData] = useState<CompanionDays>();
  const [loadError, setLoadError] = useState("");
  const [revision, reload] = useState(0);
  const [form, setForm] = useState<Form>();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  const command = useRef<string>(undefined);
  const id = scope.companionId;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    setLoadError("");
    void client.companionDays?.(id).then(value => { if (current) setData(value); })
      .catch(problem => { if (current) setLoadError(safeClientMessage(problem).title); });
    return () => { current = false; };
  }, [client, id, revision]);

  function open(next: Form) {
    setTitle("");
    setDate(data?.today ?? "");
    setError("");
    command.current = undefined;
    setForm(next);
  }

  const married = data?.items.some(item => item.kind === "MARRIED" && !item.endedOn);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= "1900-01-01"
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

  async function save() {
    if (!data || !form || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      switch (form.kind) {
        case "add":
          command.current ??= makeIdempotencyKey("day");
          await client.addCompanionDay?.(id, { title: title.trim(), date }, command.current);
          break;
        case "marry": await client.marry?.(id, { date }); break;
        case "divorce": await client.divorce?.(id); break;
        case "delete": await client.deleteCompanionDay?.(id, form.id); break;
      }
      if (!alive.current) return;
      setForm(undefined);
      reload(value => value + 1);
    } catch (problem) {
      if (alive.current) setError(safeClientMessage(problem).title);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return <>
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <SecondaryHeading title="纪念日" />
      <AnniversaryPill client={client} scope={scope} active />
      {loadError ? <>
        <Text accessibilityRole="alert" style={s.error}>{loadError}</Text>
        <Button label="重试" onPress={() => reload(value => value + 1)} />
      </> : !data ? <Text style={s.meta}>正在读取纪念日…</Text> : <>
        {data.items.length === 0 && data.firsts.length === 0 && <Text style={s.meta}>还没有纪念日。</Text>}
        {data.items.map(item => <View key={item.id} style={s.card}>
          <Text style={s.author}>{item.title ?? (item.kind === "MARRIED" ? "结婚" : "重要日子")}</Text>
          <Text style={[s.body, typography.diaryDate]}>{item.date}</Text>
          {item.endedOn && <Text style={s.meta}>于 {item.endedOn} 离婚</Text>}
          {item.kind === "CUSTOM" && client.deleteCompanionDay &&
            <Button label="删除" onPress={() => open({ kind: "delete", id: item.id })} />}
        </View>)}
        {data.firsts.map(item => <View key={item.kind} style={s.card}>
          <Text style={s.author}>{FIRSTS[item.kind] ?? "第一次"}</Text><Text style={[s.body, typography.diaryDate]}>{item.date}</Text>
        </View>)}
        <View style={s.row}>
          {client.addCompanionDay && <Button label="新增日子" onPress={() => open({ kind: "add" })} />}
          {married ? client.divorce && <Button label="离婚" onPress={() => open({ kind: "divorce" })} />
            : client.marry && <Button label="结婚" onPress={() => open({ kind: "marry" })} />}
        </View>
      </>}
    </ScrollView>
    <BottomSheet visible={!!form} title={form?.kind === "divorce" ? "确认离婚" : form?.kind === "marry" ? "登记结婚" : form?.kind === "delete" ? "删除重要日子" : "新增日子"}
      actions={<Button primary label={busy ? "正在保存…" : form?.kind === "divorce" ? "确认离婚" : form?.kind === "marry" ? "确认结婚" : form?.kind === "delete" ? "确认删除" : "保存"}
          disabled={busy || (form?.kind === "add" && (!title.trim() || !validDate))
            || (form?.kind === "marry" && (!validDate || date > (data?.today ?? "")))} onPress={() => void save()} />} avoidKeyboard onClose={() => { if (!pending.current) setForm(undefined); }}>
      <View style={s.card}>
        {form?.kind === "divorce" && <Text style={s.body}>确认后立即生效，历史记录会保留。</Text>}
        {form?.kind === "delete" && <Text style={s.body}>确认删除这个日子？</Text>}
        {form?.kind === "add" && <WellTextInput accessibilityLabel="日子名称" placeholder="日子名称"
          placeholderTextColor={ui.placeholder} style={s.input} value={title} maxLength={20} editable={!busy}
          onChangeText={value => { command.current = undefined; setTitle(value); }} />}
        {(form?.kind === "add" || form?.kind === "marry") &&
          <WellTextInput accessibilityLabel="日期（YYYY-MM-DD）" style={s.input} value={date} maxLength={10}
            editable={!busy} onChangeText={value => { command.current = undefined; setDate(value); }} />}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}

      </View>
    </BottomSheet>
  </>;
}
