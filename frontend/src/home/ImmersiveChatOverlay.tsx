import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Keyboard, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Modal } from "../components/AppModal";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ChatMessage } from "../../../contracts/chat";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { aiIdentity } from "../chat/ai-identity";
import { DewdropLoader } from "../components/DewdropLoader";
import { ChatHistoryImage } from "../chat/ChatHistoryImage";
import { displayChatContent, FAVORITE_STICKER_BODY, isFavoriteSticker } from "../chat/chat-content";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { Pressable } from "../components/TouchTarget";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { sliceImmersiveMessages } from "./immersiveChat";

export function ImmersiveChatOverlay({
  visible,
  chatClient,
  companionId,
  companionName,
  bottomInset = 0,
  onClose,
  onOpenFullChat,
}: {
  visible: boolean;
  chatClient?: ChatClient;
  companionId?: string;
  companionName: string;
  bottomInset?: number;
  onClose: () => void;
  onOpenFullChat?: () => void;
}) {
  const { ui } = useSkin();
  const [expanded, setExpanded] = useState(false);
  const [chatId, setChatId] = useState<string>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [replying, setReplying] = useState(false);
  const [previewUri, setPreviewUri] = useState<string>();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const activeScopeRef = useRef("");
  const lastAttempt = useRef<{ text: string; key: string; openKey: string } | undefined>(undefined);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEvent, e => setKeyboardHeight(e.endCoordinates?.height ?? 0));
    const s2 = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => { s1.remove(); s2.remove(); };
  }, []);

  const loadThread = useCallback(async () => {
    if (!visible || !chatClient || !companionId) return;
    const scopeToken = `${companionId}:${Date.now()}`;
    activeScopeRef.current = scopeToken;
    setError("");
    let hydratedFromCache = false;
    try {
      const localMap = chatClient.localHistory?.();
      if (localMap) {
        const listSnap = await chatClient.listChats();
        if (activeScopeRef.current !== scopeToken) return;
        const directSnap = listSnap.items.find(
          chat => chat.direct && chat.members.some(member => member.companionId === companionId),
        );
        if (directSnap) {
          setChatId(directSnap.id);
          const cached = localMap.get(directSnap.id);
          if (cached?.length) {
            setMessages([...cached]);
            hydratedFromCache = true;
          }
        }
      }
    } catch { /* Continue to network fetch below. */ }
    if (!hydratedFromCache) setLoading(true);
    try {
      const list = await chatClient.listChats();
      if (activeScopeRef.current !== scopeToken) return;
      const direct = list.items.find(
        chat => chat.direct && chat.members.some(member => member.companionId === companionId),
      );
      const targetChat = direct ?? await chatClient.openChat([companionId], undefined, `immersive-open-${companionId}-${Date.now()}`);
      if (activeScopeRef.current !== scopeToken) return;
      setChatId(targetChat.id);
      const cached = chatClient.localHistory?.()?.get(targetChat.id);
      if (cached?.length && !hydratedFromCache) setMessages([...cached]);
      const page = await chatClient.getChat(targetChat.id);
      if (activeScopeRef.current !== scopeToken) return;
      setMessages(page.items);
      const last = page.items.at(-1);
      if (last && chatClient.markRead) {
        void chatClient.markRead(targetChat.id, last.id).catch(() => undefined);
      }
    } catch (err) {
      if (activeScopeRef.current === scopeToken) {
        setError(safeClientMessage(err).title);
      }
    } finally {
      if (activeScopeRef.current === scopeToken) setLoading(false);
    }
  }, [chatClient, companionId, visible]);

  useEffect(() => {
    if (!visible) {
      activeScopeRef.current = "";
      setExpanded(false);
      setKeyboardHeight(0);
      return;
    }
    void loadThread();
  }, [loadThread, visible]);

  async function send() {
    const text = draft.trim();
    if (!text || !chatClient || !companionId || sending) return;
    setSending(true);
    setError("");
    // A timeout may hide a message that arrived: the same words go out again under the same key.
    const attempt = lastAttempt.current?.text === text ? lastAttempt.current
      : { text, key: `immersive-send-${companionId}-${Date.now()}`, openKey: `immersive-open-${companionId}-${Date.now()}` };
    lastAttempt.current = attempt;
    try {
      let targetId = chatId;
      if (!targetId) {
        const opened = await chatClient.openChat([companionId], undefined, attempt.openKey);
        targetId = opened.id;
        setChatId(targetId);
      }
      const res = await chatClient.sendMessage(targetId, text, undefined, attempt.key);
      lastAttempt.current = undefined;
      setDraft("");
      setMessages(prev => (prev.some(item => item.id === res.message.id) ? prev : [...prev, res.message]));
      if (chatClient.markRead) {
        void chatClient.markRead(targetId, res.message.id).catch(() => undefined);
      }
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      if (res.replying) {
        setReplying(true);
        const scopeSnap = activeScopeRef.current;
        setTimeout(() => {
          if (activeScopeRef.current !== scopeSnap) return;
          void chatClient.getChat(targetId!).then(page => {
            if (activeScopeRef.current !== scopeSnap) return;
            setMessages(page.items);
            const latest = page.items.at(-1);
            if (latest && chatClient.markRead) {
              void chatClient.markRead(targetId!, latest.id).catch(() => undefined);
            }
            requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
          }).catch(() => undefined).finally(() => {
            if (activeScopeRef.current === scopeSnap) setReplying(false);
          });
        }, 1600);
      }
    } catch (err) {
      setError(safeClientMessage(err).title);
    } finally {
      setSending(false);
    }
  }

  if (!visible) return null;

  const shown = sliceImmersiveMessages(messages, expanded);
  const bottomOffset = keyboardHeight > 0 ? keyboardHeight + 8 : bottomInset + 12;

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <LiquidGlassSurface glass borderRadius={RADIUS.cardInner} style={[styles.card, expanded && styles.cardExpanded]}>
        <View style={styles.header}>
          <View style={styles.heading}>
            <Text style={[styles.title, { color: ui.ink }]} numberOfLines={1}>{companionName}</Text>
            <Text style={[styles.identity, { color: ui.muted }]} numberOfLines={1}>{aiIdentity(true)}</Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={expanded ? "收起对话" : "展开半屏对话"}
              onPress={() => setExpanded(value => !value)} style={styles.iconBtn}>
              <Ionicons name={expanded ? "chevron-down" : "chevron-up"} size={18} color={ui.ink} />
            </Pressable>
            {onOpenFullChat && (
              <Pressable accessibilityRole="button" accessibilityLabel="进入完整聊天页"
                onPress={onOpenFullChat} style={styles.iconBtn}>
                <Ionicons name="expand-outline" size={16} color={ui.ink} />
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel="收起轻聊天"
              onPress={onClose} style={styles.iconBtn}>
              <Ionicons name="close" size={18} color={ui.ink} />
            </Pressable>
          </View>
        </View>
        {loading && shown.length === 0 ? (
          <View style={styles.loader}><DewdropLoader size="sm" accessibilityLabel="正在加载对话" /></View>
        ) : (
          <ScrollView ref={scrollRef} style={[styles.list, expanded && styles.listExpanded]}
            contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled">
            {shown.length === 0 ? (
              <Text style={[styles.empty, { color: ui.muted }]}>说句话吧，房间里的时光会一直留在这里。</Text>
            ) : shown.map(item => {
              const isUser = item.companionId === null;
              const sticker = isFavoriteSticker(item);
              const hasImages = !!item.images?.length;
              const parsed = displayChatContent(item.body, item.share);
              const hidePlaceholder = (hasImages && item.body?.trim() === "[图片]")
                || (sticker && hasImages)
                || (!!item.share && item.body?.trim() === "[分享]");
              const textBody = hidePlaceholder
                ? ""
                : item.body === FAVORITE_STICKER_BODY
                  ? "表情"
                  : parsed.text;
              return (
                <View key={item.id} style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleOther,
                  { backgroundColor: sticker && hasImages ? "transparent" : (isUser ? ui.accentWash : ui.readingSurface) }]}>
                  {hasImages && (
                    <View style={styles.mediaList}>
                      {item.images!.map(image => (
                        <View key={image.path} style={styles.mediaThumbWrap}>
                          <ChatHistoryImage
                            image={image}
                            storage={chatClient?.imageStorage}
                            sticker={sticker}
                            onOpen={uri => setPreviewUri(uri)}
                          />
                        </View>
                      ))}
                    </View>
                  )}
                  {!!textBody && <Text style={[styles.bubbleText, { color: ui.ink }]}>{textBody}</Text>}
                </View>
              );
            })}
            {replying && <Text style={[styles.empty, { color: ui.muted }]}>{companionName}正在输入…</Text>}
          </ScrollView>
        )}
        {!!error && <Text accessibilityRole="alert" style={[styles.error, { color: ui.danger }]}>{error}</Text>}
        <View style={styles.inputRow}>
          <View style={styles.inputBox}>
            <WellTextInput value={draft} onChangeText={setDraft} editable={!sending}
              placeholder={`和${companionName}聊点什么…`}
              returnKeyType="send" onSubmitEditing={() => void send()} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="发送消息"
            disabled={sending || !draft.trim()} onPress={() => void send()}
            style={[styles.sendBtn, { backgroundColor: draft.trim() ? ui.accent : ui.accentWash }]}>
            <Ionicons name="arrow-up" size={18} color={draft.trim() ? ui.onDark : ui.muted} />
          </Pressable>
        </View>
      </LiquidGlassSurface>
      <Modal visible={!!previewUri} transparent animationType="fade" onRequestClose={() => setPreviewUri(undefined)}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭大图预览" style={styles.previewBackdrop}
          onPress={() => setPreviewUri(undefined)}>
          {previewUri && <Image source={{ uri: previewUri }} style={styles.previewImage} contentFit="contain" transition={0} />}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 12, right: 12, zIndex: 1350 },
  card: { padding: SPACING.concentricPadding, gap: 8 },
  cardExpanded: { maxHeight: 420 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: "600" },
  identity: { fontSize: 11, lineHeight: 14 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  loader: { paddingVertical: 14, alignItems: "center" },
  list: { maxHeight: 132 },
  listExpanded: { maxHeight: 260 },
  listContent: { gap: 6, paddingVertical: 2 },
  empty: { fontSize: 13, lineHeight: 18 },
  bubble: { maxWidth: "86%", borderRadius: 14, paddingHorizontal: 11, paddingVertical: 7 },
  bubbleUser: { alignSelf: "flex-end" },
  bubbleOther: { alignSelf: "flex-start" },
  mediaList: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 2 },
  mediaThumbWrap: { maxWidth: 132, maxHeight: 82, borderRadius: 10, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  previewBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.84)", alignItems: "center", justifyContent: "center", padding: 20 },
  previewImage: { width: "100%", height: "80%" },
  error: { fontSize: 12 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  inputBox: { flex: 1 },
  sendBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
