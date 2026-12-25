import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { ClientApi, EarlierPublicField } from "../contracts.ts";
import { createCommunityStyles } from "../components/kit.tsx";

export type AsyncState<T> =
  | { kind: "loading" }
  | { kind: "success"; value: T }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean };

export function ErrorBlock({
  title,
  retry,
  onRetry,
}: {
  title: string;
  retry: boolean;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <Text style={styles.h2}>{title}</Text>
      {retry && (
        <Pressable accessibilityRole="button" style={styles.secondaryPill} onPress={onRetry}>
          <Text style={styles.secondaryText}>重试</Text>
        </Pressable>
      )}
    </View>
  );
}

// There is no third choice: what was stored as FRIENDS has always been seen by nobody else either.
export const VISIBILITY_LABELS = { PRIVATE: "只给自己", PUBLIC: "公开" };
export const PRIVATE_NOTE = "别人看不到，TA 也不能发动态和评论。";

const EARLIER_PUBLIC: Record<EarlierPublicField, string> = { publicTraits: "性格", publicVoice: "说话方式", publicInterests: "在意的事", publicBoundaries: "边界" };

/** What an app before 0.11.0 copied from the persona to the public profile, and is still there. Not shown on TA's page, so nobody would know. */
export function useEarlierPublic(api: ClientApi, companionId: string, ask: boolean) {
  const [fields, setFields] = useState<EarlierPublicField[]>([]);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    void api.companionProfile(companionId).then(({ publicProfile }) => {
      if (current) setFields((Object.keys(EARLIER_PUBLIC) as EarlierPublicField[]).filter(field => publicProfile[field] != null));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [api, companionId, ask]);
  return { fields, names: fields.map(field => EARLIER_PUBLIC[field]).join("、"), clear: () => setFields([]) };
}

export function PillOptions({
  values,
  selected,
  disabled,
  labels,
  onSelect,
}: {
  values: string[];
  selected: string;
  disabled: boolean;
  labels: Record<string, string>;
  onSelect: (value: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityRole="radiogroup" style={styles.pillWrap}>
      {values.map((value) => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === selected, disabled }}
          disabled={disabled || value === selected}
          onPress={() => onSelect(value)}
          style={[
            styles.choicePill,
            value === selected && styles.choicePillSelected,
            disabled && styles.disabled,
          ]}
        >
          <Text style={value === selected ? styles.choiceTextSelected : styles.choiceText}>
            {labels[value] ?? value}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export const createStyles = (ui: UiPalette) => {
  const community = createCommunityStyles(ui);
  return StyleSheet.create({
    screen: community.page,
    page: { ...community.content, gap: 0 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    h2: { fontSize: 22, lineHeight: 28, fontWeight: "700", color: ui.ink, textAlign: "center" },
    bodyMuted: { marginTop: 6, fontSize: 13, lineHeight: 20, color: ui.muted },
    micro: { marginTop: 4, fontSize: 11, lineHeight: 17, color: ui.muted },
    card: community.card,
    cardAction: { marginTop: 12 },
    cardTitle: { fontSize: 15, fontWeight: "700", color: ui.ink },
    section: { marginTop: 26, gap: 10 },
    sectionTitle: { fontSize: 13, fontWeight: "700", color: ui.ink },
    helpFootnote: { marginTop: 2, fontSize: 11, lineHeight: 17, color: ui.muted },
    pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    choicePill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
    choicePillSelected: { backgroundColor: ui.accentWash, borderColor: ui.accent },
    choiceText: { fontSize: 12, color: ui.ink },
    choiceTextSelected: { fontSize: 12, color: ui.accentInk, fontWeight: "600" },
    activationForm: { ...community.card, marginTop: 12 },
    fieldLabel: { marginTop: 18, marginBottom: 8, fontSize: 12, fontWeight: "700", color: ui.ink },
    shortInput: { minHeight: 44, paddingHorizontal: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, borderRadius: 14, color: ui.ink, fontSize: 13 },
    secondaryPill: { minHeight: 42, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, alignItems: "center", justifyContent: "center" },
    secondaryText: { color: ui.ink, fontSize: 13, fontWeight: "600" },
    message: { textAlign: "center", fontSize: 13, color: ui.ink },
    disabled: { opacity: 0.38 },
    fieldRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    counter: { marginTop: 18, marginBottom: 8, fontSize: 11, color: ui.muted },
    fieldValue: { fontSize: 14, lineHeight: 20, color: ui.ink },
    bioInput: { minHeight: 96, paddingVertical: 11, textAlignVertical: "top" },
    tooLong: { color: ui.danger },
    activationBadges: { marginTop: 12 },
    activationSubmit: { marginTop: 18, gap: 12 },
  });
};
