import { useSkin } from "../theme/SkinProvider";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { useSilentPhone } from "../push/usePush";
import type { AccountBinding } from "./account-session";
import type { LocalDataChoice } from "./account-data";
import type { AuthenticatedClientConfig } from "./config";
import { createSupabaseAccount } from "./supabase";
import { AccountScreen } from "./AccountScreen";
const KEPT_ON_PHONE = "已退出，这台手机上的待发消息、草稿和缓存已清除。小家相册、收藏的表情、房间布置和聊天外观只存在这台手机上，已为你保留；想一并删除，请登录后在「设置 → 退出登录」里选择。";

export function AccountGate({ config, children }: {
  config: AuthenticatedClientConfig;
  children: (account: AccountBinding, onSignOut: (localData?: LocalDataChoice) => void) => ReactNode;
}) {
  const [auth] = useState(() => createSupabaseAccount(config));
  const state = useSyncExternalStore(auth.session.subscribe, auth.session.snapshot);
  const { ui } = useSkin();
  /** The sign-in the question is about: when that one ends by itself, the question goes with it. */
  const [asking, setAsking] = useState<number>();
  useEffect(auth.observe, [auth]);
  useSilentPhone(state.kind === "signed-out");
  const showingForm = state.kind !== "signed-in" && state.kind !== "restoring";

  if (state.kind === "signed-in") {
    const { generation } = state.account;
    // The sheet in the settings has asked and passes the answer. Any other button (it passes its press event) gets the question here.
    const signOut = (localData?: unknown) => {
      if (localData === "keep" || localData === "erase") void auth.session.signOut(undefined, localData);
      else setAsking(generation);
    };
    return <>
      {children(state.account, signOut)}
      <GlassConfirmSheet visible={asking === generation} title="退出登录" danger confirmLabel="确认退出"
        message="退出会清除这台手机上的待发消息、聊天和动态草稿、聊天记录缓存和图片缓存，清掉就找不回来。小家相册、收藏的表情、房间布置和聊天外观会保留。"
        onClose={() => setAsking(undefined)}
        onConfirm={() => { setAsking(undefined); void auth.session.signOut(KEPT_ON_PHONE, "keep"); }} />
    </>;
  }
  if (!showingForm) return <View style={{ flex: 1, justifyContent: "center" }}>
    <DewdropLoader size="sm" accessibilityLabel="正在恢复登录" />
  </View>;
  return (
    <View style={gateStyles.root}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.background[1], opacity: 0.52 }]} />
      <View style={gateStyles.authLayer}>
          <AccountScreen
            state={state}
            onSignIn={(email, password) => void auth.session.signIn(email, password)}
            onRegister={auth.signUp}
            onConfirmRegister={auth.confirmSignUp}
            onResendCode={auth.resendSignUpCode}
            onRecover={auth.resetPasswordForEmail}
            onCompleteRecovery={auth.completePasswordRecovery}
            onRetrySignOut={() => void auth.session.signOut()}
            onRetryRestore={() => void auth.session.restore()}
          />
      </View>
    </View>
  );
}

const gateStyles = StyleSheet.create({
  root: { flex: 1 },
  authLayer: { flex: 1, zIndex: 10 },
});
