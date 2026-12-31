import { useEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { Animated, Platform, Text, TextInput } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { NeumorphicWell, type WellTextInput } from "../components/NeumorphicWell";
import { Pressable } from "../components/TouchTarget";
import { RADIUS } from "../theme/layoutTokens";
import { motionTokens } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";
import { createStyles } from "./account-styles";

/** The field being filled in comes forward a little, the others step back (`dimmed`). */
export function FocusDepthField({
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

export function PasswordField({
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
  inputRef: Ref<ComponentRef<typeof WellTextInput>>;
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

export function AuthLink({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={[styles.link, disabled && styles.disabled]}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}
