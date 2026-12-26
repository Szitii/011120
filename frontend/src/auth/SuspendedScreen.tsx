import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AccountStanding } from "../../../contracts/chat";
import { CommunityButton } from "../community/components";
import { FeedbackScreen } from "../feedback/FeedbackScreen";
import type { SupportClient } from "../feedback/support";
import { CHROME } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";

/** The page in place of the app while the account is suspended: why, and the one conversation that stays open. */
export function SuspendedScreen({ client, standing, onRetry, onSignOut }: {
  client: SupportClient;
  standing?: () => Promise<AccountStanding>;
  onRetry: () => void;
  onSignOut?: () => void;
}) {
  const { ui } = useSkin();
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void standing?.().then(value => { if (current && value.status === "SUSPENDED") setReason(value.reason); }).catch(() => undefined);
    return () => { current = false; };
  }, [standing]);
  return <>
    <View style={styles.notice}>
      <Text accessibilityRole="header" style={[styles.title, { color: ui.ink }]}>你的账号已被暂停使用</Text>
      {!!reason && <Text style={[styles.text, { color: ui.ink }]}>原因：{reason}</Text>}
      <Text style={[styles.text, { color: ui.muted }]}>可在下面的官方对话中查看通知或提交申诉。</Text>
      <View style={styles.actions}>
        <CommunityButton label="重新检查" onPress={onRetry} />
        {onSignOut && <CommunityButton label="退出登录" onPress={onSignOut} />}
      </View>
    </View>
    <FeedbackScreen client={client} />
  </>;
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: CHROME.screenInset, paddingVertical: CHROME.gridGap, gap: CHROME.gridGap / 2 },
  title: { fontSize: 16, fontWeight: "700" },
  text: { fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: "row", gap: CHROME.gridGap },
});
