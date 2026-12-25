import { useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

/** The mist that lies over the whole app while another identity takes over. */
export function useSwitchMist() {
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const fade = (toValue: number, duration: number) => Animated.timing(opacity,
    { toValue, duration, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== "web" });

  /** Nothing to wait for with reduced motion: it is there at once. */
  function rise(): Promise<void> | undefined {
    setVisible(true);
    if (reducedMotion) {
      opacity.setValue(1);
      return;
    }
    opacity.stopAnimation();
    opacity.setValue(0);
    return new Promise(resolve => { fade(1, 180).start(() => resolve()); });
  }

  function clear() {
    if (reducedMotion) {
      opacity.setValue(0);
      setVisible(false);
    } else fade(0, 220).start(() => setVisible(false));
  }

  return { visible, opacity, rise, clear };
}

export function SwitchMist({ visible, opacity }: Pick<ReturnType<typeof useSwitchMist>, "visible" | "opacity">) {
  const { ui } = useSkin();
  if (!visible) return null;
  return <Animated.View pointerEvents="auto" style={[StyleSheet.absoluteFill, {
    zIndex: 90, opacity, backgroundColor: ui.background[1], alignItems: "center", justifyContent: "center",
  }]}>
    <DewdropLoader size="md" />
  </Animated.View>;
}
