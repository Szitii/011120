import { useEffect, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

type Licences = typeof import("./licences.json");

/** The open-source software in the app, with the words its authors want kept with it. Read only when somebody looks. */
export function LicencesScreen() {
  const styles = useThemedStyles(createStyles);
  const [licences, setLicences] = useState<Licences>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (licences || failed) return;
    let current = true;
    void import("./licences.json").then(found => { if (current) setLicences(found.default); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [licences, failed]);
  if (failed) return <GlassEmptyState icon="cloud-offline-outline" title="许可没有读出来。" actionLabel="重试" onAction={() => setFailed(false)} />;
  if (!licences) return <View style={styles.waiting}><DewdropLoader size="md" label="正在读取许可…" /></View>;
  return <FlatList data={licences.groups} keyExtractor={(_, index) => String(index)} initialNumToRender={4}
    style={styles.page} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
    ListHeaderComponent={<View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.pageTitle}>开源软件许可</Text>
      <Text style={styles.note}>家机社区用到了下面这些开源软件，谢谢它们的作者。许可保留英文原文。</Text>
    </View>}
    renderItem={({ item }) => <View style={styles.card}>
      <Text selectable accessibilityRole="header" style={styles.names}>{item.packages.join("、")}</Text>
      <Text style={styles.note}>{item.licence}</Text>
      <Text selectable style={styles.body}>{item.text.length ? item.text.map(index => licences.paragraphs[index]).join("\n\n")
        : "软件包里没有附许可全文。"}</Text>
    </View>} />;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  waiting: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: {
    paddingHorizontal: CHROME.screenInset, paddingTop: SPACING.concentricPadding,
    paddingBottom: CHROME.scrollBottomClearance + SPACING.sectionGap, gap: SPACING.gridGap,
  },
  heading: { paddingHorizontal: 4, gap: 6 },
  pageTitle: { fontSize: 24, fontWeight: "800", color: ui.ink },
  note: { fontSize: 12.5, lineHeight: 18, color: ui.muted },
  card: { paddingHorizontal: 16, paddingVertical: 14, gap: 6, borderRadius: RADIUS.cardOuter, backgroundColor: ui.readingSurface },
  names: { fontSize: 13, lineHeight: 19, fontWeight: "600", color: ui.ink },
  body: { fontSize: 12.5, lineHeight: 19, color: ui.ink },
});
