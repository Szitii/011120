import { formatChineseDateTime } from "../utils/dateFormat";
import { poll } from "../state/polling";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { growingField } from "../components/web-field";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { FlatList, Platform, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import type { SupportMessage } from "../../../contracts/chat";
import { ApiProblemError, isRateLimited, safeClientMessage } from "../adapters/real-api";
import { SUPPORT_PREFERENCE_KEY } from "../messages/chat-preference-model";
import { clearChatUnreadReminder } from "../messages/chat-preferences";
import { makeIdempotencyKey } from "../chat/client";
import { chatDraftKey, type ChatDraftStore } from "../chat/draftStore";
import { CommunityButton } from "../community/components";
import { ScreenSkeleton } from "../theme/ScreenSkeleton";
import { RADIUS, CHROME } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useAppIsActive } from "../state/useAppIsActive";
import { mergeSupportMessages, newestSupportMessage, withoutWithdrawn, type SupportClient } from "./support";
import appConfig from "../../app.json";

const MAX_BODY_CHARS = 2000;
const SUPPORT_POLL_MS = 15_000;
const VIEWABILITY = { viewAreaCoveragePercentThreshold: 10 };
type Viewable = NonNullable<ComponentProps<typeof FlatList<SupportMessage>>["onViewableItemsChanged"]>;
const platform = Platform.OS === "ios" ? "IOS" : Platform.OS === "android" ? "ANDROID" : "WEB";

// The same words keep their key until they are sent, also when the page is closed and opened again meanwhile.
const attempts = new Map<string, string>();

export function FeedbackScreen({ client, ownerId, draftStore, onRead }: {
  client: SupportClient;
  ownerId?: string;
  draftStore?: ChatDraftStore;
  /** `unread`: what the server still counts; left out when it has to be asked. */
  onRead?: (unread?: number) => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const active = useAppIsActive();
  const [items, setItems] = useState<SupportMessage[]>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ text: string; cursor?: string }>();
  const [readError, setReadError] = useState("");
  const draftKey = chatDraftKey(ownerId, { support: true });
  const [draft, showDraft] = useState(() => draftStore?.read(draftKey).text ?? "");
  const setDraft = (text: string) => { showDraft(text); draftStore?.write(draftKey, { text, mentions: [] }); };
  // What was still on its way when the page was closed leaves the box here too.
  useEffect(() => draftKey && draftStore ? draftStore.subscribe?.(() => showDraft(draftStore.read(draftKey).text)) : undefined, [draftStore, draftKey]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const live = useRef(false);
  const reading = useRef(false);
  const sendingRef = useRef(false);
  const unread = useRef(0);
  const seen = useRef<SupportMessage | undefined>(undefined);
  const marking = useRef(false);
  const marked = useRef<string | undefined>(undefined);
  const headId = useRef<string | null | undefined>(undefined);
  const foreground = useRef(active);
  const cursors = useRef(new Set<string>());
  const onReadRef = useRef(onRead);
  const list = useRef<FlatList<SupportMessage>>(null);
  useLayoutEffect(() => {
    onReadRef.current = onRead;
    foreground.current = active;
  }, [onRead, active]);
  useEffect(() => {
    live.current = true;
    if (ownerId) void clearChatUnreadReminder(ownerId, SUPPORT_PREFERENCE_KEY).catch(() => undefined);
    return () => { live.current = false; };
  }, [ownerId]);

  // Up to what has been on screen: a message that came in meanwhile stays unread.
  const markRead = useCallback(async () => {
    const target = seen.current;
    if (!target || !unread.current || marking.current || marked.current === target.id || !foreground.current) return;
    marking.current = true;
    let again = false;
    try {
      const receipt = await client.readSupport(target.id);
      again = seen.current?.id !== target.id;
      marked.current = target.id;
      unread.current = receipt.unread;
      if (!live.current) return;
      setReadError("");
      onReadRef.current?.(receipt.unread);
    } catch (problem) {
      if (!live.current || isRateLimited(problem)) return;
      // Withdrawn while it was shown: the next page leaves it out.
      if (problem instanceof ApiProblemError && problem.status === 404) seen.current = undefined;
      else setReadError(`未能标为已读。${safeClientMessage(problem).title}`);
    } finally {
      marking.current = false;
      if (again && live.current) void markRead();
    }
  }, [client]);
  const onViewable = useCallback<Viewable>(({ viewableItems }) => {
    seen.current = newestSupportMessage(seen.current, viewableItems.map(row => row.item));
    void markRead();
  }, [markRead]);

  const load = useCallback(async (older?: string) => {
    if (reading.current) return;
    reading.current = true;
    setLoading(true);
    setError(undefined);
    try {
      const page = await client.support(older);
      if (!live.current) return;
      setItems(current => mergeSupportMessages(older === undefined ? withoutWithdrawn(current ?? [], page.items) : current ?? [], page.items));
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
      if (older === undefined) {
        unread.current = page.unread;
        // A new message is marked once it is drawn (onViewable), not when it arrives.
        if (seen.current?.id === page.items[0]?.id) void markRead();
      }
    } catch (problem) {
      // A repeated read that has to wait says nothing: what is on screen is still good.
      if (live.current && !(isRateLimited(problem) && older === undefined && headId.current !== undefined)) {
        setError({ text: safeClientMessage(problem).title, cursor: older });
      }
      return false;
    } finally {
      reading.current = false;
      if (live.current) setLoading(false);
    }
  }, [client, markRead]);

  useEffect(() => {
    if (!active) return;
    return poll(load, SUPPORT_POLL_MS);
  }, [active, load]);

  const body = draft.trim();
  const size = Array.from(body).length;
  async function send() {
    if (!size || size > MAX_BODY_CHARS || sendingRef.current) return;
    const attempt = `${ownerId}|${body}`;
    const key = attempts.get(attempt) ?? makeIdempotencyKey("support-msg");
    attempts.set(attempt, key);
    sendingRef.current = true;
    setSending(true);
    setSendError("");
    try {
      const message = await client.sendSupport({ body, appVersion: appConfig.expo.version, platform }, key);
      if (!message?.id || message.kind !== "OWNER") throw new Error("Unconfirmed support message.");
      attempts.delete(attempt);
      // Also when the page is closed by now: sent words must not wait in the box.
      if (draftStore?.read(draftKey).text.trim() === body) draftStore.clear(draftKey);
      if (!live.current) return;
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
      <KeyboardSafeFormView fixedContent>
        <Text accessibilityRole="header" style={styles.heading}>官方对话</Text>
        {readError !== "" && <View style={styles.status}>
          <Text accessibilityRole="alert" style={styles.meta}>{readError}</Text>
          <CommunityButton label="重试标为已读" disabled={loading} onPress={() => void markRead()} />
        </View>}
        {!items && !error ? <ScreenSkeleton variant="chat" label="正在读取官方对话" /> : (
          <FlatList ref={list} inverted data={items ?? []} keyExtractor={message => message.id}
            style={styles.timeline}
            contentContainerStyle={styles.history}
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            viewabilityConfig={VIEWABILITY} onViewableItemsChanged={onViewable}
            renderItem={({ item }) => {
              const label = item.kind === "TEAM" ? "人工客服" : item.kind === "NOTICE" ? "系统通知" : item.kind === "ANNOUNCEMENT" ? "官方公告" : undefined;
              const system = item.kind === "NOTICE" || item.kind === "ANNOUNCEMENT";
              return <View style={[styles.bubble, system ? styles.system : item.kind === "OWNER" ? styles.owner : styles.team]}>
                {label && <Text style={styles.label}>{label}</Text>}
                <Text selectable style={[styles.body, item.kind === "ANNOUNCEMENT" && styles.announcement]}>{item.body}</Text>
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
              placeholder="写给人工客服…" placeholderTextColor={ui.placeholder} containerStyle={styles.inputWrap} style={[styles.input, growingField]} />
            <CommunityButton primary label={sending ? "发送中…" : sendError ? "重试发送" : "发送"}
              disabled={!size || size > MAX_BODY_CHARS || sending} onPress={() => void send()} />
          </View>
          {sending && <DewdropLoader size="sm" accessibilityLabel="正在发送" />}
        </View>
      </KeyboardSafeFormView>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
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
