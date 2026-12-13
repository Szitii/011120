import { BottomSheet } from "../components/BottomSheet";
import { GlassActionGroups, type GlassAction } from "../components/GlassActionGroups";
import { ReportFields } from "../community/ReportForm";
import type { ReportReason } from "../../../contracts/community";
import { findConversation } from "./client";
import { poll } from "../state/polling";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ActorContext, CommunityActor } from "../../../contracts/community";
import type { DmConversation, DmList, DmMessage, DmPage } from "../../../contracts/dms";
import { ApiProblemError, createCommandKey } from "../adapters/real-api";
import { CommunityShareCard, type ResolveSharedImage } from "../chat/CommunityShareCard";
import { displayChatContent, HIDDEN_CHAT_TOOL_CONTENT, stripChatToolMarkup } from "../chat/chat-content";
import { CommunityButton } from "../community/components";
import type { CommunityClient } from "../community/client";
import { searchQuery } from "../community/search";
import { SHARE_UNAVAILABLE, structuredShareInput, type CommunityShareTarget } from "../community/share-message";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { StableAvatar } from "../components/StableAvatar";
import { TopGlassToast } from "../components/TopGlassToast";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { Route } from "../state/navigation";
import type { DmClient } from "./client";
import { dmErrorMessage, dmPermission, dmRecipientAllowed, shouldOfferBirthdayEntry } from "./permission";

const DM_INBOX_TABS = [{ key: "inbox", label: "会话" }, { key: "requests", label: "消息请求" }] as const;
const DM_LIMIT = 1000;
const DM_POLL_MS = 5_000;

function errorText(error: unknown) {
  return dmErrorMessage(error instanceof ApiProblemError ? error.code : undefined);
}

function DmHeader({ title, onBack, extra }: { title: string; onBack: () => void; extra?: ReactNode }) {
  const { ui } = useSkin();
  const s = useThemedStyles(styles);
  return <View style={s.header}>
    <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={s.back}>
      <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
      <Ionicons name="chevron-back" color={ui.ink} size={20} />
    </Pressable>
    <Text accessibilityRole="header" numberOfLines={1} style={s.title}>{title}</Text>
    <View style={s.headerExtra}>{extra}</View>
  </View>;
}

function PersonRow({ person, subtitle, onPress }: { person: CommunityActor; subtitle?: string; onPress: () => void }) {
  const s = useThemedStyles(styles);
  return <Pressable accessibilityRole="button" onPress={onPress} style={s.person}>
    <StableAvatar entityId={person.id} name={person.displayName} uri={person.avatar} role="owner" size={40} />
    <View style={s.flex}>
      <Text numberOfLines={1} style={s.personName}>{person.displayName}</Text>
      {subtitle && <Text numberOfLines={1} style={s.muted}>{subtitle}</Text>}
    </View>
  </Pressable>;
}

function displayDm(message: DmMessage) {
  const body = message.body ?? "";
  if (message.share) return displayChatContent(body, message.share);
  const text = stripChatToolMarkup(body);
  return { text: text || (body !== text ? HIDDEN_CHAT_TOOL_CONTENT : ""), forwarded: undefined };
}

function preview(item: DmConversation): string {
  const last = item.lastMessage;
  const text = last ? displayDm(last).text.replace(/\s+/g, " ") : "";
  return [item.unread > 0 ? `${item.unread} 条未读` : "", text].filter(Boolean).join(" · ");
}

export function DmInbox({ client, community, viewer, enabled, share, onBack, onThread, onPerson, onOpenBirthday, onBadgeRefresh }: {
  client: DmClient; community?: CommunityClient; viewer: ActorContext; enabled: boolean;
  share?: CommunityShareTarget; onBack: () => void; onThread: (id: string) => void;
  onPerson: (person: CommunityActor) => void; onOpenBirthday?: () => void; onBadgeRefresh?: () => void;
}) {
  const s = useThemedStyles(styles);
  const { ui } = useSkin();
  const [box, setBox] = useState<"inbox" | "requests">("inbox");
  const [items, setItems] = useState<DmList>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState<string>();
  const sequence = useRef(0);
  const [lookup, setLookup] = useState("");
  const [matches, setMatches] = useState<CommunityActor[]>([]);
  const [searching, setSearching] = useState(false);
  const query = searchQuery(lookup);
  const { id: viewerId, kind } = viewer;
  const cursor = items?.next;
  const load = useCallback(async (next?: NonNullable<DmList["next"]>) => {
    if (!enabled) return;
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    setErrorCode(undefined);
    try {
      const result = await client.list(box, next);
      if (request === sequence.current) {
        setItems(previous => ({
          items: [...new Map([...(next ? previous?.items ?? [] : []), ...result.items].map(item => [item.id, item])).values()],
          next: next?.at === result.next?.at && next?.id === result.next?.id ? null : result.next,
        }));
        onBadgeRefresh?.();
      }
    } catch (failure) {
      if (request === sequence.current) {
        setError(errorText(failure));
        setErrorCode(failure instanceof ApiProblemError ? failure.code : undefined);
      }
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [box, client, enabled]);
  useEffect(() => {
    setItems(undefined);
    void load();
    return () => { sequence.current++; };
  }, [load]);

  useEffect(() => {
    setMatches([]);
    if (!query || !enabled || !community) { setSearching(false); return; }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      const viewer = { id: viewerId, kind };
      void Promise.all([community.profile(viewer), community.search(viewer, { query, category: "HUMAN" }, controller.signal)])
        .then(([self, page]) => {
          if (!controller.signal.aborted) setMatches(page.items.flatMap(item =>
            item.type === "ACTOR" && dmRecipientAllowed(enabled, item.actor, self.id) ? [item.actor] : []));
        }).catch(() => undefined)
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [community, enabled, kind, query, viewerId]);

  return <View style={s.page}>
    <DmHeader title={share ? "转发到私信" : "私信"} onBack={onBack} />
    {!enabled ? <GlassEmptyState icon="chatbubble-outline" title="私信暂未开放。" /> : <>
      <NeumorphicWell borderRadius={RADIUS.control} style={s.searchWell}>
        <TextInput accessibilityLabel="搜索用户" placeholder="搜索用户" placeholderTextColor={ui.muted}
          value={lookup} onChangeText={setLookup} style={s.wellInput} autoCorrect={false} />
      </NeumorphicWell>
      {!query && <LiquidSegmentedControl items={DM_INBOX_TABS} selected={box} onSelect={setBox} />}
      {query ? <FlatList key="lookup" keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        data={matches} keyExtractor={item => item.id}
        renderItem={({ item }) => <PersonRow person={item} onPress={() => { Keyboard.dismiss(); onPerson(item); }} />}
        ListEmptyComponent={searching ? <DewdropLoader size="sm" /> : <GlassEmptyState icon="search-outline" title="未找到可选用户" compact />} />
        : <FlatList key={box} keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          data={items?.items.filter(item => !share || dmPermission(enabled, item).canWrite) ?? []} keyExtractor={item => item.id}
          refreshing={loading && !!items} onRefresh={() => void load()}
          renderItem={({ item }) => <PersonRow person={item.other} subtitle={preview(item)} onPress={() => onThread(item.id)} />}
          ListHeaderComponent={error ? <GlassEmptyState icon="cloud-offline-outline" title={error}
            actionLabel={shouldOfferBirthdayEntry(errorCode, !onOpenBirthday) ? "补填生日" : "重试"}
            onAction={shouldOfferBirthdayEntry(errorCode, !onOpenBirthday) ? onOpenBirthday : () => void load()} compact /> : undefined}
          ListEmptyComponent={loading ? <DewdropLoader size="sm" /> : error ? undefined
            : <GlassEmptyState icon="chatbubbles-outline" title={box === "requests" ? "暂无消息请求" : "暂无私信"} compact />}
          ListFooterComponent={cursor ? <CommunityButton label="加载更多" disabled={loading} onPress={() => void load(cursor)} /> : undefined} />}
    </>}
  </View>;
}

export function DmThread({ client, community, viewer, route, enabled, active, onBack, onSent, onBadgeRefresh, onOpenBirthday, openShare, resolveImage }: {
  client: DmClient; community?: CommunityClient; viewer?: ActorContext;
  route: Extract<Route, { type: "dm-thread" }>; enabled: boolean; active: boolean;
  onBack: () => void; onSent: (conversationId: string) => void;
  onBadgeRefresh?: () => void; onOpenBirthday?: () => void;
  openShare: (target: CommunityShareTarget) => void; resolveImage?: ResolveSharedImage;
}) {
  const s = useThemedStyles(styles);
  const { ui } = useSkin();
  const reduceMotion = useReducedMotion();
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(Platform.OS === "ios" ? 59 : 0);
  const [id, setId] = useState(route.conversationId);
  const [conversation, setConversation] = useState<DmConversation>();
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [cursor, setCursor] = useState<DmPage["next"]>(null);
  const [loading, setLoading] = useState(true);
  const [lookupAttempt, retryLookup] = useState(0);
  const [choosingReport, setChoosingReport] = useState(false);
  const [reportId, setReportId] = useState<string>();
  const [reportReason, setReportReason] = useState<ReportReason>("HARASSMENT");
  const [reportDetails, setReportDetails] = useState("");
  const [reportError, setReportError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [share, setShare] = useState(route.share);
  const [toast, setToast] = useState("");
  const [failed, setFailed] = useState("");
  const [failedCode, setFailedCode] = useState<string>();
  const [decline, setDecline] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [blockConfirm, setBlockConfirm] = useState(false);
  const version = useRef(0);
  const readPending = useRef(false);
  const writePending = useRef(false);
  const mounted = useRef(true);
  const lastRead = useRef<string | undefined>(undefined);
  const attempt = useRef<{ signature: string; key: string } | undefined>(undefined);
  const list = useRef<FlatList<DmMessage>>(null);
  const jumped = useRef(false);
  const canLoad = enabled && active && !!id;
  const permission = dmPermission(enabled, conversation);
  const canWrite = permission.canWrite && !(permission.canRespond && share) && !loading && (id ? !!conversation : !failed && !!route.recipient);
  const recipientId = route.recipient?.id;
  useEffect(() => {
    if (!enabled || !active || id || !recipientId) return;
    let current = true;
    setLoading(true);
    setFailed("");
    void findConversation(client, recipientId, () => current).then(match => {
      if (!current) return;
      if (match) {
        setConversation(match);
        setId(match.id);
      } else setLoading(false);
    }).catch(() => {
      if (!current) return;
      setLoading(false);
      setFailed("暂时无法确认你们的私信记录。");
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
    if (!id || !canLoad || readPending.current || writePending.current) return;
    const request = ++version.current;
    readPending.current = true;
    if (!silent) { setLoading(true); setFailed(""); }
    try {
      const page = await client.read(id, next);
      if (request !== version.current) return;
      setConversation(prev => prev && JSON.stringify(prev) === JSON.stringify(page.conversation) ? prev : page.conversation);
      setMessages(previous => {
        const merged = [...new Map([...previous, ...page.items].map(item => [item.id, item])).values()]
          .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt) || b.id.localeCompare(a.id));
        if (merged.length === previous.length && merged.every((item, idx) => item.id === previous[idx]?.id && item.sentAt === previous[idx]?.sentAt && item.body === previous[idx]?.body)) {
          return previous;
        }
        return merged;
      });
      if (next || !silent) setCursor(next?.at === page.next?.at && next?.id === page.next?.id ? null : page.next);
      if (!next && page.conversation.unread > 0 && page.items[0] && lastRead.current !== page.items[0].id) {
        const latest = page.items[0].id;
        lastRead.current = latest;
        void client.markRead(id, latest).then(() => {
          onBadgeRefresh?.();
        }).catch(() => { if (lastRead.current === latest) lastRead.current = undefined; });
      }
    } catch (failure) {
      if (request !== version.current) return;
      const fatal = failure instanceof ApiProblemError && [401, 403, 404].includes(failure.status);
      if (!silent || fatal) {
        setFailed(errorText(failure));
        setFailedCode(failure instanceof ApiProblemError ? failure.code : undefined);
      }
      if (fatal) { setReportId(undefined); setConversation(undefined); setMessages([]); setCursor(null); }
    } finally {
      if (request === version.current) {
        readPending.current = false;
        if (!silent) setLoading(false);
      }
    }
  }, [canLoad, client, id]);

  useEffect(() => {
    if (!canLoad) return;
    void load();
    const stop = poll(() => load(undefined, true), DM_POLL_MS, false);
    return () => { stop(); version.current++; readPending.current = false; };
  }, [canLoad, load]);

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

  async function send() {
    const body = draft.trim();
    if (!canWrite || writePending.current || (!body && !share)) return;
    if (Array.from(body).length > DM_LIMIT) { setToast(`私信最多 ${DM_LIMIT} 字。`); return; }
    const input = share ? structuredShareInput(share, body) : { body };
    const signature = JSON.stringify(input);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: createCommandKey("dm-send") };
    writePending.current = true;
    version.current++;
    readPending.current = false;
    setBusy(true);
    try {
      const result = id ? await client.send(id, input, attempt.current.key)
        : await client.start({ ...input, recipientId: route.recipient!.id }, attempt.current.key);
      if (!mounted.current) return;
      setId(result.conversation.id);
      setConversation(result.conversation);
      setMessages(items => [result.message, ...items.filter(item => item.id !== result.message.id)]);
      setDraft("");
      setShare(undefined);
      attempt.current = undefined;
      list.current?.scrollToOffset({ offset: 0, animated: !reduceMotion });
      if (!route.conversationId || route.share) onSent(result.conversation.id);
    } catch (failure) {
      if (mounted.current) setToast(errorText(failure));
    } finally {
      writePending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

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
  const canReportInThread = Boolean(enabled && client.report && messages.some(item => !item.mine));
  const canBlockInThread = Boolean(enabled && community && viewer && person);
  const threadMainActions: GlassAction[] = [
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

  return <View
    ref={keyboardAvoidRef}
    style={s.flex}
    onLayout={() => {
      keyboardAvoidRef.current?.measureInWindow((_x, y) => {
        if (Platform.OS === "ios" && Number.isFinite(y) && y >= 0) {
          setKeyboardOffset(y);
        }
      });
    }}
  >
    <KeyboardAvoidingView
      style={s.page}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? keyboardOffset : 0}
    >
    <DmHeader title={person?.displayName ?? "私信"} onBack={onBack}
      extra={canReportInThread || canBlockInThread ? (
        <Pressable accessibilityRole="button" accessibilityLabel="更多操作"
          style={s.back} onPress={() => setActionsOpen(true)}>
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="ellipsis-horizontal" color={ui.ink} size={18} />
        </Pressable>
      ) : undefined} />
    {choosingReport && enabled && <Text style={s.muted}>请选择要举报的对方消息。</Text>}
    {!enabled ? <GlassEmptyState icon="chatbubble-outline" title="私信暂未开放。" /> : <>
      {failed ? <GlassEmptyState icon="cloud-offline-outline" title={failed}
        actionLabel={shouldOfferBirthdayEntry(failedCode, !onOpenBirthday) ? "补填生日" : "重试"}
        onAction={shouldOfferBirthdayEntry(failedCode, !onOpenBirthday) ? onOpenBirthday : () => id ? void load() : retryLookup(n => n + 1)} compact /> : null}
      {loading && !messages.length ? <DewdropLoader size="sm" /> : null}
      <FlatList ref={list} style={s.flex} inverted data={messages} keyExtractor={item => item.id}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.timeline}
        onScrollToIndexFailed={({ index, averageItemLength }) => list.current?.scrollToOffset({ offset: index * averageItemLength, animated: !reduceMotion })}
        ListFooterComponent={cursor ? <CommunityButton label="加载更多" disabled={loading || busy} onPress={() => void load(cursor)} /> : undefined}
        renderItem={({ item }) => {
          const content = displayDm(item);
          const card = content.forwarded;
          const report = !item.mine && client.report ? () => {
            setReportReason("HARASSMENT");
            setReportDetails("");
            setReportError("");
            setChoosingReport(false);
            setReportId(item.id);
          } : undefined;
          return <View style={[s.bubble, item.mine ? s.mine : s.other, item.id === route.messageId && s.highlight]}>
            {card ? <Pressable accessibilityRole="button" onLongPress={report} onPress={() => {
              if (card.available) openShare(card.share); else setToast(SHARE_UNAVAILABLE);
            }}><CommunityShareCard share={card} resolveImage={resolveImage} /></Pressable>
              : <Text onLongPress={report} style={s.body}>{content.text}</Text>}
            {choosingReport && report && <Pressable accessibilityRole="button" accessibilityLabel="举报这条私信"
              onPress={report} disabled={busy} style={s.report}><Ionicons name="flag-outline" color={ui.muted} size={16} /></Pressable>}
          </View>;
        }} />
      {permission.canRespond && canWrite && <Text style={s.muted}>回复后，对话会移入消息列表。</Text>}
      {permission.canRespond && <View style={s.actions}>
        <CommunityButton label="接受请求" disabled={busy} onPress={() => void respond("accept")} />
        <CommunityButton label="拒绝" disabled={busy} onPress={() => setDecline(true)} />
      </View>}
      {canWrite ? <View style={s.composer}>
        {share && <View style={s.actions}><Text style={s.muted}>附带社区内容</Text>
          <CommunityButton label="移除" disabled={busy} onPress={() => setShare(undefined)} /></View>}
        <View style={s.actions}>
          <NeumorphicWell borderRadius={RADIUS.control} style={s.flex}>
            <TextInput accessibilityLabel="私信正文" placeholder="写条私信…" placeholderTextColor={ui.muted}
              value={draft} onChangeText={setDraft} multiline editable={!busy} style={s.wellInput} />
          </NeumorphicWell>
          {busy ? <DewdropLoader size="sm" /> : <CommunityButton primary label="发送"
            disabled={!draft.trim() && !share} onPress={() => void send()} />}
        </View>
      </View> : permission.reason && <Text style={s.notice}>{permission.reason}</Text>}
    </>}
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
      message="屏蔽后将不再收到对方的私信与消息请求。" confirmLabel="屏蔽"
      onClose={() => setBlockConfirm(false)} onConfirm={() => { void blockUser(); }} />
    <BottomSheet glass visible={actionsOpen} onClose={() => setActionsOpen(false)} title="私信操作">
      <GlassActionGroups main={threadMainActions} danger={threadDangerActions} />
    </BottomSheet>
  </KeyboardAvoidingView>
  </View>;
}

const styles = (ui: UiPalette) => StyleSheet.create({
  report: { alignSelf: "flex-end", alignItems: "center", justifyContent: "center", minHeight: 44, minWidth: 44 },
  page: { flex: 1, paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.gridGap, gap: SPACING.gridGap },
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: "row", alignItems: "center", gap: SPACING.gridGap, minHeight: 48 },
  back: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center", color: ui.ink, fontWeight: "700", fontSize: 17 },
  headerExtra: { minWidth: 40, alignItems: "flex-end" },
  person: { flexDirection: "row", gap: SPACING.gridGap, alignItems: "center", paddingVertical: SPACING.gridGap,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.line },
  personName: { color: ui.ink, fontSize: 15, fontWeight: "600" },
  muted: { color: ui.muted, fontSize: 12 },
  searchWell: { width: "100%" },
  wellInput: {
    minHeight: 42,
    maxHeight: 108,
    color: ui.ink,
    backgroundColor: "transparent",
    paddingHorizontal: SPACING.gridGap,
    paddingVertical: SPACING.concentricPadding,
  },
  actions: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  composer: { gap: SPACING.concentricPadding },
  timeline: { gap: SPACING.concentricPadding, paddingVertical: SPACING.gridGap },
  bubble: { maxWidth: "78%", padding: SPACING.concentricPadding, borderRadius: RADIUS.cardInner, backgroundColor: ui.accentWash },
  mine: { alignSelf: "flex-end" }, other: { alignSelf: "flex-start", backgroundColor: ui.white },
  highlight: { borderColor: ui.accentInk, borderWidth: StyleSheet.hairlineWidth },
  body: { color: ui.ink, fontSize: 15, lineHeight: 22 },
  notice: { color: ui.muted, textAlign: "center", paddingVertical: SPACING.gridGap },
});
