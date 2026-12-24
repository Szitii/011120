import { type ComponentRef, useRef, useState } from "react";
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { Modal } from "../components/AppModal";
import { setStringAsync } from "expo-clipboard";
import { GlassHeaderAction } from "../components/GlassSettingsGroup";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import { Pressable } from "../components/TouchTarget";
import { SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const READING_SIZES = [17, 20, 23];
const READING_WIDTH = 640;

export function MessageReader({ text, length, progress, onClose }: {
  text: string;
  length: number;
  progress: { fraction: number; size: number };
  onClose: () => void;
}) {
  const { ui, fontScaleFactor } = useSkin();
  const reduced = useReducedMotion();
  const [size, setSize] = useState(progress.size);
  const [notice, setNotice] = useState("");
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const bounds = useRef({ height: 0, viewport: 0 });
  const fontSize = READING_SIZES[size] * fontScaleFactor;
  const pending = useRef<number | undefined>(progress.fraction);

  function restore() {
    const { height, viewport } = bounds.current;
    if (height && viewport) {
      const fraction = pending.current ?? progress.fraction;
      pending.current = undefined;
      scroll.current?.scrollTo({ y: Math.max(0, height - viewport) * fraction, animated: false });
    }
  }

  async function copy() {
    const ok = await setStringAsync(text).catch(() => false);
    setNotice(ok ? "已复制全文" : "复制失败，请长按正文选择文字。");
  }

  return <Modal presentationStyle="fullScreen" animationType={reduced ? "none" : "slide"} onRequestClose={onClose}>
    <SafeAreaView accessibilityViewIsModal style={[styles.page, { backgroundColor: ui.background[0] }]}>
      <SubPageHeader title="全文" onBack={onClose} backLabel="返回聊天"
        right={<GlassHeaderAction label="复制全文" onPress={() => void copy()} />} />
      <ScrollView ref={scroll} style={styles.page} contentContainerStyle={styles.column}
        onLayout={event => { bounds.current.viewport = event.nativeEvent.layout.height; restore(); }}
        onContentSizeChange={(_, height) => { bounds.current.height = height; restore(); }}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent: e }) => {
          const range = e.contentSize.height - e.layoutMeasurement.height;
          if (range > 0) progress.fraction = Math.min(1, Math.max(0, e.contentOffset.y / range));
        }}>
        <Text selectable style={{ color: ui.ink, fontSize, lineHeight: Math.round(fontSize * 1.7) }}>{text}</Text>
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: ui.line }]}>
        <Text style={[styles.count, { color: ui.muted }]}>{length} 字</Text>
        {[-1, 1].map(delta => {
          const next = size + delta;
          const disabled = next < 0 || next >= READING_SIZES.length;
          return <Pressable key={delta} accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }}
            accessibilityLabel={delta < 0 ? "缩小字号" : "放大字号"} style={styles.adjust}
            onPress={() => { pending.current = progress.fraction; progress.size = next; setSize(next); }}>
            <Text style={[styles.adjustText, { color: disabled ? ui.muted : ui.ink }]}>{delta < 0 ? "A−" : "A+"}</Text>
          </Pressable>;
        })}
      </View>
      <TopGlassToast message={notice || undefined} onHide={() => setNotice("")} />
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  column: { width: "100%", maxWidth: READING_WIDTH, alignSelf: "center", padding: SPACING.sectionGap },
  footer: { paddingHorizontal: SPACING.screenInset, borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  count: { flex: 1, fontSize: 14, fontVariant: ["tabular-nums"] },
  adjust: { minWidth: 48, minHeight: 48, justifyContent: "center", alignItems: "center" },
  adjustText: { fontSize: 17, fontWeight: "600" },
});
