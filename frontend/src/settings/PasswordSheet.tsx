import { useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { MIN_PASSWORD_LENGTH, type AccountBinding, type SelfServiceResult } from "../auth/account-session";
import { BottomSheet } from "../components/BottomSheet";
import { WellTextInput } from "../components/NeumorphicWell";
import { Pressable } from "../components/TouchTarget";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { newPasswordProblem } from "./settings-words";
import { createStyles } from "./styles";

/** Another password, with the present one as proof. What was typed is gone when the sheet closes. */
export function PasswordSheet({ visible, onClose, email, updatePassword }: {
  visible: boolean;
  onClose: () => void;
  email?: string;
  /** Undefined without an account of one's own. */
  updatePassword?: AccountBinding["updatePassword"];
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordResult, setPasswordResult] = useState<SelfServiceResult>();
  const passwordPendingRef = useRef(false);
  const canUpdatePassword = Boolean(updatePassword);
  const canSubmitPassword = !passwordSaving && !!currentPassword && !!newPassword && !!confirmPassword;

  function closePasswordSheet() {
    if (passwordPendingRef.current) return;
    Keyboard.dismiss();
    onClose();
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setPasswordResult(undefined);
  }

  async function submitPasswordChange() {
    if (passwordPendingRef.current || !updatePassword) return;
    const problem = newPasswordProblem(newPassword, confirmPassword);
    if (problem) {
      setPasswordResult({ ok: false, message: problem });
      return;
    }

    passwordPendingRef.current = true;
    setPasswordSaving(true);
    setPasswordResult(undefined);
    Keyboard.dismiss();
    try {
      const result = await updatePassword(currentPassword, newPassword);
      setPasswordResult(result);
      if (result.ok) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
    } finally {
      passwordPendingRef.current = false;
      setPasswordSaving(false);
    }
  }

  return (
    <BottomSheet visible={visible} title="修改密码"
      actions={canUpdatePassword && !passwordResult?.ok ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmitPassword }}
              disabled={!canSubmitPassword}
              onPress={() => void submitPasswordChange()}
              style={({ pressed }) => [
                styles.primaryButton,
                !canSubmitPassword && styles.buttonDisabled,
                pressed && { opacity: 0.82 },
              ]}
            >
              <Text style={styles.primaryButtonText}>
                {passwordSaving ? "正在保存…" : "确认修改"}
              </Text>
            </Pressable>
          ) : null} avoidKeyboard onClose={closePasswordSheet}>
      {canUpdatePassword ? (
        <View style={styles.sheetBody}>
          {email ? (
            <Text style={styles.sheetHint}>当前登录邮箱：{email}</Text>
          ) : null}
          {!passwordResult?.ok && (
            <>
              <Text style={styles.fieldLabel}>当前密码</Text>
              <View style={styles.passwordRow}>
                <WellTextInput
                  accessibilityLabel="当前密码"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  textContentType="password"
                  placeholder="现在登录用的密码"
                  placeholderTextColor={ui.muted}
                  secureTextEntry
                  editable={!passwordSaving}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  containerStyle={styles.passwordWell}
                  style={styles.passwordInput}
                />
              </View>

              <Text style={styles.fieldLabel}>新密码</Text>
              <View style={styles.passwordRow}>
                <WellTextInput
                  accessibilityLabel="新密码"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  placeholder={`至少 ${MIN_PASSWORD_LENGTH} 位字符`}
                  placeholderTextColor={ui.muted}
                  secureTextEntry={!passwordVisible}
                  editable={!passwordSaving}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  containerStyle={styles.passwordWell}
                  style={styles.passwordInput}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? "隐藏新密码" : "显示新密码"}
                  disabled={passwordSaving}
                  onPress={() => setPasswordVisible(value => !value)}
                  hitSlop={8}
                  style={styles.passwordToggle}
                >
                  <Ionicons name={passwordVisible ? "eye-off-outline" : "eye-outline"} size={18} color={ui.muted} />
                </Pressable>
              </View>

              <Text style={styles.fieldLabel}>确认新密码</Text>
              <View style={styles.passwordRow}>
                <WellTextInput
                  accessibilityLabel="确认新密码"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  placeholder="再次输入新密码"
                  placeholderTextColor={ui.muted}
                  secureTextEntry={!passwordVisible}
                  editable={!passwordSaving}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  onSubmitEditing={() => void submitPasswordChange()}
                  containerStyle={styles.passwordWell}
                  style={styles.passwordInput}
                />
              </View>
            </>
          )}

          {passwordResult ? (
            <Text
              accessibilityRole={passwordResult.ok ? "text" : "alert"}
              accessibilityLiveRegion="polite"
              style={passwordResult.ok ? styles.successText : styles.errorText}
            >
              {passwordResult.message}
            </Text>
          ) : null}

        </View>
      ) : (
        <View style={styles.sheetBody}>
          <Text style={styles.sheetDescription}>
            请使用邮箱账号登录后再修改密码。
          </Text>
        </View>
      )}
    </BottomSheet>
  );
}
