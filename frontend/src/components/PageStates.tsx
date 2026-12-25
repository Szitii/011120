import { useThemedStyles } from "../theme/SkinProvider";
import { Text, View } from "react-native";
import type { AgeGate } from "../api/errors";
import { DewdropLoader } from "./DewdropLoader";
import { GlassEmptyState } from "./GlassEmptyState";
import { createStyles } from "./page-styles";

export type LoadState<T> =
  | { kind: "idle" | "loading" }
  /** `unconfirmed`: kept from the last time, the server has not answered yet. */
  | { kind: "success"; value: T; unconfirmed?: true }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean; suspended?: boolean; ageGate?: AgeGate };

export function Loading({ label = "稍等。" }: { label?: string } = {}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <DewdropLoader size="md" label={label} />
    </View>
  );
}

export function Centered({ title, body }: { title: string; body?: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <Text style={styles.centerTitle}>{title}</Text>
      {body ? <Text style={styles.centerBody}>{body}</Text> : null}
    </View>
  );
}

export function ErrorState({
  title,
  retry,
  onRetry,
  onSignOut,
}: {
  title: string;
  retry: boolean;
  onRetry: () => void;
  onSignOut?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <GlassEmptyState
        icon="cloud-offline-outline"
        title={title}
        actionLabel={retry ? "重试" : undefined}
        onAction={retry ? onRetry : undefined}
        secondaryActionLabel={onSignOut ? "退出登录" : undefined}
        onSecondaryAction={onSignOut}
      />
    </View>
  );
}
