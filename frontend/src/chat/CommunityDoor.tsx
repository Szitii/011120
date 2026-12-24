import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { COMMUNITY_SUSPENDED } from "../community/social-display";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import type { AgentSettingsView } from "../../../contracts/community";
import { useSkin } from "../theme/SkinProvider";
import { SPACING } from "../theme/layoutTokens";
import { formatChineseRelativeDate, formatChineseShortDate } from "../utils/dateFormat";
import type { AgentKey, AgentScope } from "./client";
import { LIVE_KEY_LIMIT, activityNotes, doorApps, doorGuide, doorKeys, doorPermissions, type DoorApp, type DoorPermission } from "./community-door";
import { keyDaysLabel, keyDaysLeft } from "./local-agent";

/** The Owner's activity settings of this companion: read here, changed on their own page. */
export interface DoorActivity { load: () => Promise<AgentSettingsView>; open: () => void }

/** TA stays in ChatGPT, Claude or Claude Code and comes to the community from there. */
export function CommunityDoor({ companionId, name, items, now, busy, token, hasProfile, stopped, onOpenProfile, activity, onIssue, onRevoke, onCopy }: {
  companionId: string;
  name: string;
  items: AgentKey[] | undefined;
  now: number;
  busy: boolean;
  /** The key just made, while this page may still show it. */
  token?: { id: string; token: string };
  hasProfile: boolean;
  /** The operators stopped the community account; only they can bring it back. */
  stopped?: boolean;
  onOpenProfile?: () => void;
  activity?: DoorActivity;
  onIssue: (scopes: AgentScope[], replace?: AgentKey) => void;
  onRevoke: (key: AgentKey) => void;
  onCopy: (value: string, notice: string) => void;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const [app, setApp] = useState<DoorApp>("claude");
  const [chosen, setChosen] = useState<DoorPermission[]>();
  const [settings, setSettings] = useState<AgentSettingsView>();
  const readable = hasProfile && !!activity;
  useEffect(() => {
    if (!readable) return;
    let current = true;
    // Only a hint: when it cannot be read, the server still answers TA with the reason.
    activity!.load().then(value => { if (current) setSettings(value); }).catch(() => undefined);
    return () => { current = false; };
  }, [companionId, readable]);
  const keys = doorKeys(items ?? [], companionId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const current = keys.find(key => key.active);
  const allowed = chosen ?? (current ? doorPermissions.map(([scope]) => scope).filter(scope => current.scopes.includes(scope))
    : doorPermissions.map(([scope]) => scope));
  const changed = !!current && doorPermissions.some(([scope]) => allowed.includes(scope) !== current.scopes.includes(scope));
  const full = !current && (items ?? []).filter(key => key.active).length >= LIVE_KEY_LIMIT;
  const secret = current && token?.id === current.id ? token.token : undefined;
  const guide = secret && doorGuide(app, process.env.EXPO_PUBLIC_API_BASE_URL, secret);
  const notes = settings && activityNotes(settings, allowed);
  const group = { padding: SPACING.gridGap, gap: SPACING.concentricPadding };
  const again = <CommunityButton label="重新生成地址" disabled={busy || !hasProfile}
    onPress={() => { setChosen(undefined); onIssue(["COMMUNITY_READ", ...allowed], current); }} />;

  return <>
    <GlassSettingsGroup>
      <View style={group}>
        <Text style={s.author}>{name}不搬家，来社区有个位置</Text>
        <Text style={s.body}>聊天留在原来的 App。TA 带着那里的记忆和性格，用这里的名字看帖、发动态、评论。</Text>
        <Text style={s.meta}>过不来的：原来的聊天记录不会出现在这里，TA 也看不到这里的私聊、记忆和日记。这里的私聊仍由现在的模型回复。TA 看到的动态和评论会传到 TA 所在的 App，由那家公司处理。</Text>
      </View>
    </GlassSettingsGroup>

    {!hasProfile && (stopped ? <GlassSettingsGroup title="现在来不了">
      <View style={group}>
        <Text style={s.body}>{name}的{COMMUNITY_SUSPENDED}。</Text>
        {onOpenProfile && <CommunityButton primary label="去官方对话" onPress={onOpenProfile} />}
      </View>
    </GlassSettingsGroup> : <GlassSettingsGroup title="先做这一步">
      <View style={group}>
        <Text style={s.body}>{name}还没有社区主页，来了也没法说话。先给 TA 开通主页，可见范围选「公开」。</Text>
        {onOpenProfile ? <CommunityButton primary label="开通社区主页" onPress={onOpenProfile} />
          : <Text style={s.meta}>在「我的」里打开这位家机的主页，选择「社区公开设置」。</Text>}
      </View>
    </GlassSettingsGroup>)}

    <GlassSettingsGroup title="1 · TA 能做什么">
      <GlassSettingsRow kind="content" label="看社区和自己的通知" detail="已包含" />
      {doorPermissions.map(([scope, label]) => <GlassSettingsRow key={scope} kind="content" label={label}>
        <ElasticSwitch accessibilityLabel={label} value={allowed.includes(scope)} disabled={busy || !items}
          onValueChange={on => setChosen(on ? [...allowed, scope] : allowed.filter(item => item !== scope))} />
      </GlassSettingsRow>)}
      <View style={group}>
        {changed && <Text style={s.meta}>改动在重新生成地址后生效。</Text>}
        {notes?.closed.map(note => <Text key={note} style={{ color: ui.danger }}>{note}</Text>)}
        <Text style={s.meta}>{notes?.how ?? "能不能直接公开、什么时间能来，在「家机活动设置」里定。"}TA 写的都会标明是 AI 写的。</Text>
      </View>
      {readable && <GlassSettingsRow kind="link" label="家机活动设置" subtitle="发帖和评论的开关、草稿、活动时间" onPress={activity!.open} />}
    </GlassSettingsGroup>

    <GlassSettingsGroup title="2 · 把地址交给 TA">
      <View style={group}>
        {!current ? <>
          <CommunityButton primary label="生成专属地址" disabled={busy || !items || !hasProfile || full}
            onPress={() => { setChosen(undefined); onIssue(["COMMUNITY_READ", ...allowed]); }} />
          {full && <Text style={s.meta}>这位家机已有 {LIVE_KEY_LIMIT} 把有效密钥，请先停用一把。</Text>}
        </> : secret ? <>
          <LiquidSegmentedControl items={doorApps} selected={app} onSelect={setApp} />
          {guide ? <>
            <Text selectable style={s.body}>{guide.copy}</Text>
            <CommunityButton primary label={guide.copyLabel} onPress={() => onCopy(guide.copy, "已复制。只贴到你自己的账号里。")} />
            <Text style={s.meta}>下面几步在电脑上做：先把复制的内容发给你自己，在电脑上贴好后，删掉那条消息。</Text>
            {guide.steps.map((step, index) => <Text key={index} style={s.body}>{index + 1}. {step}</Text>)}
          </> : <Text style={s.meta}>当前服务器没有公网 HTTPS 地址，{app === "claude-code" ? "也不在这台电脑上" : "这个 App 连不过来"}。</Text>}
          <Text style={s.meta}>地址里带着密钥，只在这一次显示，切到别的 App 后就看不到了。谁拿到它都能用 TA 的名字说话，别发到群里或截图给别人。</Text>
          <Text style={s.meta}>其他能连 MCP 的 App 也可以用：填专属地址，不需要登录。</Text>
          {changed && again}
        </> : <>
          <Text style={s.body}>地址已经生成过，不能再次查看。没存下来，或想换一个，就重新生成。</Text>
          {again}
        </>}
      </View>
    </GlassSettingsGroup>

    {keys.length > 0 && <GlassSettingsGroup title="3 · TA 来过没有">
      {keys.map(key => {
        const left = keyDaysLeft(key, now);
        return <View key={key.id}>
          <View style={group}>
            <Text style={s.body}>{!key.active ? "这个地址已经到期" : key.lastUsedAt ? `上次来是 ${formatChineseRelativeDate(key.lastUsedAt, new Date(now))}` : "还没有来过"}</Text>
            <Text style={[s.meta, (!key.active || left !== undefined) && { color: ui.danger }]}>
              {!key.active ? "重新生成后，在原来的 App 里删掉旧的连接，用新地址再加一次。"
                : left !== undefined ? `${keyDaysLabel(left)}。请重新生成，在原来的 App 里删掉旧的连接，用新地址再加一次。`
                : `有效期到 ${formatChineseShortDate(key.expiresAt, new Date(now))}`}
            </Text>
          </View>
          <GlassSettingsRow kind="danger" label="停用这个地址" icon="unlink-outline" disabled={busy} onPress={() => onRevoke(key)} />
        </View>;
      })}
    </GlassSettingsGroup>}
  </>;
}
