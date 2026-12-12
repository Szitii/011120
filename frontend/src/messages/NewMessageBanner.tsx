import { useCallback, useEffect, useMemo, useRef } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { Chat } from "../../../contracts/chat";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { StableAvatar } from "../components/StableAvatar";
import { useSkin } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { conversationSummary } from "./conversation-summary";

const VISIBLE_MS = 3000;
const TRAVEL = 72;

export function NewMessageBanner({ chat, onDismiss, onOpen }: {
  chat: Chat;
  onDismiss: (id: string) => void;
  onOpen: (chat: Chat) => void;
}) {
  const { ui } = useSkin();
  const reduceMotion = useReducedMotion();
  const message = chat.lastMessage!;
  const sender = chat.members.find(member => member.companionId === message.companionId);
  const name = sender?.displayName || chat.title || "新消息";
  const summary = conversationSummary(message);
  const position = useRef(new Animated.Value(-TRAVEL)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const native = Platform.OS !== "web";

  const dismiss = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const target = reduceMotion ? opacity : position;
    Animated.timing(target, {
      toValue: reduceMotion ? 0 : -TRAVEL, duration: 150, useNativeDriver: native, isInteraction: false,
    }).start(({ finished }) => { if (finished) onDismiss(message.id); });
  }, [message.id, native, onDismiss, opacity, position, reduceMotion]);

  useEffect(() => {
    closing.current = false;
    position.setValue(reduceMotion ? 0 : -TRAVEL);
    opacity.setValue(reduceMotion ? 0 : 1);
    const target = reduceMotion ? opacity : position;
    Animated.timing(target, {
      toValue: reduceMotion ? 1 : 0, duration: reduceMotion ? 150 : 200, useNativeDriver: native, isInteraction: false,
    }).start();
    const timer = setTimeout(dismiss, VISIBLE_MS);
    return () => {
      clearTimeout(timer);
      position.stopAnimation();
      opacity.stopAnimation();
    };
  }, [dismiss, native, opacity, position, reduceMotion]);

  const swipe = useMemo(() => {
    const restore = () => {
      if (closing.current || reduceMotion) return;
      Animated.timing(position, { toValue: 0, duration: 150, useNativeDriver: native, isInteraction: false }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, gesture) => gesture.dy < -7 && -gesture.dy > Math.abs(gesture.dx),
      onPanResponderMove: (_, gesture) => {
        if (!reduceMotion && !closing.current) position.setValue(Math.max(-TRAVEL, Math.min(0, gesture.dy)));
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy < -24 || gesture.vy < -0.5) dismiss();
        else restore();
      },
      onPanResponderTerminate: restore,
    });
  }, [dismiss, native, position, reduceMotion]);

  return (
    <View pointerEvents="box-none" style={styles.anchor}>
      <Animated.View {...swipe.panHandlers} style={[styles.banner, { opacity, transform: [{ translateY: position }] }]}>
        <LiquidGlassSurface glass variant="popover" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${name}，${summary}`}
          onPress={() => { onDismiss(message.id); onOpen(chat); }} style={styles.content}>
          <StableAvatar entityId={sender?.companionId ?? chat.id} role="companion" name={name} uri={sender?.avatar} size={38} />
          <View style={styles.copy}>
            <Text numberOfLines={1} style={[styles.name, { color: ui.ink }]}>{name}</Text>
            <Text numberOfLines={1} style={[styles.summary, { color: ui.muted }]}>{summary}</Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { height: TRAVEL, marginBottom: -TRAVEL, zIndex: 80 },
  banner: { position: "absolute", top: 4, left: CHROME.screenInset, right: CHROME.screenInset },
  content: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  copy: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: "700" },
  summary: { fontSize: 13 },
});
