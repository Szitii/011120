import { useContext, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ChatClient } from "../chat/client";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { PageInFront } from "../state/KeptPage";
import { useAppIsActive } from "../state/useAppIsActive";
import type { Wallet } from "../../../contracts/chat";

export function WalletBalance({ client }: { client: ChatClient }) {
  const s = useCommunityStyles();
  const inFront = useContext(PageInFront);
  const active = useAppIsActive() && inFront;
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [wallet, setWallet] = useState<Wallet>();
  useEffect(() => {
    if (!active || !client.wallet) return;
    let current = true;
    void client.wallet().then(value => {
      if (current) { setWallet(value); setFailed(false); }
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [active, client, attempt]);

  const recovery = failed && <CommunityButton label="积分未能更新，点此重试" onPress={() => retry(n => n + 1)} />;
  if (wallet?.enabled !== true) return recovery || null;
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>平台积分</Text>
    <Text style={s.body}>{failed ? "上次余额" : "可用"} {wallet.available.toLocaleString("zh-CN")} 积分</Text>
    <Text style={s.meta}>赠送 {wallet.freeCredits.toLocaleString("zh-CN")} · 充值 {wallet.paidCredits.toLocaleString("zh-CN")}</Text>
    {wallet.reserved > 0 && <Text style={s.meta}>结算中 {wallet.reserved.toLocaleString("zh-CN")}</Text>}
    {recovery}
    {wallet.state === "FROZEN" && <Text style={s.meta}>钱包已冻结，暂时无法使用积分。</Text>}
  </View>;
}
