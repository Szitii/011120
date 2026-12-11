import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { WellTextInput } from "../components/NeumorphicWell";
import { DewdropLoader } from "../components/DewdropLoader";
import { SpecularSweep } from "../components/SpecularSweep";
import { SplashScene } from "../components/splash/SplashScene";
import { splashPaletteForSkin } from "../components/splash/splashConfig";
import { NO_WIPE, type WipePoint } from "../components/splash/splashMotion";
import { StatusBar } from "expo-status-bar";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";
import { motionTokens, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticImpactMedium, hapticSelection } from "../utils/haptics";
import type { AccountBinding, AccountView, SelfServiceResult } from "./account-session";
import type { AuthenticatedClientConfig } from "./config";
import { BirthDateField } from "./BirthDateField";
import { createSupabaseAccount } from "./supabase";

const BUTTON_HEIGHT = 48;
const STAGGER_MS = 70;
const MIN_REVEAL_MS = 600;
const MAX_REVEAL_FALLBACK_MS = 2500;
const JELLYFISH_DISSOLVE_MS = 320;
const FORM_RETREAT_MS = 280;

export function AccountGate({ config, children, onStartupReady }: {
  config: AuthenticatedClientConfig;
  onStartupReady?: () => void;
  children: (account: AccountBinding, onSignOut: () => void, onHomeVisualReady?: () => void) => ReactNode;
}) {
  const [auth] = useState(() => createSupabaseAccount(config));
  const state = useSyncExternalStore(auth.session.subscribe, auth.session.snapshot);
  const [transitionActive, setTransitionActive] = useState(() => state.kind === "restoring");
  const [enterFromSignOut, setEnterFromSignOut] = useState(false);
  const [homeReady, setHomeReady] = useState(false);
  const [dissolving, setDissolving] = useState(false);
  const transitionStartRef = useRef<number>(Date.now());
  const signedInAtRef = useRef<number>(Date.now());
  const prevKindRef = useRef(state.kind);

  useEffect(auth.observe, [auth]);
  useEffect(() => {
    if (state.kind !== "restoring" && state.kind !== "signed-in") onStartupReady?.();
  }, [onStartupReady, state.kind]);

  useEffect(() => {
    const prev = prevKindRef.current;
    prevKindRef.current = state.kind;

    if (state.kind === "signing-in" || state.kind === "restoring") {
      setEnterFromSignOut(false);
      setTransitionActive(true);
      setHomeReady(false);
      setDissolving(false);
      transitionStartRef.current = Date.now();
      return;
    }

    if (state.kind === "signing-out") {
      setEnterFromSignOut(true);
      setTransitionActive(false);
      setHomeReady(false);
      setDissolving(false);
      return;
    }

    if (state.kind === "signed-in") {
      setEnterFromSignOut(false);
      if (prev === "signing-in" || prev === "restoring") {
        setTransitionActive(true);
        signedInAtRef.current = Date.now();
      }
      return;
    }

    // Returned to signed-out (e.g. login failed or no saved session)
    setTransitionActive(false);
    setHomeReady(false);
    setDissolving(false);
  }, [state.kind]);

  useEffect(() => {
    if (state.kind !== "signed-in" || !transitionActive || dissolving) return;
    const now = Date.now();
    const elapsedTotal = now - transitionStartRef.current;
    const elapsedSignedIn = now - signedInAtRef.current;
    const remainingMin = Math.max(0, MIN_REVEAL_MS - elapsedTotal);
    const remainingMax = Math.max(0, MAX_REVEAL_FALLBACK_MS - elapsedSignedIn);

    const maxTimer = setTimeout(() => setDissolving(true), remainingMax);
    let minTimer: ReturnType<typeof setTimeout> | undefined;
    if (homeReady) {
      minTimer = setTimeout(() => setDissolving(true), remainingMin);
    }
    return () => {
      clearTimeout(maxTimer);
      if (minTimer) clearTimeout(minTimer);
    };
  }, [dissolving, homeReady, state.kind, transitionActive]);

  const markHomeVisualReady = useCallback(() => {
    setHomeReady(true);
  }, []);

  const signOut = () => { void auth.session.signOut(); };
  const showBackdrop = state.kind !== "signed-in" || transitionActive;
  const isRestoringOrSigningIn = state.kind === "restoring" || state.kind === "signing-in";

  return (
    <View style={gateStyles.root}>
      {state.kind === "signed-in" ? children(state.account, signOut, markHomeVisualReady) : null}
      {showBackdrop ? (
        <JellyfishAuthBackdrop
          isOverlay={state.kind === "signed-in" || state.kind === "restoring"}
          mistVisible={!isRestoringOrSigningIn && state.kind !== "signed-in" && state.kind !== "signing-out"}
          showLoadingLabel={isRestoringOrSigningIn || (state.kind === "signed-in" && !dissolving)}
          enterFromSignOut={enterFromSignOut}
          dissolving={dissolving}
          onDissolved={() => {
            setTransitionActive(false);
            setDissolving(false);
          }}
        />
      ) : null}
      {state.kind !== "signed-in" && state.kind !== "restoring" ? (
        <View style={gateStyles.authLayer}>
          <AccountScreen
            state={state}
            onSignIn={(email, password) => void auth.session.signIn(email, password)}
            onRegister={auth.signUp}
            onRecover={auth.resetPasswordForEmail}
            onRetrySignOut={signOut}
            onRetryRestore={() => void auth.session.restore()}
          />
        </View>
      ) : null}
    </View>
  );
}

const gateStyles = StyleSheet.create({
  root: { flex: 1 },
  authLayer: { flex: 1, zIndex: 10 },
});

function JellyfishAuthBackdrop({
  isOverlay,
  mistVisible,
  showLoadingLabel,
  enterFromSignOut,
  dissolving,
  onDissolved,
}: {
  isOverlay: boolean;
  mistVisible: boolean;
  showLoadingLabel: boolean;
  enterFromSignOut: boolean;
  dissolving: boolean;
  onDissolved: () => void;
}) {
  const { skin, ui, selectedPreset } = useSkin();
  const reducedMotion = useReducedMotion();
  const colors = splashPaletteForSkin(skin, selectedPreset);
  const mistVeilColor = (() => {
    const match = /^#?([0-9a-f]{6})$/i.exec((ui.background[1] ?? "").trim());
    if (match) {
      const n = parseInt(match[1]!, 16);
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${skin.isDark ? 0.54 : 0.52})`;
    }
    return skin.isDark ? "rgba(18, 22, 32, 0.52)" : "rgba(255, 255, 255, 0.50)";
  })();
  const wipe = useSharedValue<WipePoint>(NO_WIPE);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const mistOpacity = useRef(new Animated.Value(mistVisible ? 1 : 0)).current;
  const labelOpacity = useRef(new Animated.Value(showLoadingLabel ? 1 : 0)).current;
  const dissolveOpacity = useRef(new Animated.Value(enterFromSignOut ? 0 : 1)).current;
  const dissolveScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!enterFromSignOut || dissolving) return;
    const native = Platform.OS !== "web";
    dissolveOpacity.setValue(0);
    Animated.timing(dissolveOpacity, {
      toValue: 1,
      duration: reducedMotion ? 120 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [dissolveOpacity, dissolving, enterFromSignOut, reducedMotion]);

  useEffect(() => {
    const native = Platform.OS !== "web";
    Animated.timing(mistOpacity, {
      toValue: mistVisible ? 1 : 0,
      duration: reducedMotion ? 120 : FORM_RETREAT_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [mistOpacity, mistVisible, reducedMotion]);

  useEffect(() => {
    const native = Platform.OS !== "web";
    Animated.timing(labelOpacity, {
      toValue: showLoadingLabel ? 1 : 0,
      duration: reducedMotion ? 120 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [labelOpacity, reducedMotion, showLoadingLabel]);

  useEffect(() => {
    if (!dissolving) {
      dissolveOpacity.setValue(1);
      dissolveScale.setValue(1);
      return;
    }
    const native = Platform.OS !== "web";
    Animated.parallel([
      Animated.timing(dissolveOpacity, {
        toValue: 0,
        duration: reducedMotion ? 140 : JELLYFISH_DISSOLVE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }),
      Animated.timing(dissolveScale, {
        toValue: reducedMotion ? 1 : 1.08,
        duration: reducedMotion ? 140 : JELLYFISH_DISSOLVE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }),
    ]).start(({ finished }) => {
      if (finished) onDissolved();
    });
  }, [dissolveOpacity, dissolveScale, dissolving, onDissolved, reducedMotion]);

  return (
    <Animated.View
      pointerEvents={isOverlay ? "auto" : "none"}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) {
          setSize({ width, height });
        }
      }}
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: isOverlay ? 50 : 0,
          backgroundColor: ui.background[0],
          opacity: dissolveOpacity,
          transform: [{ scale: dissolveScale }],
        },
      ]}
    >
      {size.width > 0 && size.height > 0 ? (
        <SplashScene
          width={size.width}
          height={size.height}
          reduced={reducedMotion}
          wipe={wipe}
          colors={colors}
          pureJellyfish
        />
      ) : null}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            opacity: mistOpacity,
            backgroundColor: mistVeilColor,
          },
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            opacity: labelOpacity,
            justifyContent: "flex-end",
            alignItems: "center",
            paddingBottom: "22%",
          },
        ]}
      >
        <Text
          style={{
            color: "rgba(255,255,255,0.92)",
            fontSize: 13.5,
            fontWeight: "500",
            letterSpacing: 0.6,
            textShadowColor: "rgba(0,0,0,0.22)",
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 4,
          }}
        >
          正在回到小家…
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * 顶部品牌 Logo 图形占位（68×68 液态玻璃微光圆环 + 下方字标位）。
 * 后续定名后可直接替换内部图标/字标为正式品牌资产。
 */
export function BrandLogoSlot({
  wordmark,
  keyboardProgress,
  reducedMotion,
}: {
  wordmark?: string;
  keyboardProgress: Animated.Value;
  reducedMotion: boolean;
}) {
  const { skin, ui } = useSkin();
  const bodyAnim = useRef(new Animated.Value(0)).current;
  const haloAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      bodyAnim.setValue(0.5);
      haloAnim.setValue(0.5);
      return;
    }
    const native = Platform.OS !== "web";
    const createBuoyancyLoop = (val: Animated.Value) =>
      Animated.loop(
        Animated.sequence([
          // ~38% rise (ease-out)
          Animated.timing(val, {
            toValue: 1,
            duration: 1300,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: native,
          }),
          // Top hover (~180ms)
          Animated.delay(180),
          // ~57% air-damped slow descent
          Animated.timing(val, {
            toValue: 0,
            duration: 2000,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: native,
          }),
        ]),
      );

    const bodyLoop = createBuoyancyLoop(bodyAnim);
    const haloLoop = createBuoyancyLoop(haloAnim);
    bodyLoop.start();
    const haloTimer = setTimeout(() => haloLoop.start(), 150);

    return () => {
      clearTimeout(haloTimer);
      bodyLoop.stop();
      haloLoop.stop();
    };
  }, [bodyAnim, haloAnim, reducedMotion]);

  const floatY = reducedMotion ? 0 : bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [2.8, -2.8] });
  const floatScale = reducedMotion ? 1 : bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.025] });
  const haloY = reducedMotion ? 0 : haloAnim.interpolate({ inputRange: [0, 1], outputRange: [2.8, -2.8] });
  const haloScale = reducedMotion ? 1 : haloAnim.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1.06] });
  const kbScale = reducedMotion ? 1 : keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.76] });
  const kbY = reducedMotion ? 0 : keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [0, -14] });
  const kbOpacity = keyboardProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.55] });
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.82)";
  const orbCore = skin.isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.65)";
  const haloGlow = skin.isDark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.38)";

  return (
    <Animated.View
      style={[
        brandStyles.logoSlot,
        {
          opacity: kbOpacity,
          transform: [{ translateY: kbY }, { scale: kbScale }],
        },
      ]}
    >
      <View style={brandStyles.orbStage}>
        <Animated.View
          pointerEvents="none"
          style={[
            brandStyles.logoHaloRing,
            {
              borderColor: silverRim,
              backgroundColor: haloGlow,
              transform: [{ translateY: haloY }, { scale: haloScale }],
            },
          ]}
        />
        <Animated.View
          style={[
            brandStyles.logoOrb,
            {
              borderColor: silverRim,
              transform: [{ translateY: floatY }, { scale: floatScale }],
            },
          ]}
        >
          <LiquidGlassSurface glass variant="capsule" borderRadius={34} style={StyleSheet.absoluteFill} />
          <View style={[brandStyles.logoInnerRing, { borderColor: silverRim, backgroundColor: orbCore }]}>
            <View style={[brandStyles.logoCoreDot, { backgroundColor: skin.isDark ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.95)" }]} />
          </View>
        </Animated.View>
      </View>
      {wordmark ? <Text style={[brandStyles.wordmark, { color: ui.ink }]}>{wordmark}</Text> : <View style={brandStyles.wordmarkSpacer} />}
    </Animated.View>
  );
}

/**
 * 页面底部极淡品牌水印 / Slogan 占位区（opacity: 0.35）。
 */
export function BrandWatermarkSlot({ text }: { text?: string }) {
  const { ui } = useSkin();
  return (
    <View style={brandStyles.watermarkWrap} pointerEvents="none">
      {text ? <Text style={[brandStyles.watermarkText, { color: ui.muted }]}>{text}</Text> : null}
    </View>
  );
}

const brandStyles = StyleSheet.create({
  logoSlot: {
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  orbStage: {
    width: 82,
    height: 82,
    alignItems: "center",
    justifyContent: "center",
  },
  logoHaloRing: {
    position: "absolute",
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 0.5,
  },
  logoOrb: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 0.75,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  logoInnerRing: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 0.5,
    alignItems: "center",
    justifyContent: "center",
  },
  logoCoreDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  wordmark: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 1.4,
  },
  wordmarkSpacer: {
    height: 4,
  },
  watermarkWrap: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 24,
    opacity: 0.35,
  },
  watermarkText: {
    fontSize: 11.5,
    letterSpacing: 0.8,
  },
});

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

function FocusDepthField({
  focused,
  dimmed,
  reducedMotion,
  children,
}: {
  focused: boolean;
  dimmed: boolean;
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const { skin } = useSkin();
  const focusAnim = useRef(new Animated.Value(focused ? 1 : 0)).current;
  const opacityAnim = useRef(new Animated.Value(dimmed ? 0.72 : 1)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      focusAnim.setValue(focused ? 1 : 0);
      opacityAnim.setValue(dimmed ? 0.72 : 1);
      return;
    }
    Animated.parallel([
      Animated.spring(focusAnim, {
        toValue: focused ? 1 : 0,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: native,
      }),
      Animated.timing(opacityAnim, {
        toValue: dimmed ? 0.72 : 1,
        duration: 160,
        useNativeDriver: native,
      }),
    ]).start();
  }, [dimmed, focusAnim, focused, opacityAnim, reducedMotion]);

  const scale = reducedMotion ? 1 : focusAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.02] });
  const haloColor = skin.isDark ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.92)";

  return (
    <Animated.View
      style={{
        opacity: opacityAnim,
        transform: [{ scale }],
        borderRadius: RADIUS.cardInner,
        borderWidth: focused ? 1 : 0.5,
        borderColor: focused ? haloColor : (skin.isDark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.45)"),
      }}
    >
      {children}
    </Animated.View>
  );
}

type AuthPage = "login" | "register" | "recover";
type FocusedField = "email" | "password" | "confirm" | null;

function AccountScreen({ state, onSignIn, onRegister, onRecover, onRetrySignOut, onRetryRestore }: {
  state: Exclude<AccountView, { kind: "signed-in" }>;
  onSignIn: (email: string, password: string) => void;
  onRegister: (email: string, password: string, birthDate: string) => Promise<SelfServiceResult>;
  onRecover: (email: string) => Promise<SelfServiceResult>;
  onRetrySignOut: () => void;
  onRetryRestore: () => void;
}) {
  const { ui, skin } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();

  const [page, setPage] = useState<AuthPage>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const [result, setResult] = useState<SelfServiceResult>();
  const [sending, setSending] = useState(false);
  const pending = useRef(false);

  const formVisible = state.kind === "signed-out" || state.kind === "signing-in";
  const login = page === "login";
  const register = page === "register";
  const editable = state.kind === "signed-out" && !sending && !result?.ok;
  const submitting = (login && state.kind === "signing-in") || sending;
  const canSubmit = editable && !!email.trim()
    && (page === "recover" || (!!password && (!register || !!confirmation)));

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
  const [btnContainerWidth, setBtnContainerWidth] = useState(310);
  const btnWidthAnim = useRef(new Animated.Value(310)).current;
  const btnRadiusAnim = useRef(new Animated.Value(RADIUS.pill)).current;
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
    if (!submitting) {
      btnWidthAnim.setValue(btnContainerWidth);
    }
  }, [btnContainerWidth, btnWidthAnim, submitting]);

  useEffect(() => {
    if (submitting) {
      wasSubmittingRef.current = true;
      if (reducedMotion) {
        btnWidthAnim.setValue(BUTTON_HEIGHT);
        btnRadiusAnim.setValue(BUTTON_HEIGHT / 2);
      } else {
        Animated.parallel([
          Animated.spring(btnWidthAnim, {
            toValue: BUTTON_HEIGHT,
            stiffness: motionTokens.cardSpring.stiffness,
            damping: motionTokens.cardSpring.damping,
            mass: motionTokens.cardSpring.mass,
            useNativeDriver: false,
          }),
          Animated.spring(btnRadiusAnim, {
            toValue: BUTTON_HEIGHT / 2,
            stiffness: motionTokens.cardSpring.stiffness,
            damping: motionTokens.cardSpring.damping,
            mass: motionTokens.cardSpring.mass,
            useNativeDriver: false,
          }),
        ]).start();
      }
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

      // Expand back to full capsule
      if (reducedMotion) {
        btnWidthAnim.setValue(btnContainerWidth);
        btnRadiusAnim.setValue(RADIUS.pill);
      } else {
        Animated.parallel([
          Animated.spring(btnWidthAnim, {
            toValue: btnContainerWidth,
            stiffness: motionTokens.cardSpring.stiffness,
            damping: motionTokens.cardSpring.damping,
            mass: motionTokens.cardSpring.mass,
            useNativeDriver: false,
          }),
          Animated.spring(btnRadiusAnim, {
            toValue: RADIUS.pill,
            stiffness: motionTokens.cardSpring.stiffness,
            damping: motionTokens.cardSpring.damping,
            mass: motionTokens.cardSpring.mass,
            useNativeDriver: false,
          }),
        ]).start();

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
  }, [btnContainerWidth, btnRadiusAnim, btnShakeAnim, btnWidthAnim, login, reducedMotion, result?.ok, state, submitting, successHaloOpacity, successHaloScale]);

  const changePage = useCallback((next: AuthPage) => {
    if (pending.current) return;
    hapticSelection();
    Keyboard.dismiss();
    setFocusedField(null);
    setPassword("");
    setConfirmation("");
    setBirthDate("");
    setResult(undefined);
    setPage(next);
  }, []);

  useEffect(() => {
    if (formVisible) return;
    setPassword("");
    setConfirmation("");
  }, [formVisible]);

  useEffect(() => {
    if (login || !formVisible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      changePage("login");
      return true;
    });
    return () => subscription.remove();
  }, [changePage, formVisible, login]);

  async function submit() {
    if (!canSubmit || pending.current) return;
    hapticImpactMedium();
    setFocusedField(null);
    if (login) {
      onSignIn(email, password);
      return;
    }
    if (register && confirmation !== password) {
      setResult({ ok: false, message: "两次输入的密码不一致。" });
      return;
    }
    pending.current = true;
    setSending(true);
    setResult(undefined);
    Keyboard.dismiss();
    try {
      const response = await (register ? onRegister(email, password, birthDate) : onRecover(email));
      setResult(response);
      if (response.ok) {
        setPassword("");
        setConfirmation("");
        setBirthDate("");
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  const title = login ? "欢迎回家" : register ? "注册账号" : "找回密码";
  const subtitle = login ? "登录你的专属小家与社区"
    : register ? "使用邮箱注册，验证后即可登录。"
    : "输入注册邮箱，获取密码重置邮件。";
  const buttonLabel = login ? "登录" : register ? "注册" : "发送重置邮件";
  const silverRim = skin.isDark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.72)";

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          contentContainerStyle={styles.layout}
        >
          {formVisible ? (
            <Animated.View
              pointerEvents={login && state.kind === "signing-in" ? "none" : "auto"}
              style={{ gap: 20, opacity: retreatOpacity, transform: [{ scale: retreatScale }] }}
            >
              <Animated.View style={logoEntrance}>
                <BrandLogoSlot keyboardProgress={keyboardProgress} reducedMotion={reducedMotion} />
              </Animated.View>

              <Animated.View style={[
                styles.glassCapsuleWrap,
                SOFT_SURFACE_SHADOW,
                {
                  shadowColor: ui.shadow,
                  borderColor: silverRim,
                  backgroundColor: skin.isDark ? "rgba(25,32,44,0.46)" : "rgba(255,255,255,0.34)",
                },
                capsuleEntrance,
              ]}>
                <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />
                <View style={styles.capsuleInner}>
                  <Animated.View style={[styles.welcomeHeader, welcomeEntrance]}>
                    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
                    <Text style={styles.subtitle}>{subtitle}</Text>
                  </Animated.View>

                  {!result?.ok && (
                    <View style={styles.fieldsWrap}>
                      <Text style={styles.label}>邮箱</Text>
                      <FocusDepthField
                        focused={focusedField === "email"}
                        dimmed={focusedField !== null && focusedField !== "email"}
                        reducedMotion={reducedMotion}
                      >
                        <WellTextInput
                          accessibilityLabel="邮箱"
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          placeholder="输入邮箱地址"
                          placeholderTextColor={ui.muted}
                          editable={editable}
                          value={email}
                          onFocus={() => setFocusedField("email")}
                          onBlur={() => setFocusedField(cur => (cur === "email" ? null : cur))}
                          onChangeText={setEmail}
                          onSubmitEditing={page === "recover" ? () => void submit() : undefined}
                          style={styles.input}
                        />
                      </FocusDepthField>

                      {page !== "recover" && (
                        <PasswordField
                          key={page}
                          value={password}
                          onChangeText={setPassword}
                          newPassword={register}
                          editable={editable}
                          focused={focusedField === "password"}
                          dimmed={focusedField !== null && focusedField !== "password"}
                          reducedMotion={reducedMotion}
                          onFocus={() => setFocusedField("password")}
                          onBlur={() => setFocusedField(cur => (cur === "password" ? null : cur))}
                          onSubmit={login ? () => void submit() : undefined}
                        />
                      )}

                      {register && (
                        <PasswordField
                          label="确认密码"
                          value={confirmation}
                          onChangeText={setConfirmation}
                          newPassword
                          editable={editable}
                          focused={focusedField === "confirm"}
                          dimmed={focusedField !== null && focusedField !== "confirm"}
                          reducedMotion={reducedMotion}
                          onFocus={() => setFocusedField("confirm")}
                          onBlur={() => setFocusedField(cur => (cur === "confirm" ? null : cur))}
                          onSubmit={() => void submit()}
                        />
                      )}
                      {register && <BirthDateField value={birthDate} editable={editable}
                        onChange={value => { setBirthDate(value); setResult(undefined); }} />}
                    </View>
                  )}

                  {login && state.kind === "signed-out" && state.message && (
                    <Text accessibilityRole="alert" style={styles.message}>{state.message}</Text>
                  )}
                  {result && (
                    <Text
                      accessibilityRole={result.ok ? "text" : "alert"}
                      accessibilityLiveRegion="polite"
                      style={result.ok ? styles.success : styles.message}
                    >
                      {result.message}
                    </Text>
                  )}

                  {!result?.ok && (
                    <Animated.View
                      style={[styles.submitRow, buttonEntrance]}
                      onLayout={({ nativeEvent }) => {
                        const w = Math.round(nativeEvent.layout.width);
                        if (w > 120 && w !== btnContainerWidth) setBtnContainerWidth(w);
                      }}
                    >
                      <Animated.View style={{ transform: [{ translateX: btnShakeAnim }], alignItems: "center" }}>
                        <Animated.View
                          pointerEvents="none"
                          style={[
                            styles.successHalo,
                            {
                              borderColor: silverRim,
                              opacity: successHaloOpacity,
                              transform: [{ scale: successHaloScale }],
                            },
                          ]}
                        />
                        <Animated.View
                          style={[
                            styles.morphButtonShell,
                            {
                              width: btnWidthAnim,
                              borderRadius: btnRadiusAnim,
                              backgroundColor: ui.primaryFill,
                              borderColor: silverRim,
                            },
                            !canSubmit && !submitting && styles.disabled,
                          ]}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: !canSubmit && !submitting, busy: submitting }}
                            disabled={!canSubmit || submitting}
                            style={({ pressed }) => [
                              styles.morphButtonHit,
                              pressed && canSubmit && !submitting && { transform: [{ scale: 0.95 }] },
                            ]}
                            onPress={() => void submit()}
                          >
                            {submitting ? (
                              <DewdropLoader size="sm" />
                            ) : (
                              <>
                                {readySweepCount > 0 && canSubmit && (
                                  <SpecularSweep triggerKey={readySweepCount} borderRadius={RADIUS.pill} strength={0.78} />
                                )}
                                <Text style={[styles.buttonText, { color: ui.primaryInk }]}>{buttonLabel}</Text>
                              </>
                            )}
                          </Pressable>
                        </Animated.View>
                      </Animated.View>
                    </Animated.View>
                  )}

                  {login ? (
                    <View style={styles.actions}>
                      <AuthLink label="注册" disabled={!editable} onPress={() => changePage("register")} />
                      <AuthLink label="忘记密码" disabled={!editable} onPress={() => changePage("recover")} />
                    </View>
                  ) : (
                    <AuthLink label="返回登录" disabled={sending} onPress={() => changePage("login")} />
                  )}
                </View>
              </Animated.View>

              <Animated.View style={watermarkEntrance}>
                <BrandWatermarkSlot />
              </Animated.View>
            </Animated.View>
          ) : (state.kind === "logout-error" || state.kind === "restore-error") ? (
            <View style={[styles.glassCapsuleWrap, SOFT_SURFACE_SHADOW, { shadowColor: ui.shadow, borderColor: silverRim }]}>
              <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />
              <View style={styles.capsuleInner}>
                <Text accessibilityRole="alert" style={styles.message}>{state.message}</Text>
                <Pressable accessibilityRole="button" style={[styles.fallbackButton, { backgroundColor: ui.primaryFill, borderColor: silverRim }]}
                  onPress={state.kind === "logout-error" ? onRetrySignOut : onRetryRestore}>
                  <Text style={[styles.buttonText, { color: ui.primaryInk }]}>{state.kind === "logout-error" ? "重试退出" : "重试恢复登录"}</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={[styles.glassCapsuleWrap, SOFT_SURFACE_SHADOW, { shadowColor: ui.shadow, borderColor: silverRim }]}>
              <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />
              <View style={[styles.capsuleInner, { alignItems: "center", paddingVertical: 28 }]}>
                <DewdropLoader size="sm" label="正在退出…" />
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function PasswordField({
  label = "密码",
  value,
  onChangeText,
  newPassword,
  editable,
  focused,
  dimmed,
  reducedMotion,
  onFocus,
  onBlur,
  onSubmit,
}: {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  newPassword: boolean;
  editable: boolean;
  focused: boolean;
  dimmed: boolean;
  reducedMotion: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onSubmit?: () => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [visible, setVisible] = useState(false);
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <FocusDepthField focused={focused} dimmed={dimmed} reducedMotion={reducedMotion}>
        <View style={styles.passwordRow}>
          <WellTextInput
            accessibilityLabel={label}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={newPassword ? "new-password" : "current-password"}
            textContentType={newPassword ? "newPassword" : "password"}
            placeholder={`输入${label}`}
            placeholderTextColor={ui.muted}
            secureTextEntry={!visible}
            editable={editable}
            onFocus={onFocus}
            onBlur={onBlur}
            onSubmitEditing={onSubmit}
            value={value}
            onChangeText={onChangeText}
            containerStyle={styles.passwordInputWrap}
            style={[styles.input, styles.passwordInput]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${visible ? "隐藏" : "显示"}${label}`}
            accessibilityState={{ disabled: !editable }}
            disabled={!editable}
            onPress={() => {
              hapticImpactLight();
              setVisible(v => !v);
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.passwordToggle, pressed && styles.passwordTogglePressed]}
          >
            <Ionicons name={visible ? "eye-off-outline" : "eye-outline"} size={19} color={ui.muted} />
          </Pressable>
        </View>
      </FocusDepthField>
    </>
  );
}

function AuthLink({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={[styles.link, disabled && styles.disabled]}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: "transparent" },
  fill: { flex: 1 },
  layout: {
    flexGrow: 1,
    justifyContent: "center",
    alignSelf: "center",
    width: "100%",
    maxWidth: 400,
    paddingHorizontal: 22,
    paddingVertical: 28,
    gap: 20,
  },
  glassCapsuleWrap: {
    width: "100%",
    borderRadius: RADIUS.roomFrame,
    borderWidth: 0.75,
    overflow: "hidden",
  },
  capsuleInner: {
    padding: 22,
    gap: 12,
  },
  welcomeHeader: {
    alignItems: "center",
    marginBottom: 4,
    gap: 4,
  },
  title: { fontSize: 24, fontWeight: "700", color: ui.ink },
  subtitle: { fontSize: 13, color: ui.muted },
  fieldsWrap: {
    gap: 6,
  },
  label: { fontSize: 13, fontWeight: "600", color: ui.ink, marginTop: 4 },
  input: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: RADIUS.cardInner,
    color: ui.ink,
    backgroundColor: "transparent",
    fontSize: 14.5,
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.background[0],
  },
  passwordInputWrap: { flex: 1, minWidth: 0 },
  passwordInput: {
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: "transparent",
  },
  passwordToggle: {
    alignSelf: "stretch",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  passwordTogglePressed: { opacity: 0.6 },
  message: { color: ui.danger, fontSize: 13, lineHeight: 19, textAlign: "center" },
  success: { color: ui.ink, fontSize: 14, lineHeight: 21, textAlign: "center" },
  submitRow: {
    width: "100%",
    alignItems: "center",
    marginTop: 8,
  },
  successHalo: {
    position: "absolute",
    width: BUTTON_HEIGHT,
    height: BUTTON_HEIGHT,
    borderRadius: BUTTON_HEIGHT / 2,
    borderWidth: 1.5,
  },
  morphButtonShell: {
    height: BUTTON_HEIGHT,
    borderWidth: 0.75,
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  morphButtonHit: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  fallbackButton: {
    height: BUTTON_HEIGHT,
    borderRadius: RADIUS.pill,
    borderWidth: 0.75,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.48 },
  buttonText: { fontSize: 15, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", marginTop: 2 },
  link: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center", alignItems: "center" },
  linkText: { color: ui.accentInk, fontSize: 13.5, fontWeight: "600" },
});
