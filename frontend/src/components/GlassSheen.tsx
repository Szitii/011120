import { StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

/**
 * 液态玻璃左上角单侧曲面反光：
 * 从左上角极轻纯白高光快速衰减至 38% 处完全透明，底部不加白雾带。
 */
export function GlassTopLeftSheen({
  isDark,
  borderRadius,
}: {
  isDark: boolean;
  borderRadius: number;
}) {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={
        isDark
          ? ["rgba(255,255,255,0.09)", "rgba(255,255,255,0.0)", "rgba(255,255,255,0.0)"]
          : ["rgba(255,255,255,0.14)", "rgba(255,255,255,0.0)", "rgba(255,255,255,0.0)"]
      }
      locations={[0, 0.38, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.72, y: 0.72 }}
      style={[StyleSheet.absoluteFill, { borderRadius }]}
    />
  );
}
