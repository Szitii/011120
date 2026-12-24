import { useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, ScrollView, StyleSheet, Text } from "react-native";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { SubPageHeader } from "../components/SubPageHeader";
import { FeedbackScreen } from "../feedback/FeedbackScreen";
import { supportsSupport } from "../feedback/support";
import { saveAccountExport } from "../settings/account-export";
import { AccountDeletionSheet } from "../settings/SettingsScreen";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import type { AccountBinding } from "./account-session";

export interface WayOut {
  email?: string;
  client?: ChatClient;
  download?: () => Promise<string>;
  closeAccount?: AccountBinding["closeAccount"];
  onSignOut: () => void;
}

/**
 * The page in place of the app for an account that may not go in yet. Whatever the reason, the way out
 * stays open: the team, a copy of the data, signing out and closing the account.
 */
export function AccessPage({ title, text, children, onRetry, client, download, closeAccount, onSignOut, email }: WayOut & {
  title: string;
  text: string;
  children?: (busy: boolean) => ReactNode;
  onRetry?: () => void;
}) {
  const { ui } = useSkin();
  const [page, setPage] = useState<"access" | "support" | "export" | "delete">("access");
  const [notice, setNotice] = useState("");
  const exporting = useRef(false);
  useEffect(() => {
    if (page !== "support") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { setPage("access"); return true; });
    return () => back.remove();
  }, [page]);

  async function exportCopy() {
    if (!download || exporting.current) return;
    exporting.current = true;
    setPage("export");
    setNotice("");
    try {
      if (await saveAccountExport(download)) setNotice("数据已交给系统保存或分享。");
    } catch (error) {
      setNotice(safeClientMessage(error).title);
    } finally {
      exporting.current = false;
      setPage("access");
    }
  }

  if (page === "support" && supportsSupport(client)) return <>
    <SubPageHeader title="官方对话" onBack={() => setPage("access")} />
    <FeedbackScreen client={client} />
  </>;
  const busy = page === "export";
  return <ScrollView contentContainerStyle={styles.content}>
    <Text accessibilityRole="header" style={[styles.title, { color: ui.ink }]}>{title}</Text>
    <Text style={{ color: ui.muted, lineHeight: 22 }}>{text}</Text>
    {children?.(busy)}
    <GlassSettingsGroup>
      {onRetry && <GlassSettingsRow kind="action" disabled={busy} label="重新检查" onPress={onRetry} />}
      {supportsSupport(client) && <GlassSettingsRow kind="link" disabled={busy} label="联系官方支持" onPress={() => setPage("support")} />}
    </GlassSettingsGroup>
    <GlassSettingsGroup title="账号与数据">
      {download && <GlassSettingsRow kind="action" disabled={busy} label={busy ? "正在导出…" : "导出我的数据"} onPress={() => void exportCopy()} />}
      {!!notice && <Text accessibilityLiveRegion="polite" style={{ color: ui.ink }}>{notice}</Text>}
      <GlassSettingsRow kind="action" disabled={busy} label="退出登录" onPress={onSignOut} />
      {closeAccount && <GlassSettingsRow kind="danger" disabled={busy} label="注销账号" onPress={() => setPage("delete")} />}
    </GlassSettingsGroup>
    {closeAccount && <AccountDeletionSheet visible={page === "delete"} onClose={() => setPage("access")}
      email={email} closeAccount={closeAccount} canExport={!!download} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: "center", padding: SPACING.sectionGap, gap: SPACING.gridGap },
  title: { fontSize: 22, fontWeight: "700" },
});
