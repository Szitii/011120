import { useThemedStyles, useSkin } from "../../theme/SkinProvider";
import { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../../components/TouchTarget";
import { INPUT_RADIUS } from "../ChatSurface";
import { REDUCED_MOTION_FADE_MS } from "../../theme/motionTokens";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import type { ChatReply } from "../chat-content";
import { createStyles } from "./styles";

export function ComposerReplyStrip({ reply, reducedMotion, disabled, onRemove }: {
  reply: ChatReply; reducedMotion: boolean; disabled: boolean; onRemove: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: reducedMotion ? REDUCED_MOTION_FADE_MS : 180,
      isInteraction: false, useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion]);
  return <Animated.View style={[styles.replyStrip, {
    opacity: progress, transform: [{ translateY: reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
  }]}>
    <LiquidGlassSurface glass variant="capsule" borderRadius={INPUT_RADIUS} style={StyleSheet.absoluteFill} />
    <Text numberOfLines={1} style={styles.replyStripText}>{reply.speaker ? `回复 ${reply.speaker}：` : ""}{reply.excerpt.replace(/\s+/g, " ")}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="移除引用" style={styles.replyRemove} disabled={disabled} onPress={onRemove}>
      <Ionicons name="close" size={17} color={ui.secondaryIcon} />
    </Pressable>
  </Animated.View>;
}
