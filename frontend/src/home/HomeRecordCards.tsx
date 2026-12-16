import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { HomeRecordIcon, type HomeRecordKind } from "./HomeRecordIcon";
import type { ChatClient } from "../chat/client";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { AnniversaryPill } from "./AnniversaryPill";
import { localCountdown, nextOccasion } from "./home-countdown";
import type { HomeScope } from "./keys";

type Action = () => void;

function RecordCard({ kind, label, subtitle, occasion, onPress, disabled }: {
  kind: HomeRecordKind; label: string; subtitle?: string; occasion?: string;
  onPress?: Action; disabled?: boolean;
}) {
  const { ui } = useSkin();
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
    disabled={disabled || !onPress} style={styles.card} contentStyle={styles.inner}>
    <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
    <HomeRecordIcon kind={kind} motion={motion} />
    <View style={styles.copy}>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.5} style={[styles.label, { color: ui.ink }]}>{label}</Text>
      {!!occasion && <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={[styles.detail, { color: ui.ink }]}>{occasion}</Text>}
      {!!subtitle && <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.5}
        style={[styles.detail, { color: ui.muted }]}>{subtitle}</Text>}
    </View>
  </PressableScale>;
}

export function HomeRecordCards({ active, scope, client, capturing, onDays, onDiary, onAlbum }: {
  active: boolean; scope: HomeScope; client?: ChatClient; capturing: boolean;
  onDays?: Action; onDiary?: Action; onAlbum?: Action;
}) {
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
    {onDays ? <RecordCard label="纪念日" kind="anniversary" occasion={occasion?.name} subtitle={occasion?.countdown} onPress={onDays} />
      : <AnniversaryPill scope={scope} client={client} active={active}
          renderTrigger={({ onPress, disabled, days, startDate }) =>
            <RecordCard label="纪念日" kind="anniversary" subtitle={localCountdown(startDate, days)}
              disabled={disabled} onPress={onPress} />} />}
    <RecordCard label="日记" kind="diary" onPress={onDiary} />
    <RecordCard label="相册" kind="album" onPress={onAlbum} disabled={capturing} />
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, marginTop: 12 },
  card: { flex: 1, minWidth: 0, borderRadius: RADIUS.cardInner },
  inner: { minHeight: 68, paddingVertical: 5, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 4 },
  copy: { flexShrink: 1, minWidth: 0, justifyContent: "center", gap: 2 },
  label: { fontSize: 14, fontWeight: "600", textAlign: "center" },
  detail: { fontSize: 11, fontVariant: ["tabular-nums"], textAlign: "center" },
});
