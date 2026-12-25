import { opticalIcon } from "../../components/optical-icon";
import { useEffect, useRef } from "react";
import { Animated, Platform, View } from "react-native";
import { useReducedMotion } from "../../theme/motionTokens";
import Ionicons from "@expo/vector-icons/Ionicons";

export function VoiceTriggerCircle({
  status,
  iconColor,
  isMine,
  isDark,
}: {
  status?: "loading" | "playing" | "error" | "expired";
  iconColor: string;
  isMine: boolean;
  isDark: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const spin = useRef(new Animated.Value(0)).current;
  const isLoading = status === "loading";

  useEffect(() => {
    if (!isLoading || reducedMotion) {
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      spin.setValue(0);
    };
  }, [isLoading, reducedMotion, spin]);

  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        borderWidth: 0.8,
        borderColor: isMine || isDark ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.88)",
        backgroundColor: isMine || isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.46)",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {isLoading && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: 30,
            height: 30,
            borderRadius: 15,
            borderWidth: 1.6,
            borderColor: "transparent",
            borderTopColor: iconColor,
            opacity: reducedMotion ? 0.8 : 0.92,
            transform: reducedMotion
              ? []
              : [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }],
          }}
        />
      )}
      <Ionicons
        name={status === "playing" ? "pause" : "play"}
        style={status !== "playing" ? opticalIcon("play", 13) : undefined}
        size={13}
        color={iconColor}
      />
    </View>
  );
}
