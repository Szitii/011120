import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,

  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Pressable } from "../components/TouchTarget";
import { NeumorphicWell, WellTextInput } from "../components/NeumorphicWell";
import { DewdropLoader } from "../components/DewdropLoader";
import { SpecularSweep } from "../components/SpecularSweep";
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
const FORM_RETREAT_MS = 280;

export function AccountGate({ config, children }: {
  config: AuthenticatedClientConfig;
  children: (account: AccountBinding, onSignOut: () => void) => ReactNode;
}) {
  const [auth] = useState(() => createSupabaseAccount(config));
  const state = useSyncExternalStore(auth.session.subscribe, auth.session.snapshot);
  const { ui } = useSkin();
  useEffect(auth.observe, [auth]);
  const showingForm = state.kind !== "signed-in" && state.kind !== "restoring";

  const signOut = () => { void auth.session.signOut(); };
  if (state.kind === "signed-in") return children(state.account, signOut);
  if (!showingForm) return <View style={{ flex: 1, justifyContent: "center" }}>
    <DewdropLoader size="sm" accessibilityLabel="正在恢复登录" />
  </View>;
  return (
    <View style={gateStyles.root}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.background[1], opacity: 0.52 }]} />
      <View style={gateStyles.authLayer}>
          <AccountScreen
            state={state}
            onSignIn={(email, password) => void auth.session.signIn(email, password)}
            onRegister={auth.signUp}
            onRecover={auth.resetPasswordForEmail}
            onCompleteRecovery={auth.completePasswordRecovery}
            onRetrySignOut={signOut}
            onRetryRestore={() => void auth.session.restore()}
          />
      </View>
    </View>
  );
}

const gateStyles = StyleSheet.create({
  root: { flex: 1 },
  authLayer: { flex: 1, zIndex: 10 },
});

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
type FocusedField = "email" | "otp" | "password" | "confirm" | null;

function AccountScreen({ state, onSignIn, onRegister, onRecover, onCompleteRecovery, onRetrySignOut, onRetryRestore }: {
  state: Exclude<AccountView, { kind: "signed-in" }>;
  onSignIn: (email: string, password: string) => void;
  onRegister: (email: string, password: string, birthDate: string) => Promise<SelfServiceResult>;
  onRecover: (email: string) => Promise<SelfServiceResult>;
  onCompleteRecovery: (email: string, token: string, password: string) => Promise<SelfServiceResult>;
  onRetrySignOut: () => void;
  onRetryRestore: () => void;
}) {
  const { ui, skin } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();

  const [page, setPage] = useState<AuthPage>("login");
  const [recoveryStep, setRecoveryStep] = useState<"email" | "reset">("email");
  const [otp, setOtp] = useState("");
  const otpInput = useRef<ComponentRef<typeof WellTextInput>>(null);
  const passwordInput = useRef<ComponentRef<typeof WellTextInput>>(null);
  const confirmationInput = useRef<ComponentRef<typeof WellTextInput>>(null);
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
  const recoveringReset = page === "recover" && recoveryStep === "reset";
  const recoveryDone = page === "recover" && recoveryStep === "reset" && Boolean(result?.ok);
  const editable = state.kind === "signed-out" && !sending && !(result?.ok && (register || recoveryDone));
  const submitting = (login && state.kind === "signing-in") || sending;
  const canSubmit = editable && !!email.trim()
    && ((page === "recover" && recoveryStep === "email")
      || (recoveringReset && !!otp.trim() && !!password && !!confirmation)
      || (login && !!password)
      || (register && !!password && !!confirmation));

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

  const changePage = useCallback((next: AuthPage) => {
    if (pending.current) return;
    hapticSelection();
    Keyboard.dismiss();
    setFocusedField(null);
    setPassword("");
    setConfirmation("");
    setOtp("");
    setRecoveryStep("email");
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
    if ((register || recoveringReset) && confirmation !== password) {
      setResult({ ok: false, message: "两次输入的密码不一致。" });
      return;
    }
    pending.current = true;
    setSending(true);
    setResult(undefined);
    Keyboard.dismiss();
    try {
      const response = register
        ? await onRegister(email, password, birthDate)
        : recoveringReset
          ? await onCompleteRecovery(email, otp, password)
          : await onRecover(email);
      setResult(response);
      if (response.ok) {
        if (page === "recover" && recoveryStep === "email") {
          setRecoveryStep("reset");
          setResult({ ok: true, message: "验证码已发送至邮箱，请输入验证码并设置新密码。" });
        } else {
          setOtp("");
          setPassword("");
          setConfirmation("");
          setBirthDate("");
        }
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  const title = login ? "欢迎回来" : register ? "注册账号" : "找回密码";
  const subtitle = login ? "登录后可以浏览社区、分享作品或回到小家。"
    : register ? "使用邮箱注册，验证后即可登录。"
    : recoveringReset ? "输入邮箱收到的验证码，并设置新密码。"
    : "输入注册邮箱，获取密码重置验证码。";
  const buttonLabel = login ? "登录" : register ? "注册" : recoveringReset ? "重置密码" : "发送验证码";
  const formCompleted = Boolean(result?.ok && (register || recoveryDone));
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

                  {!formCompleted && (
                    <View style={styles.fieldsWrap}>
                      <Text style={styles.label}>邮箱</Text>
                      <FocusDepthField
                        focused={focusedField === "email"}
                        dimmed={focusedField !== null && focusedField !== "email"}
                        reducedMotion={reducedMotion}
                      >
                        <WellTextInput
                          borderRadius={RADIUS.cardInner}
                          accessibilityLabel="邮箱"
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="email"
                          keyboardType="email-address"
                          placeholder="输入邮箱地址"
                          placeholderTextColor={ui.muted}
                          editable={editable && !recoveringReset}
                          value={email}
                          onFocus={() => setFocusedField("email")}
                          onBlur={() => setFocusedField(cur => (cur === "email" ? null : cur))}
                          onChangeText={setEmail}
                          returnKeyType={page === "recover" && !recoveringReset ? "done" : "next"}
                          onSubmitEditing={page === "recover" && !recoveringReset ? () => void submit() : () => (recoveringReset ? otpInput : passwordInput).current?.focus()}
                          style={styles.input}
                        />
                      </FocusDepthField>

                      {recoveringReset && (
                        <>
                          <Text style={styles.label}>邮箱验证码</Text>
                          <FocusDepthField
                            focused={focusedField === "otp"}
                            dimmed={focusedField !== null && focusedField !== "otp"}
                            reducedMotion={reducedMotion}
                          >
                            <WellTextInput
                              ref={otpInput}
                              borderRadius={RADIUS.cardInner}
                              accessibilityLabel="邮箱验证码"
                              keyboardType="number-pad"
                              autoCapitalize="none"
                              autoCorrect={false}
                              maxLength={8}
                              placeholder="输入 6–8 位验证码"
                              placeholderTextColor={ui.muted}
                              editable={editable}
                              value={otp}
                              onFocus={() => setFocusedField("otp")}
                              onBlur={() => setFocusedField(cur => (cur === "otp" ? null : cur))}
                              onChangeText={setOtp}
                              returnKeyType="next"
                              onSubmitEditing={() => passwordInput.current?.focus()}
                              style={styles.input}
                            />
                          </FocusDepthField>
                        </>
                      )}

                      {(page !== "recover" || recoveringReset) && (
                        <PasswordField
                          key={`${page}-${recoveryStep}`}
                          label={recoveringReset ? "新密码" : undefined}
                          value={password}
                          onChangeText={setPassword}
                          newPassword={register || recoveringReset}
                          editable={editable}
                          focused={focusedField === "password"}
                          dimmed={focusedField !== null && focusedField !== "password"}
                          reducedMotion={reducedMotion}
                          onFocus={() => setFocusedField("password")}
                          onBlur={() => setFocusedField(cur => (cur === "password" ? null : cur))}
                          inputRef={passwordInput}
                          next={register || recoveringReset}
                          onSubmit={login ? () => void submit() : () => confirmationInput.current?.focus()}
                        />
                      )}

                      {(register || recoveringReset) && (
                        <PasswordField
                          label={recoveringReset ? "确认新密码" : "确认密码"} inputRef={confirmationInput}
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

                  {!formCompleted && (
                    <Animated.View
                      style={[styles.submitRow, buttonEntrance]}
                    >
                      <Animated.View style={{ width: "100%", transform: [{ translateX: btnShakeAnim }], alignItems: "center" }}>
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
                              width: "100%",
                              borderRadius: RADIUS.pill,
                              transform: [{ scale: submitScale }],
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
                    <View style={styles.actions}>
                      {recoveringReset && !formCompleted && (
                        <AuthLink label="重发验证码" disabled={sending} onPress={() => {
                          setRecoveryStep("email");
                          setResult(undefined);
                        }} />
                      )}
                      <AuthLink label="返回登录" disabled={sending} onPress={() => changePage("login")} />
                    </View>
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
  onSubmit, inputRef, next,
}: {
  next?: boolean;
  inputRef: React.Ref<ComponentRef<typeof WellTextInput>>;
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
        <NeumorphicWell borderRadius={RADIUS.cardInner} style={styles.passwordRow}>
          <TextInput
            ref={inputRef}
            returnKeyType={next ? "next" : "done"}
            accessibilityLabel={label}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={newPassword ? "new-password" : "current-password"}
            textContentType={newPassword ? "newPassword" : "password"}
            placeholder={`输入${label}`}
            placeholderTextColor={ui.placeholder}
            secureTextEntry={!visible}
            editable={editable}
            onFocus={onFocus}
            onBlur={onBlur}
            onSubmitEditing={onSubmit}
            value={value}
            onChangeText={onChangeText}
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
        </NeumorphicWell>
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
  },
  passwordInput: {
    flex: 1,
    minWidth: 0,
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
