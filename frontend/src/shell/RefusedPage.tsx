import { StatusBar } from "expo-status-bar";
import { useMemo } from "react";
import { RealApiAdapter } from "../adapters/real-api";
import { AgeAccessScreen } from "../auth/AgeAccessScreen";
import { SuspendedScreen } from "../auth/SuspendedScreen";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { ErrorState } from "../components/PageStates";
import { SafeAreaView } from "../components/SafeArea";
import { createStyles } from "../components/page-styles";
import type { ClientApi } from "../contracts";
import { supportsSupport } from "../feedback/support";
import { ConnectionBanner } from "../state/ConnectionBanner";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { ShellAccount } from "./account";
import type { Refused } from "./find-identity";

/** In place of the whole app: a birthday is missing, the account is suspended, or it could not be found out who this is. */
export function RefusedPage({ state, api, account, active, onRetry }: {
  state: Refused;
  api: ClientApi;
  account: ShellAccount | undefined;
  active: boolean;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin } = useSkin();
  const standing = useMemo(() => api instanceof RealApiAdapter ? api.accountStanding.bind(api) : undefined, [api]);

  if (state.ageGate && account) {
    return <SafeAreaView style={styles.safe}>
      <AmbientBackdrop />
      <AgeAccessScreen key={account.generation} email={account.email} closeAccount={account.closeAccount}
        gate={state.ageGate} client={api.chat}
        clearPending={account.clearPendingBirthDate}
        download={api.exportAccount ? () => api.exportAccount!() : undefined}
        onSignOut={account.signOut} onRetry={onRetry} />
    </SafeAreaView>;
  }

  if (state.suspended && supportsSupport(api.chat)) {
    return <SafeAreaView style={styles.safe}>
      <AmbientBackdrop />
      <StatusBar style={skin.isDark ? "light" : "dark"} />
      <SuspendedScreen client={api.chat} standing={standing} onSignOut={account?.signOut} onRetry={onRetry} />
    </SafeAreaView>;
  }

  return <SafeAreaView style={styles.safe}>
    <AmbientBackdrop />
    <StatusBar style={skin.isDark ? "light" : "dark"} />
    <ConnectionBanner active={active} />
    <ErrorState title={state.title} retry={state.retry} onRetry={onRetry} onSignOut={account?.signOut} />
  </SafeAreaView>;
}
