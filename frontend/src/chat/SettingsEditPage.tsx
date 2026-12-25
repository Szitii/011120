import { useRef, useState, type ReactNode } from "react";
import { Keyboard, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "../components/SafeArea";
import { Modal } from "../components/AppModal";
import { safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassHeaderAction } from "../components/GlassSettingsGroup";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { SubPageHeader } from "../components/SubPageHeader";
import { CHROME, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

export function SettingsEditPage({ title, onClose, onSave, errorMessage = failure => safeClientMessage(failure).title, children }: {
  title: string;
  onClose: () => void;
  onSave?: () => Promise<void>;
  errorMessage?: (failure: unknown) => string;
  children: (busy: boolean) => ReactNode;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  function close() {
    if (pending.current) return;
    Keyboard.dismiss();
    onClose();
  }

  async function save() {
    if (!onSave || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave();
      Keyboard.dismiss();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <Modal presentationStyle="fullScreen" animationType={reducedMotion ? "none" : "slide"} onRequestClose={close}>
    <SafeAreaView accessibilityViewIsModal style={[styles.page, { backgroundColor: ui.background[0] }]}>
      <KeyboardSafeFormView contentContainerStyle={styles.content} header={<SubPageHeader title={title} onBack={close}
        right={busy ? <DewdropLoader size="sm" accessibilityLabel="正在保存" />
          : <GlassHeaderAction label="保存" disabled={!onSave} onPress={() => void save()} />} />}>
        {children(busy)}
        {!!error && <Text accessibilityRole="alert" style={{ color: ui.danger }}>{error}</Text>}
      </KeyboardSafeFormView>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: SPACING.concentricPadding, paddingBottom: SPACING.sectionGap, gap: SPACING.gridGap },
});
