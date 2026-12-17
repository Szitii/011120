import { useRef, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import type { AgeGate } from "../adapters/real-api";
import { safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { CommunityButton } from "../community/components";
import { SubPageHeader } from "../components/SubPageHeader";
import { FeedbackScreen } from "../feedback/FeedbackScreen";
import { supportsSupport } from "../feedback/support";
import { AccountDeletionSheet } from "../settings/SettingsScreen";
import type { AccountBinding } from "./account-session";
import { saveAccountExport } from "../settings/account-export";
import { SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { BirthDateSheet } from "./BirthDateSheet";
import { useBirthDate } from "./useBirthDate";

export function AgeAccessScreen({ gate, client, clearPending, onRetry, onSignOut, download, closeAccount, email }: {
  gate: AgeGate;
  email?: string;
  closeAccount?: AccountBinding["closeAccount"];
  client?: ChatClient;
  clearPending?: () => Promise<void>;
  onRetry: () => void;
  onSignOut: () => void;
  download?: () => Promise<string>;
}) {
  const { ui } = useSkin();
  const [page, setPage] = useState<"access" | "birthday" | "support" | "export" | "delete">("access");
  const [notice, setNotice] = useState("");
  const exporting = useRef(false);
  const missing = gate === "BIRTH_DATE_REQUIRED";
  const canFill = missing && !!client?.ownerBirthDate && !!client.saveOwnerBirthDate;
  const birth = useBirthDate(client, false, undefined, clearPending);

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
    <Text accessibilityRole="header" style={[styles.title, { color: ui.ink }]}>
      {missing ? "确认你的年龄" : "当前账号暂不能使用"}
    </Text>
    <Text style={{ color: ui.muted, lineHeight: 22 }}>{missing
      ? "本应用仅向年满 18 周岁的用户开放。请填写真实出生日期。如果已在其他设备填写，点「重新检查」即可。"
      : "根据已填写的生日，你还未满 18 周岁。如果生日填错了，请联系官方支持。"}</Text>
    {canFill && <CommunityButton primary disabled={busy} label="填写生日" onPress={() => setPage("birthday")} />}
    <GlassSettingsGroup>
      <GlassSettingsRow kind="action" disabled={busy} label="重新检查" onPress={onRetry} />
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
    {canFill && page === "birthday" && <BirthDateSheet value={birth.value} reload={birth.reload} onAlreadySet={onRetry}
      onSave={async date => { await birth.save(date); onRetry(); }} onClose={() => setPage("access")} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: "center", padding: SPACING.sectionGap, gap: SPACING.gridGap },
  title: { fontSize: 22, fontWeight: "700" },
});
