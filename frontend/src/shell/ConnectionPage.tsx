import type { ComponentProps, RefObject } from "react";
import { ScrollView, Text } from "react-native";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { Centered } from "../components/PageStates";
import { createStyles } from "../components/page-styles";
import { SubPageHeader } from "../components/SubPageHeader";
import { ConnectionForm } from "../onboarding/ConnectionForm";
import { CHROME } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";

/** What answers for a companion just made: a model key of the user's own, or their service. */
export function ConnectionPage({ kind, name, enabled, notice, exitRequest, onBack, onClose, onSubmit }: {
  kind: "key" | "external";
  /** Of the companion; undefined when TA cannot be connected from here. */
  name: string | undefined;
  enabled: boolean;
  notice: string | undefined;
  exitRequest: RefObject<(() => void) | null>;
  onBack: () => void;
  onClose: () => void;
  onSubmit: ComponentProps<typeof ConnectionForm>["submitConnection"];
}) {
  const styles = useThemedStyles(createStyles);
  return <KeyboardSafeFormView fixedContent>
    <SubPageHeader title={kind === "key" ? "自带 API Key" : "外部 HTTPS 服务"} onBack={onBack} />
    {name !== undefined
      ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CHROME.screenInset, gap: 14 }}>
        <Text style={styles.tinyMuted}>配置对象 · {name}</Text>
        <ConnectionForm kind={kind} exitRequest={exitRequest} onClose={onClose} closeLabel="稍后再配置"
          canSubmit={enabled} unavailableMessage={notice} submitConnection={onSubmit} />
      </ScrollView> : <Centered title="当前无法为这位家机配置连接。" />}
  </KeyboardSafeFormView>;
}
