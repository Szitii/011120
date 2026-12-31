import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Keyboard, Platform } from "react-native";
import { motionTokens } from "../theme/motionTokens";
import type { AccountView, SelfServiceResult } from "./account-session";

const STAGGER_MS = 70;

const FORM_RETREAT_MS = 280;

function useStaggerEntrance(index: number, reducedMotion: boolean) {
  const anim = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reducedMotion) {
      anim.setValue(1);
      return;
    }
    const native = Platform.OS !== "web";
    const timer = setTimeout(() => {
      Animated.spring(anim, {
        toValue: 1,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }).start();
    }, index * STAGGER_MS);
    return () => {
      clearTimeout(timer);
      anim.stopAnimation();
    };
  }, [anim, index, reducedMotion]);

  return {
    opacity: anim,
    transform: [{ translateY: reducedMotion ? 0 : anim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
  };
}

/** What moves on the sign-in page: its parts coming in one after the other, the form stepping back while signing in, and the button, which shakes when it was refused. */
export function useAuthMotion({ state, login, canSubmit, submitting, result, reducedMotion }: {
  state: Exclude<AccountView, { kind: "signed-in" }>;
  login: boolean;
  canSubmit: boolean;
  submitting: boolean;
  result?: SelfServiceResult;
  reducedMotion: boolean;
}) {
  const formRetreatAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const native = Platform.OS !== "web";
    const retreating = login && state.kind === "signing-in";
    if (retreating) {
      Animated.timing(formRetreatAnim, {
        toValue: 1,
        duration: reducedMotion ? 120 : FORM_RETREAT_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }).start();
    } else {
      Animated.spring(formRetreatAnim, {
        toValue: 0,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }).start();
    }
  }, [formRetreatAnim, login, reducedMotion, state.kind]);

  const retreatOpacity = formRetreatAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const retreatScale = reducedMotion
    ? 1
    : formRetreatAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.94] });

  // Keyboard linkage
  const keyboardProgress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const native = Platform.OS !== "web";
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEvent, () => {
      Animated.timing(keyboardProgress, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
    });
    const s2 = Keyboard.addListener(hideEvent, () => {
      Animated.timing(keyboardProgress, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
    });
    return () => { s1.remove(); s2.remove(); };
  }, [keyboardProgress]);

  // Staggered entrance animations
  const logoEntrance = useStaggerEntrance(0, reducedMotion);
  const welcomeEntrance = useStaggerEntrance(1, reducedMotion);
  const capsuleEntrance = useStaggerEntrance(2, reducedMotion);
  const buttonEntrance = useStaggerEntrance(3, reducedMotion);
  const watermarkEntrance = useStaggerEntrance(4, reducedMotion);

  // Morphing submit button state
  const submitScale = useRef(new Animated.Value(1)).current;
  const btnShakeAnim = useRef(new Animated.Value(0)).current;
  const successHaloScale = useRef(new Animated.Value(1)).current;
  const successHaloOpacity = useRef(new Animated.Value(0)).current;
  const wasSubmittingRef = useRef(false);
  const [readySweepCount, setReadySweepCount] = useState(0);
  const prevCanSubmitRef = useRef(false);

  useEffect(() => {
    if (canSubmit && !prevCanSubmitRef.current) {
      setReadySweepCount(c => c + 1);
    }
    prevCanSubmitRef.current = canSubmit;
  }, [canSubmit]);

  useEffect(() => {
    const toValue = submitting ? 0.94 : 1;
    if (reducedMotion) submitScale.setValue(1);
    else Animated.spring(submitScale, {
      ...motionTokens.cardSpring, toValue, useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [submitting, reducedMotion, submitScale]);

  useEffect(() => {
    if (submitting) {
      wasSubmittingRef.current = true;
      return;
    }
    if (wasSubmittingRef.current) {
      wasSubmittingRef.current = false;
      const hasError = (login && state.kind === "signed-out" && Boolean(state.message)) || result?.ok === false;
      if (result?.ok) {
        // Success halo burst
        if (!reducedMotion) {
          successHaloScale.setValue(1);
          successHaloOpacity.setValue(0.55);
          Animated.parallel([
            Animated.timing(successHaloScale, { toValue: 2.4, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(successHaloOpacity, { toValue: 0, duration: 360, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
          ]).start();
        }
        return;
      }

      if (!reducedMotion) {
        if (hasError) {
          Animated.sequence([
            Animated.timing(btnShakeAnim, { toValue: -7, duration: 55, useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(btnShakeAnim, { toValue: 7, duration: 55, useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(btnShakeAnim, { toValue: -5, duration: 50, useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(btnShakeAnim, { toValue: 5, duration: 50, useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(btnShakeAnim, { toValue: 0, duration: 45, useNativeDriver: Platform.OS !== "web" }),
          ]).start();
        }
      }
    }
  }, [btnShakeAnim, login, reducedMotion, result?.ok, state, submitting, successHaloOpacity, successHaloScale]);

  return {
    retreatOpacity, retreatScale, keyboardProgress,
    entrance: { logo: logoEntrance, welcome: welcomeEntrance, capsule: capsuleEntrance, button: buttonEntrance, watermark: watermarkEntrance },
    submitScale, btnShakeAnim, successHaloScale, successHaloOpacity, readySweepCount,
  };
}
