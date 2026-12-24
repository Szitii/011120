import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { LegalDocument } from "../../../contracts/legal";
import { BottomSheet } from "../components/BottomSheet";
import { Pressable } from "../components/TouchTarget";
import { LegalText } from "../settings/LegalScreen";
import { SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { hapticSelection } from "../utils/haptics";
import { consentBoxes } from "./legal-consent";

/**
 * One box for the agreement and the privacy policy, one of its own for sensitive data and storage abroad.
 * They start unticked, and every title opens its full text.
 */
export function LegalConsentBoxes({ documents, agreed, disabled, onChange }: {
  documents: readonly LegalDocument[];
  agreed: readonly LegalDocument[];
  disabled: boolean;
  onChange: (agreed: LegalDocument[]) => void;
}) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const [reading, setReading] = useState<LegalDocument>();
  return <View style={styles.boxes}>
    {consentBoxes(documents).map(box => {
      const checked = box.every(document => agreed.includes(document));
      const label = box[0]!.key === "SENSITIVE_DATA"
        ? "我单独同意处理我的敏感个人信息、存到境外，并发给说明里列出的服务商" : "我已阅读并同意";
      return <View key={box[0]!.key} style={styles.box}>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
          accessibilityLabel={`${label}${box.map(({ title }) => `《${title}》`).join("")}`}
          style={styles.check}
          onPress={() => {
            hapticSelection();
            onChange(checked ? agreed.filter(document => !box.includes(document)) : [...agreed, ...box]);
          }}>
          <Ionicons name={checked ? "checkbox" : "square-outline"} size={22} color={ui.accentInk} />
          <Text style={styles.label}>{label}</Text>
        </Pressable>
        <View style={styles.titles}>
          {box.map(document => <Pressable key={document.key} accessibilityRole="link" accessibilityLabel={`阅读《${document.title}》`}
            style={styles.title} onPress={() => setReading(document)}>
            <Text style={styles.titleText}>《{document.title}》</Text>
          </Pressable>)}
        </View>
      </View>;
    })}
    <BottomSheet visible={!!reading} title={reading?.title} onClose={() => setReading(undefined)}>
      <View style={styles.paper}>{reading && <LegalText document={reading} />}</View>
    </BottomSheet>
  </View>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  boxes: { gap: SPACING.concentricPadding },
  box: { gap: 2 },
  check: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding, minHeight: 32 },
  label: { flex: 1, minWidth: 0, color: ui.ink, fontSize: 13, lineHeight: 19 },
  titles: { flexDirection: "row", flexWrap: "wrap", paddingLeft: 22 },
  title: { maxWidth: "100%", minHeight: 32, justifyContent: "center" },
  titleText: { color: ui.accentInk, fontSize: 13, lineHeight: 19, fontWeight: "600" },
  paper: { gap: SPACING.gridGap, paddingBottom: SPACING.sectionGap },
});
