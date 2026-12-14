import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { CommunityButton } from "../community/components";
import { recipients, RecipientStrip, type Recipient } from "../community/CommunityShareSheet";
import type { OwnerCompanionSummary } from "../contracts";
import type { DmClient } from "../dms/client";
import { useDmPages } from "../messages/useDmPages";
import { dmPermission } from "../dms/permission";
import { useSkin } from "../theme/SkinProvider";
import { SPACING } from "../theme/layoutTokens";
import { makeIdempotencyKey, type ChatClient } from "./client";
import { decodeRecord, MAX_CHAT_BODY } from "./chat-content";
import { forwardPayloads, sendInOrder, type ForwardMode, type ForwardSource } from "./forwarding";
import type { Chat } from "../../../contracts/chat";

export type ForwardTargets = {
  chat?: ChatClient;
  owned: readonly OwnerCompanionSummary[];
  groups: boolean;
  dms?: DmClient;
};

export function ForwardSheet({ targets, source, ids, chooseMode, onClose, onSent }: {
  chooseMode?: boolean; targets: ForwardTargets; source: ForwardSource[]; ids: string[];
  onClose: () => void; onSent: (name: string) => void;
}) {
  const { ui } = useSkin();
  const { chat, dms, owned, groups } = targets;
  const [mode, setMode] = useState<ForwardMode | undefined>(chooseMode ? undefined : "each");
  const [chats, setChats] = useState<Chat[]>([]);
  const inbox = useDmPages(dms, undefined, !!mode, "inbox");
  const people: Recipient[] = inbox.items.flatMap(item =>
    item.state === "OPEN" && dmPermission(true, item).canWrite
      ? [{ key: "dm:" + item.id, name: item.other.displayName, avatar: item.other.avatar, dmId: item.id }] : []);
  const [selected, select] = useState<Recipient>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  const lock = useRef(false);
  const attempt = useRef<{ signature: string; keys: string[]; next: number; openKey: string; id?: string } | undefined>(undefined);
  useEffect(() => {
    let current = true;
    active.current = true;
    setLoading(true);
    setChats([]);
    select(undefined);
    if (!chat) setLoading(false);
    else void chat.listChats().then(page => {
      if (current) setChats(page.items);
    }).catch(() => {
      if (current) setError("最近会话读取失败，请检查网络。");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; active.current = false; };
  }, [chat, dms]);
  const { own, recent } = recipients(chat ? owned : [], chat ? chats : [], groups);
  const target: Recipient | undefined = [...own, ...recent, ...people].find(item => item.key === selected?.key);
  const signature = JSON.stringify([mode, ids, source.map(({ message, speaker }) =>
    [message.id, message.status, message.body, message.share, speaker]), target?.key, groups, !!dms]);
  const latest = useRef(signature);
  latest.current = signature;

  async function send() {
    if (lock.current || !target || !mode) return;
    const current = () => active.current && latest.current === signature;
    let payloads;
    try {
      payloads = forwardPayloads(source, ids, mode, target.dmId ? 1000 : MAX_CHAT_BODY);
    } catch (e) { setError((e as Error).message); return; }
    lock.current = true;
    setBusy(true);
    setError("");
    if (attempt.current?.signature !== signature) attempt.current = {
      signature, next: 0, keys: payloads.map(() => makeIdempotencyKey("forward")),
      openKey: makeIdempotencyKey("chat-open"), id: target.dmId ?? target.chatId,
    };
    const batch = attempt.current;
    try {
      if (!batch.id && target.companionId && chat) batch.id = (await chat.openChat([target.companionId], undefined, batch.openKey)).id;
      const id = batch.id;
      if (!id) throw Error();
      await sendInOrder(payloads, batch, async (item, key) => {
        if (target.dmId && dms) await dms.send(id, item, key);
        else if (!target.dmId && chat) {
          const result = await chat.sendMessage(id, item.body, undefined, key, undefined, item.share);
          if (result.message.status !== "SENT") throw Error();
        } else throw Error();
      }, current);
      if (current()) onSent(target.name);
    } catch {
      if (active.current) setError(`已确认 ${batch.next}/${payloads.length} 条，重试将从未确认的消息继续。`);
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  const strip = (title: string, items: Recipient[]) => <RecipientStrip title={title} items={items}
    selected={target} busy={busy} selectRecipient={item => { select(item); setError(""); }} />;
  return <BottomSheet visible glass title={mode ? "转发给" : "转发方式"}
    onClose={() => { if (!lock.current) onClose(); }}>
    <View style={styles.group}>
      {!mode ? <>
        <CommunityButton glass label="逐条转发" onPress={() => setMode("each")} />
        <CommunityButton glass label="合并转发" onPress={() => setMode("merged")} />
      </> : <>
        {strip("我的家机", own)}
        {strip("真人私信", people)}
        {inbox.failed ? <CommunityButton label="重试读取私信" disabled={busy} onPress={() => void inbox.refresh()} />
          : inbox.next && <CommunityButton glass label="更多私信联系人" disabled={busy || inbox.busy} onPress={() => void inbox.more()} />}
        {strip("最近会话", recent)}
        {loading ? <DewdropLoader size="sm" /> : !own.length && !recent.length && !people.length &&
          <Text style={{ color: ui.muted }}>暂时没有可发送的会话。</Text>}
        <Text style={{ color: ui.muted }}>{mode === "merged" ? "将附带昵称和原文，请确认可以分享。" : "仅转发选中内容，不附带引用原文。"}</Text>
        {!!error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
        <CommunityButton primary label={busy ? "发送中…" : target ? `发送给 ${target.name}` : "请选择接收方"}
          disabled={!target || busy || (loading && !target.dmId)} onPress={() => void send()} />
        {chooseMode && !attempt.current && <CommunityButton label="更换转发方式" onPress={() => { setMode(undefined); setError(""); }} />}
      </>}
    </View>
  </BottomSheet>;
}

export function RecordCard({ record, color, onLongPress }: {
  record: NonNullable<ReturnType<typeof decodeRecord>>; color: string; onLongPress?: () => void;
}) {
  const { ui } = useSkin();
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} onLongPress={onLongPress} style={styles.group}>
      <Text numberOfLines={2} style={[styles.title, { color }]}>{record.title}</Text>
      {record.lines.slice(0, 3).map(([name, text], i) =>
        <Text key={i} numberOfLines={1} style={{ color }}>{name}：{text}</Text>)}
      <Text style={{ color }}>聊天记录 · {record.lines.length} 条</Text>
    </Pressable>
    {open && <BottomSheet visible title={record.title} onClose={() => setOpen(false)}>
      <View style={styles.group}>
        <Text style={{ color: ui.muted }}>转发内容由发送者提供</Text>
        {record.lines.map(([name, text], i) => <View key={i}>
          <Text style={{ color: ui.accentInk }}>{name}</Text>
          <Text selectable style={[styles.body, { color: ui.ink }]}>{text}</Text>
        </View>)}
      </View>
    </BottomSheet>}
  </>;
}
const styles = StyleSheet.create({
  group: { gap: SPACING.gridGap },
  title: { fontSize: 16, fontWeight: "600" },
  body: { fontSize: 16, lineHeight: 24 },
});
