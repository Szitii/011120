import { useChatKeyboard } from "../chat/useChatKeyboard";
import { insertChatEmoji, type ComposerSelection } from "../chat/emoji";
import { setStringAsync } from "expo-clipboard";
import { ChatBackdrop, ChatHeader, ChatHeaderFade, ChatInputPill, chatStyles, isPureEmojiMessage,
  CHAT_HEADER_HEIGHT, CHAT_BUBBLE_WIDTH_FRACTION } from "../chat/ChatSurface";
import { ForwardSheet, RecordCard, type ForwardTargets } from "../chat/ForwardSheet";
import { ChatEmojiPanel } from "../chat/ChatEmojiPanel";
import { PressableScale } from "../components/PressableScale";
import { resolveChatThemeStyles } from "../theme/chatThemes";
import { bubbleCorners } from "../theme/chatBubbles";
import type { ChatMessage } from "../../../contracts/chat";
import type { withLocalDms } from "../chat/localMessages";
import { MessageSelectionBar } from "../chat/MessageSelectionBar";
import { ChatExcerptSheet } from "../chat/ChatExcerptSheet";
import { screenshotContent } from "../chat/excerpt";
import { BottomSheet } from "../components/BottomSheet";
import { GlassActionGroups, type GlassAction } from "../components/GlassActionGroups";
import { ReportFields } from "../community/ReportForm";
import type { ReportReason } from "../../../contracts/community";
import { findConversation } from "./client";
import { poll } from "../state/polling";
import { useComposerNote } from "../state/useInterruption";
import Ionicons from "@expo/vector-icons/Ionicons";
import { dmRowsInOrder, drainDms, recipientOutboxId, withoutUnderWay } from "./receipt";
import { clearChatUnreadReminder } from "../messages/chat-preferences";
import { dmPreferenceKey } from "../messages/chat-preference-model";
import type { ReadReceiptStore } from "../chat/readReceiptCompensation";
import { chatDraftKey, type ChatDraftStore, type DmOutboxRow } from "../chat/draftStore";
import { chatTimeDivider } from "../chat/message-time";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from "react";
import { useWindowDimensions, FlatList, Keyboard, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext } from "../../../contracts/community";
import type { DmConversation, DmMessage, DmPage } from "../../../contracts/dms";
import { ApiProblemError, commonRefusal, isRateLimited } from "../api/errors";
import { createCommandKey } from "../utils/keys";
import { CommunityShareCard, type ResolveSharedImage } from "../chat/CommunityShareCard";
import { decodeRecord, displayChatContent, HIDDEN_CHAT_TOOL_CONTENT, stripChatToolMarkup } from "../chat/chat-content";
import { CommunityButton } from "../components/kit";
import type { CommunityClient } from "../community/client";
import { SHARE_UNAVAILABLE, type CommunityShareTarget } from "../community/share-message";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { growingField } from "../components/web-field";
import { StableAvatar } from "../components/StableAvatar";
import { TopGlassToast } from "../components/TopGlassToast";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { Route } from "../state/navigation";
import { dmErrorMessage, dmPermission, shouldOfferBirthdayEntry } from "./permission";

const DM_LIMIT = 1000;
const DM_POLL_MS = 5_000;
const NO_ROWS: readonly DmOutboxRow[] = [];

function errorText(error: unknown) {
  return commonRefusal(error)?.title ?? dmErrorMessage(error instanceof ApiProblemError ? error.code : undefined);
}

function displayDm(message: DmMessage) {
  const body = message.body ?? "";
  if (message.share || decodeRecord(body)) return displayChatContent(body, message.share);
  const text = stripChatToolMarkup(body);
  return { record: undefined, text: text || (body !== text ? HIDDEN_CHAT_TOOL_CONTENT : ""), forwarded: undefined };
}

export function DmThread({ forwardTargets, ownerId, ownerName, ownerAvatar, client, community, viewer, route, enabled, active, draftStore, readReceipts, onBack, onBlocked, onBadgeRefresh, onOpenBirthday, onOpenBlocks, openShare, resolveImage }: {
  forwardTargets: ForwardTargets; ownerId?: string; ownerName: string; ownerAvatar?: string | null;
  client: ReturnType<typeof withLocalDms>; community?: CommunityClient; viewer?: ActorContext;
  route: Extract<Route, { type: "dm-thread" }>; enabled: boolean; active: boolean;
  draftStore: ChatDraftStore;
  readReceipts?: ReadReceiptStore;
  onBack: () => void;
  onBlocked: (personId: string) => Promise<void>;
  onBadgeRefresh?: () => void; onOpenBirthday?: () => void; onOpenBlocks?: () => void;
  openShare: (target: CommunityShareTarget) => void; resolveImage?: ResolveSharedImage;
}) {
  const s = useThemedStyles(styles);
  const { ui, skin } = useSkin();
  const surface = useThemedStyles(chatStyles);
  const { width } = useWindowDimensions();
  const theme = resolveChatThemeStyles({ bubbleSkin: "auto", background: "auto" }, ui, skin.isDark);
  const [emoji, setEmoji] = useState(false);
  const [focused, setFocused] = useState(false);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [menuId, setMenuId] = useState<string>();
  const [forwardIds, setForwardIds] = useState<string[]>();
  const reduceMotion = useReducedMotion();
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const draftSelection = useRef<ComposerSelection | undefined>(undefined);
  const [caret, setCaret] = useState<ComposerSelection>();
  const offset = useRef(0);
  const jump = useRef(false);
  const [seed] = useState(() => enabled ? client.cachedDm(route.conversationId, route.recipient?.id) : undefined);
  const [id, setId] = useState(route.conversationId ?? seed?.conversation.id);
  const [verified, setVerified] = useState(false);
  const [offline, setOffline] = useState(false);
  const [conversation, setConversation] = useState<DmConversation | undefined>(seed?.conversation);
  const [messages, setMessages] = useState<DmMessage[]>(() => withoutUnderWay(seed?.items ?? [], seed ? draftStore.dmOutbox.list(seed.conversation.id) : NO_ROWS));
  const [cursor, setCursor] = useState<DmPage["next"]>(null);
  const [loading, setLoading] = useState(true);
  const [lookupAttempt, retryLookup] = useState(0);
  const [choosingReport, setChoosingReport] = useState(false);
  const [reportId, setReportId] = useState<string>();
  const [reportReason, setReportReason] = useState<ReportReason>("HARASSMENT");
  const [reportDetails, setReportDetails] = useState("");
  const [reportError, setReportError] = useState("");
  const [busy, setBusy] = useState(false);
  const recipientId = route.recipient?.id;
  const otherId = conversation?.other.id ?? recipientId;
  const draftKey = chatDraftKey(ownerId, id ? { dmId: id } : { recipientId });
  const [draft, showDraft] = useState(() => draftStore.read(draftKey).text);
  const setDraft = (text: string) => { showDraft(text); draftStore.write(draftKey, { text, mentions: [] }); };
  // At a start that goes straight here, what this phone kept is read later than the page is drawn.
  useEffect(() => draftKey ? draftStore.subscribe?.(() => showDraft(draftStore.read(draftKey).text)) : undefined, [draftStore, draftKey]);
  useComposerNote(draft, focused);
  const [toast, setToast] = useState("");
  const [failed, setFailed] = useState("");
  const [failedCode, setFailedCode] = useState<string>();
  const [decline, setDecline] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [failedKey, setFailedKey] = useState<string>();
  const { dmOutbox } = draftStore;
  const outboxName = id ?? (recipientId ? recipientOutboxId(recipientId) : "");
  const dmRows = useSyncExternalStore(dmOutbox.subscribe, () => outboxName ? dmOutbox.list(outboxName) : NO_ROWS, () => NO_ROWS);
  const isSending = () => !!outboxName && dmOutbox.list(outboxName).some(row => row.state !== "failed");
  const sending = dmRows.some(row => row.state !== "failed");
  const failedDmRow = dmRows.find(row => row.key === failedKey && row.state === "failed");
  // The person has become a conversation: what was written to them and what still waits go along.
  useEffect(() => {
    if (!ownerId || !id || !otherId) return;
    dmOutbox.adopt(recipientOutboxId(otherId), id);
    if (recipientId || !draft) showDraft(draftStore.adopt(chatDraftKey(ownerId, { recipientId: otherId }), chatDraftKey(ownerId, { dmId: id })).text);
  }, [draftStore, ownerId, id, otherId]);
  const [blockConfirm, setBlockConfirm] = useState(false);
  const version = useRef(0);
  const cursorLoaded = useRef(false);
  const allowSnapshot = useRef(true);
  const readPending = useRef(false);
  const writePending = useRef(false);
  const mounted = useRef(true);
  const lastRead = useRef<string | undefined>(undefined);
  const list = useRef<FlatList<DmMessage>>(null);
  const anchor = useCallback(() => list.current?.scrollToOffset({ offset: 0, animated: false }), []);
  const keyboard = useChatKeyboard(keyboardAvoidRef, field, offset, jump, anchor, reduceMotion);
  const jumped = useRef(false);
  jump.current = !!route.messageId && !jumped.current;
  const canLoad = enabled && active && !!id;
  const permission = dmPermission(enabled, conversation);
  // Writing waits for nothing. Sending needs to know whom to: a failed lookup must not start a second conversation.
  const canWrite = permission.canWrite && !failed;
  const canSend = canWrite && (id ? !!conversation : !loading && !!recipientId);
  useEffect(() => {
    if (!enabled || !active || id || !recipientId) return;
    let current = true;
    setLoading(true);
    setFailed("");
    void client.dmIdFor(recipientId).then(cachedId => cachedId ? { id: cachedId } :
      findConversation(client, recipientId, () => current)).then(match => {
      if (!current) return;
      if (match) {
        setId(match.id);
      } else setLoading(false);
    }).catch(() => {
      if (!current) return;
      setLoading(false);
      setFailed("联网后可查看这段私信。");
    });
    return () => { current = false; };
  }, [client, recipientId, enabled, active, id, lookupAttempt]);

  async function submitReport() {
    if (!reportId || !client.report || writePending.current || !enabled
      || !messages.some(item => !item.mine && item.id === reportId)) return;
    writePending.current = true;
    setBusy(true);
    setReportError("");
    try {
      const details = reportDetails.trim();
      await client.report(reportId, { reason: reportReason, ...(details ? { details } : {}) });
      if (mounted.current) {
        setReportId(undefined);
        setToast("已收到举报。同一条私信只受理首次提交。");
      }
    } catch (error) {
      if (mounted.current) setReportError(error instanceof ApiProblemError && error.code === "REPORT_LIMIT"
        ? "今日举报次数已达上限。" : "举报未完成，请稍后重试。");
    } finally {
      writePending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const clearToast = useCallback(() => setToast(""), []);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async (next?: NonNullable<DmPage["next"]>, silent = false) => {
    if (!id || !canLoad || readPending.current || writePending.current || isSending()) return;
    const request = ++version.current;
    readPending.current = true;
    if (!silent) { setLoading(true); setFailed(""); }
    try {
      const page = await client.read(id, next);
      if (request !== version.current) return;
      setFailed("");
      setOffline(false);
      setVerified(true);
      allowSnapshot.current = false;
      setFailedCode(undefined);
      setConversation(prev => prev && JSON.stringify(prev) === JSON.stringify(page.conversation) ? prev : page.conversation);
      setMessages(previous => {
        const merged = [...new Map([...previous, ...page.items].map(item => [item.id, item])).values()]
          .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt) || b.id.localeCompare(a.id));
        if (merged.length === previous.length && merged.every((item, idx) => item === previous[idx] ||
          JSON.stringify(item) === JSON.stringify(previous[idx]))) {
          return previous;
        }
        return merged;
      });
      if (next || !silent || !cursorLoaded.current) {
        cursorLoaded.current = true;
        setCursor(next?.at === page.next?.at && next?.id === page.next?.id ? null : page.next);
      }
      if (!next && page.conversation.unread > 0 && page.items[0] && lastRead.current !== page.items[0].id) {
        const latest = page.items[0].id;
        const latestSentAt = page.items[0].sentAt;
        lastRead.current = latest;
        void client.markRead(id, latest).then(() => {
          void readReceipts?.clearIfCovered("dm", id, latestSentAt, latest);
          onBadgeRefresh?.();
        }).catch(failure => {
          if (failure instanceof ApiProblemError && [401, 403, 404].includes(failure.status)) {
            if (lastRead.current === latest) lastRead.current = undefined;
            return;
          }
          void readReceipts?.record({ kind: "dm", conversationId: id, messageId: latest, sentAt: latestSentAt });
          onBadgeRefresh?.();
        });
      }
    } catch (failure) {
      if (request !== version.current) return;
      const fatal = failure instanceof ApiProblemError && [401, 403, 404].includes(failure.status);
      if (fatal) {
        // A refusal of the account or of private messages as a whole does not make what was not sent worthless.
        if (failure.status === 404) dmOutbox.clear(outboxName);
        setFailed(errorText(failure));
        setFailedCode(failure.code);
        setOffline(false);
        setVerified(false);
        allowSnapshot.current = false;
        cursorLoaded.current = false;
        cancelSelection();
        setReportId(undefined);
        setConversation(undefined);
        setMessages([]);
        setCursor(null);
      } else if (!next) { if (!isRateLimited(failure)) setOffline(true); }
      else if (!silent) setToast("暂时无法读取更早的私信");
      return false;
    } finally {
      if (request === version.current) {
        readPending.current = false;
        // A silent read can be the first one: nothing is read while a message from an earlier visit is on its way.
        setLoading(false);
      }
    }
  }, [canLoad, client, id]);

  useEffect(() => {
    if (!canLoad) return;
    let current = true;
    void load();
    const hydration = version.current;
    if (allowSnapshot.current) void client.restoreDm(id!).catch(() => undefined).then(page => {
      if (!current || !page || hydration !== version.current || !allowSnapshot.current) return;
      setConversation(previous => previous ?? page.conversation);
      setMessages(previous => previous.length > 1 ? previous :
        [...previous, ...page.items.filter(item => !previous.some(row => row.id === item.id))]);
    });
    const stop = poll(() => load(undefined, true), DM_POLL_MS, false);
    return () => { current = false; stop(); version.current++; readPending.current = false; };
  }, [canLoad, load, client, id]);

  useEffect(() => {
    if (!id || !ownerId || !active) return;
    void clearChatUnreadReminder(ownerId, dmPreferenceKey(id)).catch(() => undefined);
  }, [active, id, ownerId]);

  useEffect(() => {
    if (!offline || !id || !conversation || conversation.unread <= 0 || !messages[0] || !readReceipts) return;
    const latest = messages[0];
    if (lastRead.current === latest.id) return;
    lastRead.current = latest.id;
    void readReceipts.record({ kind: "dm", conversationId: id, messageId: latest.id, sentAt: latest.sentAt });
    onBadgeRefresh?.();
  }, [offline, id, conversation, messages, readReceipts, onBadgeRefresh]);

  const targetIndex = messages.findIndex(item => item.id === route.messageId);
  const targetPages = useRef(0);
  useEffect(() => {
    if (!route.messageId || targetIndex >= 0 || !cursor || loading || failed || !canLoad || targetPages.current >= 5) return;
    targetPages.current++;
    void load(cursor);
  }, [route.messageId, targetIndex, cursor, loading, failed, canLoad, load]);

  useEffect(() => {
    if (targetIndex < 0 || !route.messageId || jumped.current) return;
    const frame = requestAnimationFrame(() => {
      jumped.current = true;
      list.current?.scrollToIndex({ index: targetIndex, animated: !reduceMotion });
    });
    return () => cancelAnimationFrame(frame);
  }, [targetIndex, route.messageId, reduceMotion]);

  // A page read while a message is on its way could show it twice, or put back the state from before it.
  function dropReads() {
    version.current++;
    readPending.current = false;
    setLoading(false);
  }
  const wasSending = useRef(false);
  useEffect(() => {
    if (wasSending.current && !sending) void load(undefined, true);
    wasSending.current = sending;
  }, [sending, load]);

  function send(failedRow?: DmOutboxRow) {
    // Not from the last render: a second tap before the next one would send the same words again.
    const body = (draftKey ? draftStore.read(draftKey).text : draft).trim();
    if (!canSend || (!failedRow && !body)) return;
    if (!failedRow && Array.from(body).length > DM_LIMIT) { setToast(`私信最多 ${DM_LIMIT} 字。`); return; }
    dropReads();
    dmOutbox.upsert(outboxName, { ...(failedRow ?? { key: createCommandKey("dm-send"), body, recipientId: otherId, createdAt: new Date().toISOString() }),
      state: "queued", reason: "" });
    if (!failedRow) {
      setDraft("");
      draftSelection.current = undefined;
      setCaret(undefined);
    }
    list.current?.scrollToOffset({ offset: 0, animated: !reduceMotion });
    void drainDms({ outbox: dmOutbox, name: outboxName, conversationId: id, client, describe: errorText,
      onSent: result => {
        if (!mounted.current) return;
        dropReads();
        setVerified(true);
        setId(result.conversation.id);
        setConversation(result.conversation);
        setMessages(items => [result.message, ...items.filter(item => item.id !== result.message.id)]);
      },
      onFailed: reason => { if (mounted.current) setToast(reason); },
    });
  }

  // What the content rules do not allow comes back to be changed. It never replaces what was typed since.
  const refusedRow = dmRows.find(row => row.refused);
  useEffect(() => {
    if (!refusedRow) return;
    dmOutbox.remove(outboxName, refusedRow.key);
    setDraft(draft ? `${draft}\n${refusedRow.body}` : refusedRow.body);
  }, [refusedRow]);

  async function respond(action: "accept" | "decline") {
    if (!id || !permission.canRespond || writePending.current) return;
    writePending.current = true;
    version.current++;
    readPending.current = false;
    setBusy(true);
    try {
      const result = await client.respond(id, action);
      if (mounted.current) {
        onBadgeRefresh?.();
        if (action === "decline") onBack();
        else setConversation(result);
      }
    } catch (failure) {
      if (mounted.current) {
        setToast(errorText(failure));
        setFailedCode(failure instanceof ApiProblemError ? failure.code : undefined);
      }
    } finally {
      writePending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function blockUser() {
    if (!community || !viewer || !person || writePending.current) return;
    writePending.current = true;
    setBusy(true);
    try {
      await community.block(viewer, person.id, true, createCommandKey("dm-block"));
      await onBlocked(person.id).catch(() => undefined);
      if (id) await client.forgetDm(id);
      if (mounted.current) {
        onBadgeRefresh?.();
        setBlockConfirm(false);
        setToast("已屏蔽该用户");
        onBack();
      }
    } catch {
      if (mounted.current) setToast("暂时无法屏蔽，请稍后重试。");
    } finally {
      writePending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const person = conversation?.other ?? route.recipient;
  const [selection, setSelection] = useState<string[]>();
  const [previewIds, setPreviewIds] = useState<string[]>();
  const [removing, setRemoving] = useState(false);
  const menu = messages.find(item => item.id === menuId);
  const asChat = (message: DmMessage): ChatMessage => ({
    id: message.id, companionId: message.mine ? null : message.senderId, body: message.body,
    status: "SENT", sentAt: message.sentAt, failure: null, retryable: false, mentions: [], share: message.share,
  });
  const selected = messages.filter(message => selection?.includes(message.id)).reverse().map(asChat);
  const canCapture = !!selected.length && selected.every(item => screenshotContent(item));
  function cancelSelection() {
    setMenuId(undefined);
    setForwardIds(undefined);
    setSelection(undefined);
    setPreviewIds(undefined);
    setRemoving(false);
  }
  async function deleteSelected() {
    if (!id || busy || !selection?.length) return;
    setBusy(true);
    try {
      await client.deleteLocalMessages(id, selection);
      setMessages(items => items.filter(item => !selection.includes(item.id)));
      cancelSelection();
    } catch {
      setRemoving(false);
      setToast("未能保存删除记录，请重试。");
    } finally { setBusy(false); }
  }
  const canReportInThread = Boolean(enabled && client.report && messages.some(item => !item.mine));
  const canBlockInThread = Boolean(enabled && community && viewer && person);
  const threadMainActions: GlassAction[] = [
    ...(messages.length ? [{ key: "select", label: "多选消息", icon: "checkmark-circle-outline" as const,
      onPress: () => { Keyboard.dismiss(); setActionsOpen(false); setChoosingReport(false); setEmoji(false); setSelection([]); } }] : []),
    ...(canReportInThread ? [{
      key: "report",
      label: choosingReport ? "取消选择举报消息" : "举报私信",
      icon: "flag-outline" as const,
      onPress: () => {
        setActionsOpen(false);
        setChoosingReport(v => !v);
      },
    }] : []),
  ];
  const threadDangerActions: GlassAction[] = [
    ...(canBlockInThread ? [{
      key: "block",
      label: "屏蔽该用户",
      icon: "ban-outline" as const,
      onPress: () => {
        setActionsOpen(false);
        setBlockConfirm(true);
      },
    }] : []),
  ];

  function messageRow(item: ChatMessage, content: ReactNode, text: string, before?: string | null,
    after?: string | null, anonymous = false, preview = false) {
    const mine = item.companionId === null;
    const name = mine ? ownerName : person?.displayName ?? "用户";
    const pure = isPureEmojiMessage(text);
    return <View style={[surface.msgRow, mine && surface.msgRowMine, after === item.companionId && surface.msgRowGrouped]}>
      {anonymous ? <View style={[surface.maskedFace, { backgroundColor: ui.accentWash }]}>
        <Ionicons name="person-outline" color={ui.muted} size={16} /></View> :
        <StableAvatar entityId={mine ? viewer?.id ?? name : item.companionId!} name={name}
          uri={mine ? ownerAvatar : person?.avatar} role="owner" size={32} />}
      <View style={[surface.bubbleWrap, mine && surface.bubbleWrapMine, { maxWidth: width * CHAT_BUBBLE_WIDTH_FRACTION }]}>
        {preview && !anonymous && <Text style={surface.senderLabel}>{name}</Text>}
        <View style={[surface.bubble, pure ? surface.emojiOnlyBubble : { backgroundColor: mine ? theme.mineBg : theme.otherBg,
          ...bubbleCorners(mine, before === item.companionId, after === item.companionId) },
          !preview && item.id === route.messageId && s.highlight]}>
          {content ?? <Text style={[surface.msgText, mine && !pure && { color: theme.mineText }, pure && surface.emojiOnlyText]}>{text}</Text>}
        </View>
      </View>
    </View>;
  }

  return <View ref={keyboardAvoidRef} collapsable={false} onLayout={keyboard.measure} style={s.flex}>
    <ChatBackdrop theme={theme} />
    <ChatHeaderFade theme={theme} top={keyboard.top} />
    <ChatHeader label="返回消息" onBack={selection ? cancelSelection : onBack}
      onMore={!selection && (canReportInThread || canBlockInThread) ? () => setActionsOpen(true) : undefined}>
      <View style={surface.titleBlock}>
        {person && <StableAvatar entityId={person.id} name={person.displayName} uri={person.avatar} role="owner" size={30} />}
        <Text numberOfLines={1} style={[surface.titleCopy, surface.titleText]}>{person?.displayName ?? "私信"}</Text>
      </View>
    </ChatHeader>
    <View style={[s.flex, keyboard.overlap > 0 && { paddingBottom: keyboard.overlap }]}>
    {(choosingReport || !enabled || !!failed || (loading && !messages.length && !conversation)) && <View style={{ height: CHAT_HEADER_HEIGHT + SPACING.gridGap }} />}
    {choosingReport && enabled && <Text style={s.muted}>请选择要举报的对方消息。</Text>}
    {!enabled ? <GlassEmptyState icon="chatbubble-outline" title="私信暂未开放。" /> : <>
      {failed ? <GlassEmptyState icon="cloud-offline-outline" title={failed}
        actionLabel={shouldOfferBirthdayEntry(failedCode, !onOpenBirthday) ? "补填生日" : "重试"}
        onAction={shouldOfferBirthdayEntry(failedCode, !onOpenBirthday) ? onOpenBirthday : () => id ? void load() : retryLookup(n => n + 1)} compact /> : null}
      {loading && !messages.length && !conversation ? <DewdropLoader size="sm" /> : null}
      <FlatList ref={list} style={s.flex} inverted data={messages} keyExtractor={item => item.id}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} keyboardShouldPersistTaps="handled"
        onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }}
        contentContainerStyle={surface.listContent}
        ListEmptyComponent={offline && !dmRows.length ? <Text style={s.notice}>本机暂无这段记录，联网后自动更新</Text> : undefined}
        ListHeaderComponent={dmRows.length ? <View style={{ gap: 6 }}>
          {dmRowsInOrder(dmRows).map(row => (
            <View key={row.key} accessibilityLiveRegion="polite" style={[surface.msgRow, surface.msgRowMine]}>
              {row.state === "failed" && <Pressable accessibilityRole="button" accessibilityLabel="处理发送失败的私信"
                onPress={() => setFailedKey(row.key)}
                style={{ width: 32, minHeight: 44, alignItems: "center", justifyContent: "center" }} hitSlop={12}>
                <Ionicons name="alert-circle" size={21} color={ui.danger} />
              </Pressable>}
              <View style={[surface.bubbleWrap, surface.bubbleWrapMine, { maxWidth: Math.round(width * CHAT_BUBBLE_WIDTH_FRACTION) }]}>
                <View style={[surface.bubble, { backgroundColor: theme.mineBg, ...bubbleCorners(true, false, false) }]}>
                  <Text style={[surface.msgText, { color: theme.mineText }]}>{row.body || "转发内容"}</Text>
                </View>
                {row.state !== "failed" && <Text style={surface.senderLabel}>{row.state === "queued" ? "等待发送" : "发送中"}</Text>}
              </View>
            </View>
          ))}
        </View> : undefined}
        onScrollToIndexFailed={({ index, averageItemLength }) => list.current?.scrollToOffset({ offset: index * averageItemLength, animated: !reduceMotion })}
        ListFooterComponent={cursor ? <CommunityButton label="加载更多" disabled={loading || busy || sending} onPress={() => void load(cursor)} /> : undefined}
        renderItem={({ item, index }) => {
          const content = displayDm(item);
          const card = content.forwarded;
          const report = !item.mine && client.report ? () => {
            setReportReason("HARASSMENT");
            setReportDetails("");
            setReportError("");
            setChoosingReport(false);
            setReportId(item.id);
          } : undefined;
          const checked = selection?.includes(item.id) === true;
          const begin = () => {
            if (busy) return;
            Keyboard.dismiss();
            setChoosingReport(false);
            setEmoji(false);
            setMenuId(item.id);
          };
          const hold = choosingReport ? report : begin;
          const neighbor = (other?: DmMessage) => other && Math.abs(Date.parse(item.sentAt) - Date.parse(other.sentAt)) <= 180000
            ? other.mine ? null : other.senderId : undefined;
          const time = chatTimeDivider(item.sentAt, messages[index + 1]?.sentAt);
          const bubble = <View pointerEvents={selection ? "none" : "auto"}>
            {time && <View style={surface.dividerRow}>
              <View style={surface.microDash} />
              <Text style={surface.timeDivider}>{time}</Text>
              <View style={surface.microDash} />
            </View>}
            <Pressable onLongPress={hold} onPress={choosingReport ? report : card ? () => {
              if (card.available) openShare(card.share); else setToast(SHARE_UNAVAILABLE);
            } : undefined}>
              {messageRow(asChat(item), card ? <CommunityShareCard share={card} resolveImage={resolveImage} /> :
                content.record ? <RecordCard record={content.record} color={item.mine ? theme.mineText : ui.ink} onLongPress={hold} /> : null,
                content.text, neighbor(messages[index + 1]), neighbor(messages[index - 1]))}
            </Pressable>
          </View>;
          if (!selection) return bubble;
          return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }}
            style={s.selectionRow} onPress={() => setSelection(checked ? selection.filter(key => key !== item.id) : [...selection, item.id])}>
            <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={22} color={checked ? ui.accentInk : ui.muted} />
            <View style={s.flex}>{bubble}</View>
          </Pressable>;
        }} />
      {selection ? <View style={surface.composerWrap}>
        <MessageSelectionBar onForward={() => setForwardIds(selection)} count={selected.length} canCapture={canCapture} endSelection={cancelSelection}
          onCapture={() => setPreviewIds(selected.map(item => item.id))} onDelete={() => setRemoving(true)} />
        {!canCapture && !!selected.length && <Text style={s.muted}>生成截图前，请取消选择动态卡片或失效消息。</Text>}
        {!busy && selection.length === 1 && client.report && messages.some(m => m.id === selection[0] && !m.mine) &&
          <CommunityButton label="举报这条私信" onPress={() => {
            setReportReason("HARASSMENT"); setReportDetails(""); setReportError("");
            setReportId(selection[0]); cancelSelection();
          }} />}
        <GlassConfirmSheet visible={removing} busy={busy} title={`删除 ${selected.length} 条私信？`} danger
          message="仅从本机删除，其他设备和对方仍可看到。" confirmLabel="删除"
          onConfirm={() => void deleteSelected()} onClose={() => setRemoving(false)} />
        {previewIds && <ChatExcerptSheet messages={selected} ids={previewIds} unavailable={() => !enabled || !conversation}
          onClose={() => setPreviewIds(undefined)} renderChat={(items, texts, anonymous) => (
            <View style={surface.captureContent}>
              <ChatBackdrop theme={theme} />
              {items.map((item, index) => <View key={item.id}>{messageRow(item, null, texts.get(item.id) ?? "",
                items[index - 1]?.companionId, items[index + 1]?.companionId, anonymous, true)}</View>)}
            </View>
          )} />}
      </View> : <>
      {permission.canRespond && <Text style={[s.muted, s.request]}>回复后，对话会移入消息列表。</Text>}
      {verified && !offline && permission.canRespond && <View style={[s.actions, s.request]}>
        <CommunityButton label="接受请求" disabled={busy} onPress={() => void respond("accept")} />
        <CommunityButton label="拒绝" disabled={busy} onPress={() => setDecline(true)} />
      </View>}
      {canWrite ? <View style={surface.composerWrap}>
        <View style={surface.composerRow}>
          {!!id && <PressableScale accessibilityRole="button" accessibilityLabel="更多消息操作" disabled={busy || !messages.length}
            style={surface.composerButtonWrap} contentStyle={surface.composerButtonInner}
            onPress={() => { Keyboard.dismiss(); setEmoji(false); setActionsOpen(true); }}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="add" size={21} color={ui.accentInk} />
          </PressableScale>}
          <ChatInputPill focused={focused}>
            <TextInput ref={field} accessibilityLabel="私信正文" placeholder={offline && !conversation ? "联网后可发送" : "发消息…"} placeholderTextColor={ui.muted}
              onFocus={() => { setCaret(undefined); setEmoji(false); setFocused(true); }} onBlur={() => setFocused(false)}
              value={draft} selection={caret} onChangeText={text => { setCaret(undefined); setDraft(text); }}
              onSelectionChange={event => { if (focused) draftSelection.current = event.nativeEvent.selection; }} multiline style={[surface.input, growingField]} />
          </ChatInputPill>
          <PressableScale accessibilityRole="button" accessibilityLabel={emoji ? "切换到键盘" : "表情"}
            style={surface.composerButtonWrap} contentStyle={[surface.composerButtonInner, emoji && surface.composerButtonActive]}
            onPress={() => { if (emoji) field.current?.focus(); else Keyboard.dismiss(); setEmoji(!emoji); }}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name={emoji ? "keypad-outline" : "happy-outline"} size={20} color={ui.accentInk} />
          </PressableScale>
          {!!draft.trim() && <PressableScale accessibilityRole="button" accessibilityLabel="发送消息" disabled={!canSend}
            style={surface.sendBtnWrap} contentStyle={surface.sendBtn} onPress={() => send()}>
            <Ionicons name="paper-plane-outline" size={16} color={ui.onAccent} />
          </PressableScale>}
        </View>
        {emoji && <ChatEmojiPanel ownerId={viewer?.id ?? ownerName} onFavoriteToast={setToast} sendingDisabled={busy}
          onInsert={value => {
            const inserted = insertChatEmoji(draft, value, draftSelection.current, DM_LIMIT);
            if (!inserted) { setToast("已达到私信字数上限"); return false; }
            draftSelection.current = inserted.selection;
            setDraft(inserted.text);
            setCaret(inserted.selection);
            return true;
          }} />}
      </View> : permission.reason && <View style={s.closed}>
        <Text style={s.notice}>{permission.reason}</Text>
        {conversation?.blockedByMe && onOpenBlocks && <CommunityButton label="屏蔽管理" onPress={onOpenBlocks} />}
      </View>}
      </>}
    </>}
    <BottomSheet visible={enabled && !!menu} glass title="消息操作" onClose={() => setMenuId(undefined)}>
      {dismiss => menu && <View style={s.menu}>
        {!menu.share && <CommunityButton glass label="复制文字" onPress={() => dismiss(() => {
          void setStringAsync(displayDm(menu).text).catch(() => false)
            .then(ok => setToast(ok ? "已复制到剪贴板" : "复制失败"));
        })} />}
        <CommunityButton glass label="转发" onPress={() => dismiss(() => setForwardIds([menu.id]))} />
        <CommunityButton glass label="多选" onPress={() => dismiss(() => setSelection([menu.id]))} />
        {!menu.mine && !!client.report && <CommunityButton glass label="举报私信" onPress={() => dismiss(() => {
          setReportReason("HARASSMENT"); setReportDetails(""); setReportError(""); setReportId(menu.id);
        })} />}
      </View>}
    </BottomSheet>
    {enabled && forwardIds && <ForwardSheet targets={forwardTargets} chooseMode={!!selection} ids={forwardIds}
      source={messages.filter(item => forwardIds.includes(item.id)).map(item => ({
        message: asChat(item), speaker: item.mine ? ownerName : person?.displayName ?? "用户",
      }))} onClose={() => setForwardIds(undefined)} onSent={name => { cancelSelection(); setToast(`已转发给 ${name}`); }} />}
    </View>
    <TopGlassToast message={toast || undefined} onHide={clearToast} />
    <BottomSheet visible={enabled && !!reportId} avoidKeyboard title="举报私信" onClose={() => { if (!busy) setReportId(undefined); }}>
      <Text style={s.muted}>平台将查看这条私信，必要时核查上下文。处理结果会通过官方对话通知你。重复举报保留首次提交。</Text>
      <ReportFields reason={reportReason} details={reportDetails} busy={busy} onReason={setReportReason} onDetails={setReportDetails} />
      {!!reportError && <Text accessibilityRole="alert" style={s.notice}>{reportError}</Text>}
      <CommunityButton primary label={busy ? "正在提交…" : "提交举报"} disabled={busy} onPress={() => void submitReport()} />
    </BottomSheet>
    <GlassConfirmSheet visible={decline} title="拒绝这条私信请求？" message="请求会从你的列表中移除。"
      confirmLabel="拒绝" onClose={() => setDecline(false)} onConfirm={() => { setDecline(false); void respond("decline"); }} />
    <GlassConfirmSheet visible={blockConfirm} title={`屏蔽 ${person?.displayName ?? "该用户"}？`}
      message="屏蔽后将不再收到对方的私信与消息请求，这段私信会从消息列表移除。" confirmLabel="屏蔽"
      onClose={() => setBlockConfirm(false)} onConfirm={() => { void blockUser(); }} />
    <BottomSheet glass visible={actionsOpen} onClose={() => setActionsOpen(false)} title="私信操作">
      {dismiss => <GlassActionGroups main={threadMainActions}
        danger={threadDangerActions.map(action => ({ ...action, onPress: () => dismiss(action.onPress) }))} />}
    </BottomSheet>
    <BottomSheet visible={!!failedDmRow} title="发送未完成" onClose={() => setFailedKey(undefined)}>
      <Text style={s.muted}>{failedDmRow?.reason}</Text>
      <CommunityButton label="重新发送" primary disabled={!canSend} onPress={() => {
        setFailedKey(undefined);
        if (failedDmRow) send(failedDmRow);
      }} />
      <CommunityButton label="删除" onPress={() => {
        if (failedDmRow) dmOutbox.remove(outboxName, failedDmRow.key);
        setFailedKey(undefined);
      }} />
    </BottomSheet>
  </View>;
}

const styles = (ui: UiPalette) => StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  muted: { color: ui.muted, fontSize: 12 },
  actions: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  request: { marginHorizontal: CHROME.screenInset, marginTop: SPACING.concentricPadding },
  menu: { gap: SPACING.concentricPadding },
  selectionRow: { flexDirection: "row", alignItems: "center", gap: SPACING.gridGap, minHeight: 44 },
  highlight: { borderColor: ui.accentInk, borderWidth: StyleSheet.hairlineWidth },
  closed: { alignItems: "center", paddingBottom: SPACING.gridGap },
  notice: { color: ui.muted, textAlign: "center", paddingVertical: SPACING.gridGap },
});
