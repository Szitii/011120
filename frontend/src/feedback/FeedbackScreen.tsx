import { formatChineseDateTime } from "../utils/dateFormat";
import { poll } from "../state/polling";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import type { SupportMessage } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import type { ReadReceiptStore } from "../chat/readReceiptCompensation";
import { SUPPORT_PREFERENCE_KEY } from "../messages/chat-preference-model";
import { clearChatUnreadReminder } from "../messages/chat-preferences";
import { makeIdempotencyKey } from "../chat/client";
import { CommunityButton } from "../community/components";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import { RADIUS, CHROME } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useAppIsActive } from "../state/useAppIsActive";
import { mergeSupportMessages, type SupportClient } from "./support";
import appConfig from "../../app.json";

const MAX_BODY_CHARS = 2000;
const SUPPORT_POLL_MS = 15_000;
const platform = Platform.OS === "ios" ? "IOS" : Platform.OS === "android" ? "ANDROID" : "WEB";

export function FeedbackScreen({ client, ownerId, readReceipts, onRead }: {
  client: SupportClient;
  ownerId?: string;
  readReceipts?: ReadReceiptStore;
  onRead?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const active = useAppIsActive();
  const [items, setItems] = useState<SupportMessage[]>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ text: string; cursor?: string }>();
  const [readError, setReadError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const keyboardAvoidRef = useRef<ComponentRef<typeof View>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(Platform.OS === "ios" ? 59 : 0);
  const live = useRef(false);
  const reading = useRef(false);
  const sendingRef = useRef(false);
  const confirmedRead = useRef(false);
  const headId = useRef<string | null | undefined>(undefined);
  const foreground = useRef(active);
  const cursors = useRef(new Set<string>());
  const attempts = useRef(new Map<string, string>());
  const onReadRef = useRef(onRead);
  const readReceiptsRef = useRef(readReceipts);
  const list = useRef<FlatList<SupportMessage>>(null);
  useLayoutEffect(() => {
    onReadRef.current = onRead;
    readReceiptsRef.current = readReceipts;
    foreground.current = active;
  }, [onRead, readReceipts, active]);
  useEffect(() => {
    live.current = true;
    if (ownerId) void clearChatUnreadReminder(ownerId, SUPPORT_PREFERENCE_KEY).catch(() => undefined);
    return () => { live.current = false; };
  }, [ownerId]);

  const load = useCallback(async (older?: string) => {
    if (reading.current) return;
    reading.current = true;
    setLoading(true);
    setError(undefined);
    try {
      const page = await client.support(older);
      if (!live.current) return;
      setItems(current => mergeSupportMessages(current ?? [], page.items));
      if (older !== undefined) {
        cursors.current.add(older);
        setCursor(page.nextCursor && !cursors.current.has(page.nextCursor) ? page.nextCursor : null);
      } else {
        if (headId.current == null || !page.items.some(message => message.id === headId.current)) {
          cursors.current.clear();
          setCursor(page.nextCursor);
        }
        headId.current = page.items[0]?.id ?? null;
      }
      if (older === undefined && foreground.current && (!confirmedRead.current || page.unread > 0)) {
        try {
          const receipt = await client.readSupport();
          if (!live.current) return;
          if (receipt.unread !== 0) throw new Error("Unconfirmed support read.");
          confirmedRead.current = true;
          setReadError("");
          void readReceiptsRef.current?.clearIfCovered("support", "support");
          onReadRef.current?.();
        } catch (problem) {
          if (!live.current) return;
          confirmedRead.current = false;
          setReadError(`未能标为已读。${safeClientMessage(problem).title}`);
          if (!(problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status))) {
            void readReceiptsRef.current?.record({ kind: "support", conversationId: "support" });
            onReadRef.current?.();
          }
        }
      }
    } catch (problem) {
      if (live.current) {
        setError({ text: safeClientMessage(problem).title, cursor: older });
        if (older === undefined && foreground.current && !(problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status))) {
          void readReceiptsRef.current?.record({ kind: "support", conversationId: "support" });
          onReadRef.current?.();
        }
      }
      return false;
    } finally {
      reading.current = false;
      if (live.current) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (!active) return;
    return poll(load, SUPPORT_POLL_MS);
  }, [active, load]);

  const body = draft.trim();
  const size = Array.from(body).length;
  async function send() {
    if (!size || size > MAX_BODY_CHARS || sendingRef.current) return;
    const key = attempts.current.get(body) ?? makeIdempotencyKey("support-msg");
    attempts.current.set(body, key);
    sendingRef.current = true;
    setSending(true);
    setSendError("");
    try {
      const message = await client.sendSupport({ body, appVersion: appConfig.expo.version, platform }, key);
      if (!live.current) return;
      if (!message?.id || message.kind !== "OWNER") throw new Error("Unconfirmed support message.");
      attempts.current.delete(body);
      setDraft("");
      setItems(current => mergeSupportMessages(current ?? [], [message]));
      list.current?.scrollToOffset({ offset: 0, animated: true });
      onReadRef.current?.();
      void load();
    } catch (problem) {
      if (live.current) setSendError(problem instanceof ApiProblemError && problem.status === 409
        ? "暂时无法发送。可能已达到每日发送上限，请稍后重试。" : safeClientMessage(problem).title);
    } finally {
      sendingRef.current = false;
      if (live.current) setSending(false);
    }
  }

  return (
    <View
      ref={keyboardAvoidRef}
      style={styles.page}
      onLayout={() => {
        keyboardAvoidRef.current?.measureInWindow((_x, y) => {
          if (Platform.OS === "ios" && Number.isFinite(y) && y >= 0) {
            setKeyboardOffset(Math.round(y));
          }
        });
      }}
    >
      <KeyboardAvoidingView
        style={styles.page}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? keyboardOffset : 0}
      >
        <Text accessibilityRole="header" style={styles.heading}>官方对话</Text>
        {readError !== "" && <View style={styles.status}>
          <Text accessibilityRole="alert" style={styles.meta}>{readError}</Text>
          <CommunityButton label="重试标为已读" disabled={loading} onPress={() => void load()} />
        </View>}
        {!items && !error ? <ScreenSkeleton variant="chat" label="正在读取官方对话" /> : (
          <FlatList ref={list} inverted data={items ?? []} keyExtractor={message => message.id}
            style={styles.timeline}
            contentContainerStyle={styles.history}
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const label = item.kind === "TEAM" ? "人工客服" : item.kind === "NOTICE" ? "系统处理通知" : item.kind === "ANNOUNCEMENT" ? "官方公告" : undefined;
              const system = item.kind === "NOTICE" || item.kind === "ANNOUNCEMENT";
              return <View style={[styles.bubble, system ? styles.system : item.kind === "OWNER" ? styles.owner : styles.team]}>
                {label && <Text style={styles.label}>{label}</Text>}
                <Text selectable style={[styles.body, item.kind === "ANNOUNCEMENT" && styles.announcement]}>{item.body}</Text>
                {item.kind === "NOTICE" && <Text style={styles.meta}>如需申诉，请直接在此对话中回复。</Text>}
                <Text style={styles.meta}>{formatChineseDateTime(item.createdAt)}</Text>
              </View>;
            }}
            ListEmptyComponent={!error ? <GlassEmptyState compact icon="chatbubble-ellipses-outline" title="还没有消息" subtitle="有问题可以直接发给人工客服。" /> : undefined}
            ListFooterComponent={error || cursor ? <View style={styles.status}>
              {error && <Text accessibilityRole="alert" style={styles.meta}>{error.text}</Text>}
              <CommunityButton label={error ? "重试加载" : "加载更早消息"} disabled={loading}
                onPress={() => void load(error ? error.cursor : cursor ?? undefined)} />
            </View> : undefined}
          />
        )}
        <View style={styles.composer}>
          <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
          {sendError !== "" && <Text accessibilityRole="alert" style={styles.meta}>{sendError}</Text>}
          {size > MAX_BODY_CHARS && <Text accessibilityRole="alert" style={styles.meta}>消息最多 2000 字。</Text>}
          <View style={styles.row}>
            <WellTextInput accessibilityLabel="官方对话消息" multiline editable={!sending} value={draft}
              onChangeText={value => { setDraft(value); setSendError(""); }} maxLength={MAX_BODY_CHARS * 2}
              placeholder="写给人工客服…" placeholderTextColor={ui.placeholder} containerStyle={styles.inputWrap} style={styles.input} />
            <CommunityButton primary label={sending ? "发送中…" : sendError ? "重试发送" : "发送"}
              disabled={!size || size > MAX_BODY_CHARS || sending} onPress={() => void send()} />
          </View>
          {sending && <DewdropLoader size="sm" accessibilityLabel="正在发送" />}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  heading: { paddingHorizontal: CHROME.screenInset, paddingVertical: 8, color: ui.ink, fontSize: 20, fontWeight: "700" },
  timeline: { flex: 1 },
  history: { padding: CHROME.screenInset, gap: 10 },
  bubble: { maxWidth: "86%", paddingHorizontal: 12, paddingVertical: 10, borderRadius: RADIUS.bubble, gap: 4 },
  team: { alignSelf: "flex-start", backgroundColor: ui.white },
  owner: { alignSelf: "flex-end", backgroundColor: ui.accentWash },
  system: { alignSelf: "center", backgroundColor: ui.white, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, maxWidth: "100%" },
  label: { color: ui.accentInk, fontWeight: "600", fontSize: 12 },
  body: { color: ui.ink, fontSize: 15 },
  announcement: { textAlign: "center" },
  meta: { color: ui.muted, fontSize: 12 },
  empty: { color: ui.muted, textAlign: "center" },
  status: { paddingHorizontal: CHROME.screenInset, gap: 6 },
  composer: { marginHorizontal: CHROME.screenInset, padding: CHROME.gridGap, gap: 6 },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  inputWrap: { flex: 1, minWidth: 0 },
  input: { minHeight: 44, maxHeight: 112, color: ui.ink, paddingHorizontal: 12, paddingVertical: 10 },
});
