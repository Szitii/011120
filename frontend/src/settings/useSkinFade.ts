import { useEffect, useRef } from "react";
import { Animated, Easing, Platform } from "react-native";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

/** Another skin comes in softly: `appearance` for the card it was chosen on, `mist` for the veil over the page. */
export function useSkinFade() {
  const { skin } = useSkin();
  const reducedMotion = useReducedMotion();
  const appearanceFade = useRef(new Animated.Value(1)).current;
  const skinMistAnim = useRef(new Animated.Value(0)).current;
  const skinMistKey = `${skin.id}:${skin.isDark}:${skin.background[0]}`;
  const prevSkinKey = useRef(skinMistKey);

  useEffect(() => {
    if (prevSkinKey.current === skinMistKey) return;
    prevSkinKey.current = skinMistKey;
    if (reducedMotion) {
      appearanceFade.setValue(1);
      skinMistAnim.setValue(0);
      return;
    }
    appearanceFade.stopAnimation();
    skinMistAnim.stopAnimation();
    appearanceFade.setValue(0.88);
    skinMistAnim.setValue(0.54);
    Animated.parallel([
      Animated.timing(appearanceFade, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.timing(skinMistAnim, {
        toValue: 0,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }),
    ]).start();
  }, [appearanceFade, reducedMotion, skinMistAnim, skinMistKey]);

  useEffect(() => () => {
    appearanceFade.stopAnimation();
    skinMistAnim.stopAnimation();
  }, [appearanceFade, skinMistAnim]);

  return { appearance: appearanceFade, mist: skinMistAnim };
}
