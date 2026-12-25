import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps, ComponentRef, ReactNode, RefObject } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from "react-native";
import { useCommunityStyles } from "../components/kit.tsx";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { createLocalStyles } from "./screen-styles";

const HEADER_ACTION_ICON_SIZE = 18;

/** Around every page. `keyboard`: for a page with a text field, how far down the screen it starts. */
export function PageFrame({ feed = false, keyboard, children }: {
  feed?: boolean;
  keyboard?: { ref: RefObject<ComponentRef<typeof View> | null>; offset: number; onLayout: () => void };
  children: ReactNode;
}) {
  const s = useCommunityStyles();
  const { skin } = useSkin();
  return (
    <View ref={keyboard?.ref} style={{ flex: 1 }} onLayout={keyboard?.onLayout}>
      <KeyboardAvoidingView
        style={[{ flex: 1 }, feed || skin.id === "default" ? s.communityPage : s.page]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={keyboard?.offset ?? 0}
      >
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}

function HeaderButton({ icon, ...props }: Pick<ComponentProps<typeof PressableScale>, "accessibilityLabel" | "accessibilityState" | "disabled" | "haptic" | "onPress"> & {
  icon: ComponentProps<typeof Ionicons>["name"];
}) {
  const { ui } = useSkin();
  const localStyles = useThemedStyles(createLocalStyles);
  return (
    <PressableScale accessibilityRole="button" {...props}
      style={localStyles.detailHeaderButtonWrap} contentStyle={localStyles.detailHeaderButton}>
      <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
      <Ionicons name={icon} size={HEADER_ACTION_ICON_SIZE} color={ui.ink} />
    </PressableScale>
  );
}

/** `menu`: what else can be done here, when there is anything. */
export function PageHeader({ title, onBack, menu }: {
  title: string;
  onBack: () => void;
  menu?: Omit<ComponentProps<typeof HeaderButton>, "icon">;
}) {
  const localStyles = useThemedStyles(createLocalStyles);
  return (
    <View style={localStyles.detailHeader}>
      <HeaderButton icon="chevron-back" accessibilityLabel="返回" haptic="selection" onPress={onBack} />
      <Text accessibilityRole="header" numberOfLines={1} style={localStyles.subTitle}>{title}</Text>
      {menu ? <HeaderButton icon="ellipsis-horizontal" {...menu} /> : <View style={localStyles.detailHeaderButton} />}
    </View>
  );
}
