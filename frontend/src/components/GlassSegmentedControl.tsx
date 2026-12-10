import { StyleSheet, View } from "react-native";
import { RADIUS } from "../theme/layoutTokens";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { LiquidSegmentedControl } from "./LiquidSegmentedControl";

type Segment<Key> = { key: Key; label: string };

export function GlassSegmentedControl<Key extends string>({ options, value, onChange, disabled }: {
  options: readonly [Segment<Key>, Segment<Key>, Segment<Key>];
  value: Key;
  onChange: (value: Key) => void;
  disabled?: boolean;
}) {
  return <View style={styles.track}>
    <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
    <LiquidSegmentedControl items={options} selected={value} onSelect={onChange} disabled={disabled} prominent />
  </View>;
}

const styles = StyleSheet.create({ track: { borderRadius: RADIUS.pill, padding: 3 } });
