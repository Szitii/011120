import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, View } from "react-native";
import type { Chat, ChatMessage } from "../../../../contracts/chat";
import { bubbleCorners } from "../../theme/chatBubbles";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { AI_VOICE_MARK } from "../ai-identity";
import { isFavoriteSticker } from "../chat-content";
import type { ChatImageStorage } from "../chat-images";
import { ChatHistoryImage } from "../ChatHistoryImage";
import { ChatBackdrop, isPureEmojiMessage, type ChatThemeStyles } from "../ChatSurface";
import { chatTimeDivider } from "../message-time";
import { VoiceWaveLine } from "../VoiceWaveLine";
import { ChatAvatar } from "./ChatAvatar";
import { sameMessageGroup } from "./message-groups";
import { createStyles } from "./styles";
import { VoiceTriggerCircle } from "./VoiceTriggerCircle";

/** The chosen messages as a picture shows them: nothing to press, and no faces or names when `anonymous`. */
export function ScreenshotView({ items, texts, anonymous, onReady, members, title, ownerId, ownerName, ownerAvatar, theme, maxBubbleWidth, storage }: {
  items: ChatMessage[];
  /** What each message says, by its id. */
  texts: Map<string, string>;
  anonymous: boolean;
  /** This picture is drawn. */
  onReady: (path: string) => void;
  members?: Chat["members"];
  title: string;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string | null;
  theme: ChatThemeStyles;
  maxBubbleWidth: number;
  storage?: ChatImageStorage;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  return <View style={styles.captureContent}>
    <ChatBackdrop theme={theme} />
    {items.map((item, index) => {
      const mine = item.companionId === null;
      const member = members?.find(entry => entry.companionId === item.companionId);
      const name = mine ? ownerName : member?.displayName ?? title;
      const prev = items[index - 1], next = items[index + 1];
      const follows = sameMessageGroup(item, prev) && !chatTimeDivider(item.sentAt, prev?.sentAt);
      const grouped = sameMessageGroup(next, item) && !chatTimeDivider(next?.sentAt, item.sentAt);
      const text = texts.get(item.id) ?? "";
      const sticker = isFavoriteSticker(item);
      const emoji = !item.images?.length && !item.audio && isPureEmojiMessage(text);
      const seconds = item.audio ? Math.max(1, Math.ceil(item.audio.durationMs / 1000)) : 0;
      return <View key={item.id} style={[styles.msgRow, grouped && styles.msgRowGrouped, mine && styles.msgRowMine]}>
        {anonymous ? <View style={[styles.maskedFace, { backgroundColor: ui.accentWash }]}>
          <Ionicons name="person" size={18} color={ui.muted} />
        </View> : <ChatAvatar entityId={item.companionId ?? ownerId} name={name} owner={mine} avatar={mine ? ownerAvatar : member?.avatar} size={32} />}
        <View style={[styles.bubbleWrap, { maxWidth: maxBubbleWidth }, mine && styles.bubbleWrapMine]}>
          {!anonymous && !follows && <Text style={styles.senderLabel}>{name}</Text>}
          <View style={[styles.bubble, emoji || sticker ? styles.emojiOnlyBubble :
            { backgroundColor: mine ? theme.mineBg : theme.otherBg, ...bubbleCorners(mine, follows, grouped) }]}>
            {!!item.images?.length && <View style={[styles.photoStack, mine && styles.photoStackMine]}>
            {item.images.map(image => <ChatHistoryImage key={image.path} image={image} storage={storage}
              sticker={sticker} onReady={() => onReady(image.path)} />)}
            </View>}
            {seconds > 0 && <View style={[styles.voiceBubble, { minWidth: Math.min(208, 146 + seconds * 3) },
              mine && styles.msgRowMine]}>
              <VoiceTriggerCircle status={undefined} iconColor={mine ? theme.mineText : ui.accentInk} isMine={mine} isDark={skin.isDark} />
              <VoiceWaveLine active={false} isMine={mine} seed={item.id} />
              <Text style={[styles.voiceDuration, mine && { color: theme.mineText }]}>{seconds}"</Text>
            </View>}
            {seconds > 0 && !mine && <Text style={styles.voiceMark}>{AI_VOICE_MARK}</Text>}
            {!!text && <Text style={[styles.msgText, mine && !emoji && { color: theme.mineText }, emoji && styles.emojiOnlyText]}>{text}</Text>}
          </View>
        </View>
      </View>;
    })}
  </View>;
}
