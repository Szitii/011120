import type { Wallet } from "../../../contracts/chat";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassSettingsGroup as Group, GlassSettingsRow as SettingsRow } from "../components/GlassSettingsGroup";
import { resetLabel } from "../wallet/wallet";
import { SETTINGS_PAGES } from "./settings-pages";
import type { SettingsResource } from "./useSettingsResource";

/** What talking by itself costs and who pays for it: the account's credits or free replies, or the user's own key. */
export function UsageSettings({ credits: wallet, onOpenEntries, ownKeyLife, saving, onOwnKeyLife }: {
  /** Undefined where the server or the identity has none. */
  credits?: SettingsResource<Wallet>;
  onOpenEntries?: () => void;
  /** Undefined unless it answers with the user's own key, and the server knows this switch. */
  ownKeyLife?: boolean;
  saving: boolean;
  onOwnKeyLife: (value: boolean) => void;
}) {
  const credits = wallet?.data;
  return <>
    {wallet && <Group title="平台模型额度 · 当前账号">
      {wallet.error ? <GlassEmptyState compact icon="cloud-offline-outline" title="暂时无法读取额度"
        actionLabel="重试" onAction={wallet.retry} />
        : credits?.enabled ? <>
        <SettingsRow kind="content" label="可用积分" detail={credits.available.toLocaleString("zh-CN")} />
        <SettingsRow kind="content" label="调用中已预留" detail={credits.reserved.toLocaleString("zh-CN")}
          subtitle="预留额已从可用积分中扣除，最终用量以结算为准。" />
        {onOpenEntries && <SettingsRow kind="link" label={SETTINGS_PAGES.credits} onPress={onOpenEntries} />}
        {credits.state === "FROZEN" && <SettingsRow kind="content" label="积分已冻结"
          subtitle="解冻前无法用积分支付模型调用。" />}
      </> : credits?.daily ? <SettingsRow kind="content" label="今天还剩的免费次数"
        detail={`${Math.max(0, credits.daily.maxCalls - credits.daily.usedCalls)} / ${credits.daily.maxCalls}`}
        subtitle={`所有家机合计，回复、日记、主动联系都算。${resetLabel(Date.parse(credits.daily.resetsAt), Date.now())} 重新计算。`} />
        : credits ? <SettingsRow kind="content" label="平台积分未启用"
        subtitle="平台模型按家机的每日额度使用。" />
        : <DewdropLoader size="sm" label="正在读取平台额度" />}
      {credits && !wallet.error && <SettingsRow kind="action" icon="refresh-outline" label="刷新额度" onPress={wallet.retry} />}
    </Group>}
    {ownKeyLife !== undefined && <Group title="用你的 Key">
      <SettingsRow kind="content" label="TA 自己的生活"
        subtitle="打开后，只要你最近 3 天和 TA 聊过，每天会用你的 Key 写几行 TA 今天做了什么，聊天时 TA 可能提起。费用由你的服务商向你收取，TA 的人设会发给它。">
        <ElasticSwitch accessibilityLabel="TA 自己的生活" value={ownKeyLife} disabled={saving}
          onValueChange={onOwnKeyLife} />
      </SettingsRow>
    </Group>}
    <Group title="用量说明">
      <SettingsRow kind="content" label="自动活动"
        subtitle="主动联系、自动记忆、日记和动态可能调用模型。调用后即使没有发送或发布内容，也可能产生用量。" />
      <SettingsRow kind="content" label="自带 Key 与外部连接"
        subtitle="外部服务的用量请查看对应服务商。此页的平台额度不包含外部用量。" />
      <SettingsRow kind="content" label="社区操作次数"
        subtitle="发帖和评论次数在家机活动设置中查看，不能用来推算模型费用。" />
    </Group>
  </>;
}
