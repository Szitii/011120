import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "../../components/DewdropLoader";

export function HeaderTitleSwap({
  title,
  replying,
  statusText,
  reducedMotion,
  titleStyle,
  typingColor,
}: {
  title: string;
  replying: boolean;
  statusText: string;
  reducedMotion: boolean;
  titleStyle: object;
  typingColor: string;
}) {
  const progress = useRef(new Animated.Value(replying ? 1 : 0)).current;
  const activeStatusRef = useRef(statusText);
  if (replying) activeStatusRef.current = statusText;
  const displayStatus = replying ? statusText : activeStatusRef.current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (reducedMotion) {
      progress.setValue(replying ? 1 : 0);
      return;
    }
    Animated.timing(progress, {
      toValue: replying ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [progress, reducedMotion, replying]);

  const titleOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const titleY = reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [0, -4] });
  const typingOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const typingY = reducedMotion ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [4, 0] });

  return (
    <View style={headerSwapStyles.box}>
      <Text accessible={false} importantForAccessibility="no" style={[titleStyle, headerSwapStyles.titleMeasure]} numberOfLines={1}>{title}</Text>
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={headerSwapStyles.statusMeasure}>
        <View style={headerSwapStyles.loaderMeasure} />
        <Text numberOfLines={1} style={headerSwapStyles.typingLabel}>{displayStatus}</Text>
      </View>
      <Animated.View
        pointerEvents={replying ? "none" : "auto"}
        style={[
          headerSwapStyles.titleFlow,
          { opacity: titleOpacity, transform: [{ translateY: titleY }] },
        ]}
      >
        <Text style={titleStyle} numberOfLines={1}>{title}</Text>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        aria-hidden={!replying}
        accessibilityElementsHidden={!replying}
        importantForAccessibility={replying ? "auto" : "no-hide-descendants"}
        style={[
          headerSwapStyles.layer,
          headerSwapStyles.typingLayer,
          { opacity: typingOpacity, transform: [{ translateY: typingY }] },
        ]}
      >
        {replying ? <DewdropLoader size="sm" /> : <View style={headerSwapStyles.loaderMeasure} />}
        <Text style={[headerSwapStyles.typingLabel, { color: typingColor }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {displayStatus}
        </Text>
      </Animated.View>
    </View>
  );
}

const headerSwapStyles = StyleSheet.create({
  box: { height: 24, justifyContent: "center", alignItems: "center", flexShrink: 1 },

  titleMeasure: { position: "relative", height: 0, opacity: 0 },
  titleFlow: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  statusMeasure: { flexDirection: "row", alignItems: "center", gap: 4, opacity: 0 },
  loaderMeasure: { width: 22 },
  layer: { position: "absolute", left: 0, right: 0, alignItems: "center", justifyContent: "center" },
  typingLayer: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  typingLabel: { fontSize: 13.5, fontWeight: "600", flexShrink: 1 },
});
