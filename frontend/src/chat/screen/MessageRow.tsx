import Ionicons from "@expo/vector-icons/Ionicons";
import { memo, type RefObject } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ChatImage, ChatMessage } from "../../../../contracts/chat";
import type { QuoteInput } from "../../album/store";
import { SHARE_UNAVAILABLE, type CommunityShareTarget } from "../../community/share-message";
import { Pressable } from "../../components/TouchTarget";
import { bubbleCorners } from "../../theme/chatBubbles";
import { SPACING } from "../../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { hapticImpactLight, hapticImpactMedium } from "../../utils/haptics";
import { formatChatAction } from "../actions";
import { AI_VOICE_MARK } from "../ai-identity";
import { chatActivityFeedback } from "../chat-activity";
import { displayChatContent, HIDDEN_CHAT_TOOL_CONTENT, isFavoriteSticker, unavailableShareReply } from "../chat-content";
import { recalledReply } from "../chat-recall";
import { ChatBubbleMotionRow } from "../ChatBubbleMotionRow";
import { ChatHistoryImage } from "../ChatHistoryImage";
import { isPureEmojiMessage, type ChatThemeStyles } from "../ChatSurface";
import type { ChatClient } from "../client";
import { CommunityShareCard, type ResolveSharedImage } from "../CommunityShareCard";
import { connectionFailureMessage } from "../connection-failure";
import type { FavoriteDeliveryStatus } from "../favorite-delivery";
import { RecordCard } from "../ForwardSheet";
import { chatReminderLabel } from "../reminders";
import { VoiceWaveLine } from "../VoiceWaveLine";
import { ChatAvatar } from "./ChatAvatar";
import { normalizeBracketedOwnerAction, type RowPlace } from "./message-groups";
import { createStyles } from "./styles";
import { messageAnchorId, type LocalDelivery } from "./timeline";
import { VoiceTriggerCircle } from "./VoiceTriggerCircle";

const replyFailureMessages = {
  UNAVAILABLE: "当前没有可用模型，家机暂时无法回复。",
  DISABLED: "平台今天的用量满了，或者模型暂停了，请稍后再来。",
  ERROR: "这条回复没发出来，可以重试",
};

/** The message a menu is open for, and what of it can be used there. */
export type MessageFocus = { messageId: string; reportable: boolean; quote?: QuoteInput; voice?: ChatMessage; image?: ChatImage };

/** What a row can ask of the page. Read when something is pressed, so a new function does not draw the rows again. */
export type RowActions = {
  openProfile: (companionId: string | null) => void;
  openConnection: (companionId: string) => void;
  openShare: (share: CommunityShareTarget) => void;
  openPhoto: (photo: { messageId: string; uri: string; path: string }) => void;
  toast: (text: string) => void;
  report: (id: string) => void;
  clearNotice: () => void;
  focus: (focus: MessageFocus) => void;
  /** Held down: the bubble gives way a little. */
  held: (id: string) => void;
  tapped: (id: string) => void;
  copy: (text: string) => void;
  quote: (quote: QuoteInput) => void;
  findQuoted: (id: string) => void;
  retry: (id: string) => void;
  reedit: () => void;
  play: (id: string) => void;
  toggleTranscript: (id: string) => void;
  handleFailure: (key: string) => void;
  select: (id: string) => void;
};

/** The same for every row of the page, and one object as long as nothing in it changes. */
export type RowPage = {
  client: ChatClient;
  chatId?: string;
  direct: boolean;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string | null;
  theme: ChatThemeStyles;
  maxBubbleWidth: number;
  groupReadOnly: boolean;
  /** Something is being recorded. */
  voiceBusy: boolean;
  /** Messages are being chosen: to forward, delete or capture them, or for a report. */
  selecting?: "messages" | "report";
  remindersSilent?: boolean;
  resolveSharedImage?: ResolveSharedImage;
  stickerShown: (path: string) => void;
};

/**
 * One row of the chat. It is drawn again only when something about this message changes: besides `item`, `local` and
 * `page`, which stay the same objects, every prop is a plain value. What depends on the clock is worked out by the page.
 */
export const MessageRow = memo(function MessageRow({
  item, local, page, actions, senderName, senderAvatar, time, firstUnread, joinsOlder, joinsNewer, repeatsAction,
  highlighted, selected, selectable, canRecall, reedit, recent, liked, heldTimes, likedTimes,
  voiceStatus, voiceLeft, transcript, quoteGone, retrying, quotaText, deliveryKey, delivery, stickerFading, stickerPreview,
}: RowPlace & {
  item: ChatMessage;
  local?: LocalDelivery;
  page: RowPage;
  actions: RefObject<RowActions>;
  senderName: string;
  senderAvatar?: string | null;
  highlighted: boolean;
  selected: boolean;
  /** One more can still be chosen, or this one let go again. */
  selectable: boolean;
  canRecall: boolean;
  /** The user took it back just now: its words can go into the input again. */
  reedit: boolean;
  /** Came while the page was open. */
  recent: boolean;
  liked: boolean;
  heldTimes: number;
  likedTimes: number;
  voiceStatus?: "loading" | "playing" | "error" | "expired";
  /** Seconds still to play. */
  voiceLeft?: number;
  transcript: boolean;
  /** What became of the message this one quotes. */
  quoteGone?: "recalled" | "unavailable";
  retrying: boolean;
  /** What to say when the free replies are used up. */
  quotaText?: string;
  /** A favorite sticker that is on its way, or did not get through. */
  deliveryKey?: string;
  delivery?: FavoriteDeliveryStatus;
  stickerFading: boolean;
  /** The sticker's picture on this phone. */
  stickerPreview?: string;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const { client, ownerId, ownerName, ownerAvatar, theme, maxBubbleWidth, groupReadOnly, voiceBusy } = page;
  const selecting = page.selecting !== undefined;
  const labels = <>
    {firstUnread && <View style={styles.unreadDivider}>
      <View style={styles.unreadDividerRule} />
      <Text accessibilityRole="header" style={styles.newMessageLabel}>以下为未读消息</Text>
      <View style={styles.unreadDividerRule} />
    </View>}
    {time && (
      <View style={styles.dividerRow}>
        <View style={styles.microDash} />
        <Text style={styles.timeDivider}>{time}</Text>
        <View style={styles.microDash} />
      </View>
    )}
  </>;

  if (local) {
    const row = local.row;
    const request = local.kind === "media" ? local.row.request : undefined;
    return <View nativeID={messageAnchorId(item.id)}>
      {labels}
      <View style={[styles.msgRow, styles.msgRowMine]} accessibilityLiveRegion="polite">
        <ChatAvatar entityId={ownerId} name={ownerName} owner avatar={ownerAvatar} size={32}
          onPress={() => actions.current.openProfile(null)} />
        <View style={[styles.bubbleWrapMine, { maxWidth: maxBubbleWidth }]}>
          <View style={[styles.bubble, { backgroundColor: theme.mineBg }]}>
            {request?.kind === "message" && <View style={[styles.photoStack, styles.photoStackMine]}>
              {request.images.map(({ input, previewUri }) => <ChatHistoryImage key={input.path}
                previewUri={previewUri}
                image={{ path: input.path, width: input.width ?? null, height: input.height ?? null, seen: null }} />)}
            </View>}
            {local.kind === "text" ? <Text selectable style={[styles.msgText, { color: theme.mineText }]}>{local.row.text}</Text>
              : request && (request.kind === "voice" || !!request.text) &&
                <Text selectable style={[styles.msgText, { color: theme.mineText }]}>
                  {request.kind === "voice" ? "语音 · " + Math.ceil(request.input.durationMs / 1000) + " 秒" : request.text}
                </Text>}
          </View>
          {row.state !== "failed" && <Text style={styles.senderLabel}>{row.state === "queued" ? "等待发送" : "发送中"}</Text>}
        </View>
        {row.state === "failed" && <Pressable accessibilityRole="button" accessibilityLabel="处理发送失败的消息"
          style={styles.failureAction} onPress={() => actions.current.handleFailure(item.id)}>
          <Ionicons name="alert-circle" size={21} color={ui.danger} />
        </Pressable>}
      </View>
    </View>;
  }

  if (item.status === "RECALLED") return (
    <View nativeID={messageAnchorId(item.id)} style={highlighted ? styles.highlightedMessage : undefined}>
      {labels}
      <View style={styles.recallRow}>
        <Text style={styles.recallText}>{item.companionId === null ? "你撤回了一条消息" : "对方撤回了一条消息"}</Text>
        {reedit &&
          <Pressable accessibilityRole="button" onPress={() => actions.current.reedit()} disabled={voiceBusy}
            hitSlop={SPACING.concentricPadding}>
            <Text style={styles.reeditText}>重新编辑</Text>
          </Pressable>}
      </View>
    </View>
  );

  const report = () => actions.current.report(item.id);
  const selectionControl = selecting && item.status === "SENT" && deliveryKey !== item.id
    ? <Pressable accessibilityRole="checkbox" accessibilityLabel={selected ? "取消选中此消息" : "选中此消息"}
        accessibilityState={{ checked: selected, disabled: !selectable }} disabled={!selectable}
        style={[StyleSheet.absoluteFill, styles.reportSelect, page.selecting === "report" && item.companionId === null && styles.reportSelectMine]}
        onPress={() => actions.current.select(item.id)}>
        <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={22} color={selected ? ui.accentInk : ui.muted} />
      </Pressable> : null;
  const canReport = Boolean(page.chatId && client.reportChat && item.status === "SENT");
  if (repeatsAction) return <View nativeID={messageAnchorId(item.id)}>{labels}</View>;
  const echoedAction = !item.images?.length && !item.audio ? normalizeBracketedOwnerAction(item.body)?.label : undefined;
  if (item.action || echoedAction) return <View nativeID={messageAnchorId(item.id)}>{labels}
    <View style={selected ? styles.highlightedMessage : undefined}>
      <Pressable disabled={(!canReport && !canRecall) || selecting}
        onLongPress={() => actions.current.focus({ messageId: item.id, reportable: canReport })}
        accessibilityActions={canReport && !selecting ? [{ name: "report", label: "举报" }] : undefined}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === "report") report(); }}>
        <View style={styles.dividerRow}>
          <View style={styles.microDash} />
          <Text style={styles.actionEvent}>{item.action ? formatChatAction(item.action, item.companionId) : echoedAction}</Text>
          <View style={styles.microDash} />
        </View>
      </Pressable>
      {selectionControl}
    </View>
  </View>;

  const isMine = item.companionId === null;
  const activityFeedback = isMine ? undefined : chatActivityFeedback(item.activities);
  const reminderLabel = !isMine && page.direct ? chatReminderLabel(item) : undefined;
  const connectionProblem = connectionFailureMessage(item);
  const failedCompanionId = connectionProblem ? item.companionId : null;
  const audioLength = item.audio ? Math.max(1, Math.ceil(item.audio.durationMs / 1000)) : 0;
  const voiceLabel = voiceStatus === "loading" ? "取消加载"
    : voiceStatus === "playing" ? "停止播放" : voiceStatus === "expired" ? "语音已过期" : "播放语音";
  const sticker = isFavoriteSticker(item);
  const unconfirmed = delivery && delivery !== "sent";
  const display = displayChatContent(item.body, item.share);
  const content = { ...display, reply: recalledReply(unavailableShareReply(display.reply, () => quoteGone === "unavailable"),
    () => quoteGone === "recalled") };
  if (content.toolOnly && !item.audio && !item.images?.length && !content.reply && item.status === "SENT") return (
    <View nativeID={messageAnchorId(item.id)} style={highlighted ? styles.highlightedMessage : undefined}>
      {labels}
      <Pressable style={styles.recallRow}
        onLongPress={canReport ? () => actions.current.focus({ messageId: item.id, reportable: true }) : undefined}
        accessibilityActions={canReport ? [{ name: "report", label: "举报" }] : undefined}
        onAccessibilityAction={event => { if (canReport && event.nativeEvent.actionName === "report") report(); }}>
        <Text style={styles.recallText}>{HIDDEN_CHAT_TOOL_CONTENT}</Text>
      </Pressable>
    </View>
  );
  const recallable = canRecall && !unconfirmed;
  const forwarded = item.status === "SENT" ? content.forwarded : undefined;
  const imageOnly = !!item.images?.length && (!content.text || content.text === "[图片]" || sticker);
  const readableBody = sticker ? "收藏表情" : imageOnly ? "图片"
    : content.text || (item.audio ? "语音消息" : "");
  const quotePayload: QuoteInput | undefined = page.chatId && !delivery && readableBody && item.status === "SENT"
    ? { chatId: page.chatId, messageId: item.id, speaker: senderName, text: readableBody, sentAt: item.sentAt }
    : undefined;
  const canQuoteToInput = Boolean(quotePayload && !groupReadOnly && !voiceBusy);
  const openMenu = (focus: Omit<MessageFocus, "messageId" | "reportable">) => {
    actions.current.clearNotice();
    actions.current.focus({ messageId: item.id, reportable: canReport, ...focus });
  };
  const holdBubble = (focus: Omit<MessageFocus, "messageId" | "reportable">) => () => {
    hapticImpactMedium();
    actions.current.held(item.id);
    openMenu(focus);
  };
  const openMessageMenu = quotePayload || canReport || recallable ? holdBubble({ quote: quotePayload }) : undefined;
  const reportAction = canReport ? [{ name: "report", label: "举报" }] : [];
  const textA11yActions = quotePayload
    ? [
        ...reportAction,
        { name: "copy", label: "复制文字" },
        ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用回复" }] : []),
      ]
    : reportAction;
  const voiceA11yActions = content.text
    ? [
        ...reportAction,
        { name: "transcript", label: transcript ? "收起文字" : "转文字" },
        { name: "copy", label: "复制文字" },
        ...(canQuoteToInput ? [{ name: "quote-reply", label: "引用回复" }] : []),
      ]
    : reportAction;
  const bubbleRadii = bubbleCorners(isMine, joinsOlder, joinsNewer);
  const isPureEmoji = item.status !== "BLOCKED"
    && item.status !== "FAILED"
    && !item.images?.length
    && audioLength <= 0
    && !content.reply && isPureEmojiMessage(content.text);
  const borderless = isPureEmoji || sticker;

  return (
    <View nativeID={messageAnchorId(item.id)} style={highlighted ? styles.highlightedMessage : undefined}>
    {labels}
    <View style={selected ? styles.highlightedMessage : undefined}>
    <ChatBubbleMotionRow
      isMine={isMine}
      floatIn={recent}
      pulseKey={heldTimes}
      heartKey={likedTimes}
      onSwipeQuote={canQuoteToInput && !selecting && quotePayload ? () => actions.current.quote(quotePayload) : undefined}
    >
    <View pointerEvents={selecting ? "none" : "auto"} accessibilityElementsHidden={selecting}
      importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
      style={[
        styles.msgRow,
        joinsNewer && styles.msgRowGrouped,
        isMine && styles.msgRowMine,
        selecting && (isMine && page.selecting === "report" ? styles.reportInsetMine : styles.reportInset),
      ]}>
      <ChatAvatar entityId={item.companionId ?? ownerId} name={senderName} owner={isMine} avatar={senderAvatar} size={32}
        onPress={() => actions.current.openProfile(item.companionId)} />
      <View style={[styles.bubbleWrap, { maxWidth: maxBubbleWidth }, isMine && styles.bubbleWrapMine]}>
        {!isMine && !page.direct && !joinsOlder ? (
          <Text style={styles.senderLabel}>{senderName}</Text>
        ) : null}
        {activityFeedback && <Text style={styles.activityLabel}>{activityFeedback}</Text>}
        <View
          style={[
            styles.bubble,
            borderless
              ? styles.emojiOnlyBubble
              : isMine
                ? { backgroundColor: theme.mineBg, ...bubbleRadii }
                : { backgroundColor: theme.otherBg, ...bubbleRadii },
          ]}
        >
          {item.status === "BLOCKED" ? (
            <Text style={styles.failedText}>这条回复没有通过安全检查</Text>
          ) : item.status === "FAILED" ? (
            <View style={connectionProblem || item.failure === "QUOTA" ? styles.failedStack : styles.failedWrap}>
              <Text style={styles.failedText}>
                {item.failure === "QUOTA" ? quotaText : connectionProblem ?? replyFailureMessages[item.failure ?? "ERROR"]}
              </Text>
              {item.retryable && !groupReadOnly && (
                <Pressable accessibilityRole="button" disabled={retrying}
                  accessibilityState={{ busy: retrying }}
                  onPress={() => actions.current.retry(item.id)} style={styles.retryBtn}>
                  <Text style={styles.retryText}>{retrying ? "正在重试…" : "重新请求回复"}</Text>
                </Pressable>
              )}
              {failedCompanionId && page.chatId && client.saveConnection && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => actions.current.openConnection(failedCompanionId)}
                  style={styles.retryBtn}
                >
                  <Text style={styles.retryText}>前往接入方式</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <>
              {content.reply && <Pressable
                disabled={!content.reply.messageId}
                accessibilityRole={content.reply.messageId ? "button" : undefined}
                accessibilityLabel="定位引用的原消息"
                onPress={() => { if (content.reply?.messageId) actions.current.findQuoted(content.reply.messageId); }}
                style={styles.replyCard}>
                <Text numberOfLines={2} style={styles.replyCardText}>{content.reply.speaker
                  ? `${content.reply.speaker}：${content.reply.excerpt}` : content.reply.excerpt}</Text>
              </Pressable>}
              {forwarded && (
                <Pressable accessibilityRole="button"
                  onPress={() => {
                    if (forwarded.available) actions.current.openShare(forwarded.share);
                    else actions.current.toast(SHARE_UNAVAILABLE);
                  }}
                  onLongPress={openMessageMenu}>
                  <CommunityShareCard share={forwarded} resolveImage={page.resolveSharedImage} />
                </Pressable>
              )}
              {!!item.images?.length && <View style={[styles.photoStack, isMine && styles.photoStackMine]}>
              {item.images.map(image => (
                <ChatHistoryImage key={image.path} image={image} storage={client.imageStorage}
                  sticker={sticker} delivery={delivery ?? (stickerFading ? "sent" : undefined)}
                  onDeliveryShown={page.stickerShown}
                  onRetry={delivery === "failed" && deliveryKey ? () => actions.current.handleFailure(deliveryKey) : undefined}
                  previewUri={stickerPreview}
                  onOpen={unconfirmed ? undefined : uri => actions.current.openPhoto({ messageId: item.id, uri, path: image.path })}
                  onLongPress={unconfirmed ? undefined : holdBubble({ image, quote: quotePayload })} />
              ))}
              </View>}
              {audioLength > 0 ? (
                <View style={{ gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isMine ? voiceLabel : `${voiceLabel}，${AI_VOICE_MARK}`}
                    disabled={voiceBusy || (!canReport && !content.text && (!client.messageAudio || voiceStatus === "expired"))}
                    onPress={() => {
                      if (client.messageAudio && page.chatId && voiceStatus !== "expired") {
                        hapticImpactLight();
                        actions.current.play(item.id);
                      }
                    }}
                    onLongPress={content.text || canReport || recallable ? () => openMenu({ voice: item }) : undefined}
                    accessibilityActions={voiceA11yActions}
                    onAccessibilityAction={event => {
                      if (canReport && event.nativeEvent.actionName === "report") { report(); return; }
                      if (!content.text) return;
                      switch (event.nativeEvent.actionName) {
                        case "transcript":
                          actions.current.toggleTranscript(item.id);
                          break;
                        case "copy":
                          actions.current.copy(content.text);
                          break;
                        case "quote-reply":
                          if (quotePayload) actions.current.quote(quotePayload);
                          break;
                      }
                    }}
                    style={[
                      styles.voiceBubble,
                      { minWidth: Math.min(208, 146 + audioLength * 3) },
                      isMine && { flexDirection: "row-reverse" },
                    ]}
                  >
                    <VoiceTriggerCircle
                      status={voiceStatus}
                      iconColor={isMine ? theme.mineText : ui.accentInk}
                      isMine={isMine}
                      isDark={skin.isDark}
                    />
                    <VoiceWaveLine active={voiceStatus === "playing"} isMine={isMine} seed={item.id} />
                    <Text style={[styles.voiceDuration, isMine && { color: theme.mineText }]}>{voiceLeft ?? audioLength}"</Text>
                  </Pressable>
                  {!isMine && <Text style={styles.voiceMark}>{AI_VOICE_MARK}</Text>}
                  {voiceStatus === "expired" && <Text style={styles.voiceMeta}>语音已过期</Text>}
                  {voiceStatus === "error" && <Text accessibilityRole="alert" style={styles.voiceMeta}>播放失败，可重试</Text>}
                  {transcript && !!content.text && (
                    <Text style={[styles.voiceTranscript, isMine && { color: theme.mineText }]}>
                      {content.text}
                    </Text>
                  )}
                </View>
              ) : (
                content.record ? <RecordCard record={content.record} onLongPress={openMessageMenu}
                  color={isMine ? theme.mineText : ui.ink} /> :
                forwarded || imageOnly || (content.reply && !content.text) ? null :
                <Pressable
                  onPress={() => actions.current.tapped(item.id)}
                  onLongPress={openMessageMenu}
                  accessibilityActions={textA11yActions}
                  onAccessibilityAction={event => {
                    if (canReport && event.nativeEvent.actionName === "report") { report(); return; }
                    if (!quotePayload) return;
                    switch (event.nativeEvent.actionName) {
                      case "copy":
                        actions.current.copy(quotePayload.text);
                        break;
                      case "quote-reply":
                        actions.current.quote(quotePayload);
                        break;
                    }
                  }}
                >
                  <Text style={[styles.msgText, isMine && !isPureEmoji && { color: theme.mineText }, isPureEmoji && styles.emojiOnlyText]}>
                    {content.text || (content.toolOnly ? HIDDEN_CHAT_TOOL_CONTENT : "（消息暂不可显示）")}
                  </Text>
                </Pressable>
              )}
            </>
          )}
        </View>
        {liked && (
          <View
            pointerEvents="none"
            style={[
              styles.heartBadge,
              isMine ? styles.heartBadgeMine : styles.heartBadgeOther,
              { backgroundColor: skin.isDark ? "rgba(42,32,44,0.72)" : "rgba(255,255,255,0.78)", borderColor: ui.highlight },
            ]}
          >
            <Ionicons name="heart" size={11} color={ui.affection} />
          </View>
        )}
        {reminderLabel && <Text style={styles.reminderLabel}>{reminderLabel}{page.remindersSilent && item.reminder?.status === "WAITING"
          ? " · 通知没打开，App 关着时不会响" : ""}</Text>}
      </View>
    </View>
    </ChatBubbleMotionRow>
    {selectionControl}
    </View>
    </View>
  );
});
