import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { LegalDocument, LegalKey } from "../../../contracts/legal";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { LEGAL_DOCUMENTS } from "./legal-documents";

export function LegalScreen({ doc }: { doc: LegalKey }) {
  const styles = useThemedStyles(createStyles);
  const document = LEGAL_DOCUMENTS.find(({ key }) => key === doc);
  if (!document) return null;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text accessibilityRole="header" style={styles.pageTitle}>{document.title}</Text>
      <LegalText document={document} />
    </ScrollView>
  );
}

/** One paper as it is read: which version, from what day, and its sections. */
export function LegalText({ document }: { document: LegalDocument }) {
  const styles = useThemedStyles(createStyles);
  const [year, month, day] = document.updated.split("-").map(Number);
  return <>
    <Text style={styles.version}>第 {document.version} 版 · {year}年{month}月{day}日更新</Text>
    <View style={styles.card}>
      {document.sections.map((section, index) => (
        <View key={section.heading} style={[styles.sectionBlock, index > 0 && styles.sectionDivider]}>
          <Text accessibilityRole="header" style={styles.sectionHeading}>{section.heading}</Text>
          {section.body.split("\n").map((paragraph, n) => <Text key={n} selectable style={styles.sectionBody}>{paragraph}</Text>)}
        </View>
      ))}
    </View>
  </>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  page: { flex: 1 },
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: SPACING.concentricPadding,
    paddingBottom: CHROME.scrollBottomClearance + SPACING.sectionGap,
    gap: SPACING.gridGap,
  },
  pageTitle: { fontSize: 24, fontWeight: "800", color: ui.ink, paddingHorizontal: 4 },
  version: { fontSize: 12.5, color: ui.muted, paddingHorizontal: 4 },
  card: {
    backgroundColor: ui.readingSurface,
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  sectionBlock: { paddingHorizontal: 16, paddingVertical: 14, gap: 6 },
  sectionDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
  sectionHeading: { fontSize: 15, fontWeight: "700", color: ui.ink },
  sectionBody: { fontSize: 14, lineHeight: 22, color: ui.ink },
});
