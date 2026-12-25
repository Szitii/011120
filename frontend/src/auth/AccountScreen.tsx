import { useThemedStyles, useSkin } from "../theme/SkinProvider";
import { useRef, type ComponentRef } from "react";
import {
  Animated,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { SafeAreaView } from "../components/SafeArea";
import { Pressable } from "../components/TouchTarget";
import { WellTextInput } from "../components/NeumorphicWell";
import { DewdropLoader } from "../components/DewdropLoader";
import { SpecularSweep } from "../components/SpecularSweep";
import { StatusBar } from "expo-status-bar";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { LEGAL_DOCUMENTS } from "../settings/legal-documents";
import type { AccountView } from "./account-session";
import { authWords } from "./auth-form";
import { useAuthForm, type AuthRequests } from "./useAuthForm";
import { useAuthMotion } from "./useAuthMotion";
import { LegalConsentBoxes } from "./LegalConsentBoxes";
import { BirthDateField } from "./BirthDateField";
import { createStyles } from "./account-styles";
import { AuthLink, FocusDepthField, PasswordField } from "./AuthFields";
import { BrandLogoSlot, BrandWatermarkSlot } from "./BrandMark";

export function AccountScreen({ state, onRetrySignOut, onRetryRestore, ...requests }: AuthRequests & {
  state: Exclude<AccountView, { kind: "signed-in" }>;
  onRetrySignOut: () => void;
  onRetryRestore: () => void;
}) {
  const { ui, skin } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();

  const otpInput = useRef<ComponentRef<typeof WellTextInput>>(null);
  const passwordInput = useRef<ComponentRef<typeof WellTextInput>>(null);
  const confirmationInput = useRef<ComponentRef<typeof WellTextInput>>(null);
  const form = useAuthForm(state, requests, LEGAL_DOCUMENTS);
  const { page, codeStep, recoveryDone, otp, setOtp, email, setEmail, password, setPassword, confirmation, setConfirmation, birthDate, setBirthDate, agreed, setAgreed,
    focusedField, setFocusedField, result, setResult, formVisible, login, register, confirming, recoveringReset, editable, submitting, canSubmit,
    changePage, enterCode, submit, resendCode, askForCodeAgain } = form;
  const { title, subtitle, button: buttonLabel } = authWords(page, codeStep);

  const { retreatOpacity, retreatScale, keyboardProgress, entrance, submitScale, btnShakeAnim, successHaloScale, successHaloOpacity, readySweepCount } =
    useAuthMotion({ state, login, canSubmit, submitting, result, reducedMotion });
  const silverRim = skin.isDark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.72)";

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <KeyboardSafeFormView fixedContent>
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
              <Animated.View style={entrance.logo}>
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
                entrance.capsule,
              ]}>
                <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />
                <View style={styles.capsuleInner}>
                  <Animated.View style={[styles.welcomeHeader, entrance.welcome]}>
                    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
                    <Text style={styles.subtitle}>{subtitle}</Text>
                  </Animated.View>

                  {!recoveryDone && (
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
                          editable={editable && !codeStep}
                          value={email}
                          onFocus={() => setFocusedField("email")}
                          onBlur={() => setFocusedField(cur => (cur === "email" ? null : cur))}
                          onChangeText={setEmail}
                          returnKeyType={page === "recover" && !codeStep ? "done" : "next"}
                          onSubmitEditing={page === "recover" && !codeStep ? () => void submit() : () => (codeStep ? otpInput : passwordInput).current?.focus()}
                          style={styles.input}
                        />
                      </FocusDepthField>

                      {codeStep && (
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
                              autoComplete="one-time-code"
                              textContentType="oneTimeCode"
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
                              returnKeyType={confirming ? "done" : "next"}
                              onSubmitEditing={confirming ? () => void submit() : () => passwordInput.current?.focus()}
                              style={styles.input}
                            />
                          </FocusDepthField>
                        </>
                      )}

                      {(codeStep ? recoveringReset : page !== "recover") && (
                        <PasswordField
                          key={`${page}-${codeStep}`}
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

                      {((register && !codeStep) || recoveringReset) && (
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
                      {register && !codeStep && <>
                        <BirthDateField value={birthDate} editable={editable}
                          onChange={value => { setBirthDate(value); setResult(undefined); }} />
                        <LegalConsentBoxes documents={LEGAL_DOCUMENTS} agreed={agreed} disabled={!editable}
                          onChange={next => { setAgreed(next); setResult(undefined); }} />
                      </>}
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

                  {!recoveryDone && (
                    <Animated.View
                      style={[styles.submitRow, entrance.button]}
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
                      {state.kind === "signed-out" && state.needsCode && <AuthLink label="输入验证码" disabled={!editable} onPress={enterCode} />}
                      <AuthLink label="注册" disabled={!editable} onPress={() => changePage("register")} />
                      <AuthLink label="忘记密码" disabled={!editable} onPress={() => changePage("recover")} />
                    </View>
                  ) : (
                    <View style={styles.actions}>
                      {confirming && <AuthLink label="重发验证码" disabled={form.sending} onPress={() => void resendCode()} />}
                      {recoveringReset && !recoveryDone && (
                        <AuthLink label="重发验证码" disabled={form.sending} onPress={askForCodeAgain} />
                      )}
                      <AuthLink label="返回登录" disabled={form.sending} onPress={() => changePage("login")} />
                    </View>
                  )}
                </View>
              </Animated.View>

              <Animated.View style={entrance.watermark}>
                <BrandWatermarkSlot />
                {Platform.OS === "web" && <Text style={[styles.subtitle, { textAlign: "center" }]}>公用电脑上用完请退出登录。</Text>}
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
      </KeyboardSafeFormView>
    </SafeAreaView>
  );
}
