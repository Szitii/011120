import { useRecentChats } from "../messages/ConversationPreview";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext } from "../../../contracts/community";
import { ApiProblemError } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { CommunityButton } from "../community/components";
import type { CommunityClient } from "../community/client";
import { dmRecipients, filterRecipients, recipients, RecipientSearch, RecipientStrip, type Recipient } from "../community/CommunityShareSheet";
import type { OwnerCompanionSummary } from "../contracts";
import { findConversation, type DmClient } from "../dms/client";
import { dmErrorMessage, dmPermission } from "../dms/permission";
import { useDmDirectory } from "../dms/useDmDirectory";
import { useAppIsActive } from "../state/useAppIsActive";
import { useDmPages } from "../messages/useDmPages";
import { useSkin } from "../theme/SkinProvider";
import { SPACING } from "../theme/layoutTokens";
import { makeIdempotencyKey, type ChatClient } from "./client";
import { decodeRecord, MAX_CHAT_BODY } from "./chat-content";
import { excludeLoadedDirectoryPeople, forwardPayloads, resolveForwardTarget, sendInOrder, type ForwardMode, type ForwardSource } from "./forwarding";

export type ForwardTargets = {
  chat?: ChatClient;
  owned: readonly OwnerCompanionSummary[];
  groups: boolean;
  dms?: DmClient;
  directory?: CommunityClient;
  viewer?: ActorContext;
};

export function ForwardSheet({ targets, source, ids, chooseMode, onClose, onSent }: {
  chooseMode?: boolean; targets: ForwardTargets; source: ForwardSource[]; ids: string[];
  onClose: () => void; onSent: (name: string) => void;
}) {
  const { ui } = useSkin();
  const { chat, dms, directory, viewer, owned, groups } = targets;
  const [mode, setMode] = useState<ForwardMode | undefined>(chooseMode ? undefined : "each");
  const { items: chats, error: chatError } = useRecentChats(chat?.listChats);
  const loading = Boolean(chat && !chats && !chatError);
  const activeSession = useAppIsActive();
  const inbox = useDmPages(dms, undefined, activeSession, "inbox");
  const people = dmRecipients(inbox.items);
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selected, select] = useState<Recipient>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  const lock = useRef(false);
  const attempt = useRef<{ signature: string; keys: string[]; next: number; openKey: string; id?: string; checkedDm?: boolean } | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    select(undefined);
    return () => { active.current = false; };
  }, [chat, dms]);
  const { own, recent } = recipients(chat ? owned : [], chats ?? [], groups);
  const directoryState = useDmDirectory(
    directory,
    viewer ?? { kind: "OWNER", id: "" },
    Boolean(dms && directory && viewer),
    recipientQuery,
  );
  const directoryPeople = excludeLoadedDirectoryPeople(people, directoryState.people);
  const target: Recipient | undefined = resolveForwardTarget([...own, ...recent, ...people], selected, Boolean(dms));
  const visiblePeople = filterRecipients(people, recipientQuery);
  const visibleRecent = filterRecipients(recent, recipientQuery);
  const visibleOwned = filterRecipients(own, recipientQuery);
  const signature = JSON.stringify([mode, ids, source.map(({ message, speaker }) =>
    [message.id, message.status, message.body, message.share, speaker]), target?.key, groups, !!dms]);
  const latest = useRef(signature);
  latest.current = signature;

  async function send() {
    if (lock.current || !target || !mode) return;
    const current = () => active.current && latest.current === signature;
    const isDmTarget = Boolean(target.dmId || target.personId);
    let payloads;
    try {
      payloads = forwardPayloads(source, ids, mode, isDmTarget ? 1000 : MAX_CHAT_BODY);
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
      if (!batch.id && target.personId && dms && !batch.checkedDm) {
        const thread = await findConversation(dms, target.personId, current);
        if (!current()) return;
        const permission = dmPermission(true, thread);
        if (!permission.canWrite || permission.canRespond) {
          setError(permission.reason ?? "请先在消息里接受该用户的私信请求。");
          return;
        }
        batch.checkedDm = true;
        if (thread) batch.id = thread.id;
      }
      if (!batch.id && target.companionId && chat) batch.id = (await chat.openChat([target.companionId], undefined, batch.openKey)).id;
      if (!batch.id && !target.personId) throw Error();
      await sendInOrder(payloads, batch, async (item, key) => {
        if (isDmTarget && dms) {
          if (batch.id) await dms.send(batch.id, item, key);
          else if (target.personId) {
            const started = await dms.start({ ...item, recipientId: target.personId }, key);
            batch.id = started.conversation.id;
          } else throw Error();
        } else if (!isDmTarget && chat && batch.id) {
          const result = await chat.sendMessage(batch.id, item.body, undefined, key, undefined, item.share);
          if (result.message.status !== "SENT") throw Error();
        } else throw Error();
      }, current);
      if (current()) onSent(target.name);
    } catch (failure) {
      if (active.current) {
        if (batch.next === 0 && target.personId && failure instanceof ApiProblemError) {
          setError(dmErrorMessage(failure.code));
        } else {
          setError(`已确认 ${batch.next}/${payloads.length} 条，重试将从未确认的消息继续。`);
        }
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  const strip = (title: string, items: Recipient[], pending = false) => <RecipientStrip pending={pending} title={title} items={items}
    selected={target} busy={busy} selectRecipient={item => { select(item); setError(""); }} />;
  return <BottomSheet visible glass avoidKeyboard title={mode ? "转发给" : "转发方式"}
    onClose={() => { if (!lock.current) onClose(); }}>
    <View style={styles.group}>
      {!mode ? <>
        <CommunityButton glass label="逐条转发" onPress={() => setMode("each")} />
        <CommunityButton glass label="合并转发" onPress={() => setMode("merged")} />
      </> : <>
        <RecipientSearch value={recipientQuery} onChange={setRecipientQuery} disabled={busy} directory={Boolean(dms && directory && viewer)} />
        {strip("用户私信", visiblePeople, inbox.initializing)}
        {dms && strip("搜索到的用户", directoryPeople, directoryState.loading)}
        {!!directoryState.error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{directoryState.error}</Text>}
        {inbox.failed ? <CommunityButton label="重试读取私信" disabled={busy} onPress={() => void inbox.refresh()} />
          : inbox.next && <CommunityButton glass label="更多私信联系人" disabled={busy || inbox.busy} onPress={() => void inbox.more()} />}
        {strip("最近会话", visibleRecent, loading)}
        {strip("我的家机", visibleOwned)}
        {!!recipientQuery.trim() && !loading && !inbox.initializing && !directoryState.loading && !directoryState.error
          && !visiblePeople.length && !visibleRecent.length && !visibleOwned.length && !directoryPeople.length &&
          <Text style={{ color: ui.muted }}>没有找到匹配的会话或用户。</Text>}
        {!loading && !inbox.initializing && !inbox.failed && !chatError && !recipientQuery.trim() && !own.length && !recent.length && !people.length &&
          <Text style={{ color: ui.muted }}>暂时没有可发送的会话。</Text>}
        <Text style={{ color: ui.muted }}>{mode === "merged" ? "将附带昵称和原文，请确认可以分享。" : "仅转发选中内容，不附带引用原文。"}</Text>
        {!!chatError && <Text accessibilityRole="alert" style={{ color: ui.danger }}>最近会话读取失败，请检查网络。</Text>}
        {!!error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
        <CommunityButton primary label={busy ? "发送中…" : target ? `发送给 ${target.name}` : "请选择接收方"}
          disabled={!target || busy || (loading && !isDmSelection(target))} onPress={() => void send()} />
        {chooseMode && !attempt.current && <CommunityButton label="更换转发方式" onPress={() => { setMode(undefined); setError(""); }} />}
      </>}
    </View>
  </BottomSheet>;
}

function isDmSelection(target: Recipient): boolean {
  return Boolean(target.dmId || target.personId);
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
