import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { HomeRecordIcon, type HomeRecordKind } from "./HomeRecordIcon";
import type { ChatClient } from "../chat/client";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import type { UiPalette } from "../theme/skinTokens";
import { AnniversaryPill } from "./AnniversaryPill";
import { localCountdown, nextOccasion } from "./home-countdown";
import type { HomeScope } from "./keys";

type Action = () => void;

const RECORD_STRIP_MIN_HEIGHT = 50;

function RecordCard({ kind, label, subtitle, occasion, onPress, disabled }: {
  kind: HomeRecordKind; label: string; subtitle?: string; occasion?: string;
  onPress?: Action; disabled?: boolean;
}) {
  const textStyles = useThemedStyles(createTextStyles);
  const reducedMotion = useReducedMotion();
  const motion = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reducedMotion) motion.setValue(0);
    return () => motion.stopAnimation();
  }, [motion, reducedMotion]);

  function lift(target: number) {
    if (reducedMotion) return;
    motion.stopAnimation();
    animateWithMotion(motion, target, "gentle", false).start();
  }

  return <PressableScale variant="card" haptic="selection" accessibilityRole="button"
    accessibilityLabel={[label, occasion, subtitle].filter(Boolean).join("，")} onPress={onPress}
    onPressIn={() => lift(1)} onPressOut={() => lift(0)}
    disabled={disabled || !onPress}
    style={[styles.card, kind === "anniversary" && styles.anniversary]}
    contentStyle={styles.inner}>
    <HomeRecordIcon kind={kind} motion={motion} />
    <View style={styles.copy}>
      <Text style={textStyles.label}>{label}</Text>
      {!!occasion && <Text style={textStyles.occasion}>{occasion}</Text>}
      {!!subtitle && <Text style={textStyles.countdown}>{subtitle}</Text>}
    </View>
  </PressableScale>;
}

export function HomeRecordCards({ active, scope, client, capturing, onDays, onDiary, onAlbum }: {
  active: boolean; scope: HomeScope; client?: ChatClient; capturing: boolean;
  onDays?: Action; onDiary?: Action; onAlbum?: Action;
}) {
  const { ui } = useSkin();
  const [occasion, setOccasion] = useState<ReturnType<typeof nextOccasion>>();
  const remote = !!onDays;
  const id = scope.companionId;
  useEffect(() => {
    if (!active || !remote || !client?.companionDays) return;
    let current = true;
    void client.companionDays(id).then(data => {
      if (current) setOccasion(nextOccasion(data));
    }).catch(() => { if (current) setOccasion(undefined); });
    return () => { current = false; };
  }, [active, remote, id, client]);

  return <View style={styles.row}>
    <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
    {onDays ? <RecordCard label="纪念日" kind="anniversary" occasion={occasion?.name} subtitle={occasion?.countdown} onPress={onDays} />
      : <AnniversaryPill scope={scope} client={client} active={active}
          renderTrigger={({ onPress, disabled, days, startDate }) =>
            <RecordCard label="纪念日" kind="anniversary" subtitle={localCountdown(startDate, days)}
              disabled={disabled} onPress={onPress} />} />}
    <View style={[styles.divider, { backgroundColor: ui.line }]} />
    <RecordCard label="日记" kind="diary" onPress={onDiary} />
    <View style={[styles.divider, { backgroundColor: ui.line }]} />
    <RecordCard label="相册" kind="album" onPress={onAlbum} disabled={capturing} />
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", marginTop: SPACING.gridGap },
  divider: { width: StyleSheet.hairlineWidth, height: 22, opacity: 0.45 },
  card: { flex: 1, minWidth: 44, borderRadius: RADIUS.cardInner },
  anniversary: { flex: 1 },
  inner: {
    flexGrow: 1,
    minHeight: RECORD_STRIP_MIN_HEIGHT,
    paddingVertical: 4,
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  copy: { flexShrink: 1, minWidth: 0, alignItems: "center" },
});

function createTextStyles(ui: UiPalette) {
  return StyleSheet.create({
    label: { color: ui.ink, fontSize: 14, fontWeight: "600", includeFontPadding: false },
    occasion: { color: ui.ink, fontSize: 11, includeFontPadding: false },
    countdown: { color: ui.muted, fontSize: 11, fontVariant: ["tabular-nums"], includeFontPadding: false },
  });
}
