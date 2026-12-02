import { useThemedStyles } from "../theme/SkinProvider";
import { GLASS_MATERIAL, type UiPalette } from "../theme/skinTokens";
import { Platform, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";

export function GlassChatBubble({
  senderRole,
  text,
}: {
  senderRole: "human" | "ai";
  text: string;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin } = useSkin();
  const isHuman = senderRole === "human";

  return (
    <View style={[styles.row, isHuman ? styles.end : styles.start]}>
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: isHuman ? skin.chatBubbles.humanFill : skin.chatBubbles.aiFill,
            borderColor: isHuman ? skin.chatBubbles.humanBorder : skin.chatBubbles.aiBorder,
            borderBottomRightRadius: isHuman ? RADIUS.bubbleTail : RADIUS.bubble,
            borderBottomLeftRadius: isHuman ? RADIUS.bubble : RADIUS.bubbleTail,
          },
        ]}
      >
        <BlurView
          intensity={skin.isDark ? 40 : 30}
          tint={skin.isDark ? "dark" : "light"}
          experimentalBlurMethod={Platform.OS === "android" ? "dimezisBlurView" : undefined}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
        <LinearGradient
          pointerEvents="none"
          colors={skin.isDark
            ? ["rgba(255,255,255,0.09)", "rgba(255,255,255,0.0)", "rgba(255,255,255,0.0)"]
            : ["rgba(255,255,255,0.15)", "rgba(255,255,255,0.0)", "rgba(255,255,255,0.0)"]}
          locations={[0, 0.38, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.72, y: 0.72 }}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[
            styles.topGleam,
            {
              backgroundColor: isHuman
                ? GLASS_MATERIAL.bubbleGleam.mine
                : skin.isDark
                  ? GLASS_MATERIAL.bubbleGleam.dark
                  : GLASS_MATERIAL.bubbleGleam.light,
            },
          ]}
        />
        <Text style={[styles.text, { color: isHuman ? skin.chatBubbles.humanText : skin.chatBubbles.aiText }]}>
          {text}
        </Text>
      </View>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  row: {
    width: "100%",
    marginVertical: 5,
  },
  start: { alignItems: "flex-start" },
  end: { alignItems: "flex-end" },
  bubble: {
    maxWidth: "82%",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.bubble,
    borderWidth: 1,
    overflow: "hidden",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.13,
    shadowRadius: 14,
    elevation: 2,
  },
  topGleam: {
    position: "absolute",
    top: 0,
    left: 8,
    right: 8,
    height: 1,
  },
  text: {
    fontSize: 13.5,
    lineHeight: 20,
  },
});
