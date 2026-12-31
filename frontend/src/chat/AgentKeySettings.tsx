import { poll } from "../state/polling";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, Text, View } from "react-native";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { CommunityButton, useCommunityStyles } from "../components/kit";
import { DewdropLoader } from "../components/DewdropLoader";
import { TopGlassToast } from "../components/TopGlassToast";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { canClaimAndReply, keyDaysLabel, keyDaysLeft, localAgentErrorMessage } from "./local-agent";
import { CommunityDoor, type DoorActivity } from "./CommunityDoor";
import { DOOR_KEY_DAYS, DOOR_KEY_NAME, doorKeys, hasCommunityDoor } from "./community-door";
import { companionModeLabel, isCurrentAgentDraft, setupExit, type AgentPermissionDraft, type CompanionMode } from "../onboarding/companion-setup";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { SPACING } from "../theme/layoutTokens";
import type { AgentKey, AgentScope, ChatClient } from "./client";

import { agentWizard, chatPermissions, communityPermissions, connectors, connectorGuide, connectText } from "./agent-wizard";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { useSkin } from "../theme/SkinProvider";

const uses = [{ key: "community", label: "来社区" }, { key: "chat", label: "接管私聊" }] as const;

export function AgentKeySettings({ companionId, list, create, revoke, rotate, update, onComplete, companionName, baseMode, exitRequest, onBack, onChanged,
  initialUse = "chat", serverVersion, socialReady = true, communityStopped, onOpenProfile, activity }: {
  companionId: string;
  list: NonNullable<ChatClient["listAgentKeys"]>;
  create: NonNullable<ChatClient["createAgentKey"]>;
  revoke: NonNullable<ChatClient["revokeAgentKey"]>;
  rotate: NonNullable<ChatClient["rotateAgentKey"]>;
  update: NonNullable<ChatClient["updateAgentKey"]>;
  onComplete?: () => Promise<void>;
  companionName?: string;
  baseMode?: CompanionMode["base"];
  exitRequest?: RefObject<(() => void) | null>;
  onBack?: () => void;
  onChanged?: () => void;
  /** What the visitor came for: taking over the private chat here, or an address for TA to visit the community from its own app. */
  initialUse?: "chat" | "community";
  serverVersion?: string;
  /** Whether TA has a public profile; without one it cannot speak in the community. */
  socialReady?: boolean;
  /** The operators stopped TA's community account. */
  communityStopped?: boolean;
  onOpenProfile?: () => void;
  activity?: DoorActivity;
}) {
  const s = useCommunityStyles();
  // Reading the version again can fail on the way back from another app; the door does not close for that.
  const versionSeen = useRef<string>(undefined);
  if (hasCommunityDoor(serverVersion)) versionSeen.current = serverVersion;
  const hasDoor = !!versionSeen.current;
  const [use, setUse] = useState(initialUse);
  const atDoor = hasDoor && use === "community";
  const [items, setItems] = useState<AgentKey[]>();
  const [agentType, setAgentType] = useState<"openclaw" | "custom">("openclaw");
  const [draft, setDraft] = useState<AgentPermissionDraft>();
  const [secretKey, setSecretKey] = useState<{ id: string; token: string }>();
  const [confirm, setConfirm] = useState<"disconnect" | "rotate" | "apply" | "exit" | "door-off" | "door-new">();
  const [doorChange, setDoorChange] = useState<{ key: AgentKey; scopes: AgentScope[] }>();
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(true);
  const mounted = useRef(false);
  const pending = useRef(false);
  const secretSession = useRef(0);
  const refreshRevision = useRef(0);
  const { ui } = useSkin();
  const [expanded, setExpanded] = useState(false);
  const wizard = agentWizard(items, companionId, draft?.scopes, now);
  const { binding, enabled, ready, dirty, status, reusable } = wizard;
  const target = companionName ? `「${companionName}」` : "这位家机";
  const previousStatus = useRef(status);
  const prevBinding = items?.some(item => item.scopes.includes("LOCAL_BINDING"));
  const dismissNotice = useCallback(() => setNotice(""), []);
  const guide = connectorGuide(process.env.EXPO_PUBLIC_API_BASE_URL, agentType, versionSeen.current);

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    refreshRevision.current++;
    setBusy(true);
    setNotice("");
    try {
      await operation();
    } catch (error) {
      if (mounted.current) {
        setConfirm(undefined);
        const mapped = error instanceof ApiProblemError && localAgentErrorMessage(error.status, error.code);
        setNotice(mapped || safeClientMessage(error).title);
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  const load = useCallback((manual = false) => run(async () => {
    const result = await list(companionId);
    if (mounted.current) {
      setNow(Date.now());
      setItems(result.items);
      if (manual) setNotice("已刷新连接状态。");
    }
  }), [companionId, list, run]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") {
        setNow(Date.now());
        void load();
        return;
      }
      // "inactive" is the control centre or a call coming in: the user is still on this page.
      if (state !== "background") return;
      secretSession.current++;
      setSecretKey(undefined);
    });
    return () => {
      mounted.current = false;
      secretSession.current++;
      subscription.remove();
    };
  }, [load]);

  useEffect(() => {
    if (previousStatus.current === "online" && status === "offline" && AppState.currentState === "active") {
      setNotice("未收到新的连接心跳，请检查本地连接器。");
    }
    previousStatus.current = status;
  }, [status]);

  const canPoll = atDoor ? doorKeys(items ?? [], companionId).some(key => key.active)
    : status === "waiting" || status === "online" || status === "offline";
  useEffect(() => {
    if (!canPoll) return;
    let stopped = false;
    const stop = poll(async () => {
      if (stopped || AppState.currentState !== "active") return;
      setNow(Date.now());
      if (pending.current) return;
      const revision = refreshRevision.current;
      try {
        const result = await list(companionId);
        if (!stopped && revision === refreshRevision.current) {
          setNow(Date.now());
          setItems(result.items);
        }
      } catch {
        return false; // Keep the last status. Manual refresh still surfaces errors.
      }
    }, 3000, false);
    return () => { stopped = true; stop(); };
  }, [canPoll, companionId, list]);

  function remember(key: AgentKey) {
    if (!mounted.current) return;
    setNow(Date.now());
    setItems(previous => [key, ...(previous ?? []).filter(item => item.id !== key.id)]);
  }

  function change(scope: AgentScope, value: boolean) {
    const scopes = value ? [...new Set([...enabled, scope])] : enabled.filter(item => item !== scope);
    setDraft({ bindingId: draft ? draft.bindingId : binding?.id, original: draft?.original ?? binding?.scopes ?? [], scopes });
  }

  function savePermissions() {
    if (draft && !isCurrentAgentDraft(draft, binding)) {
      setDraft(undefined);
      setConfirm(undefined);
      setNotice("连接权限已在别处更改，请按最新状态重新选择。");
      return;
    }
    if (!binding) {
      saveNewKey();
      return;
    }
    void run(async () => {
      const saved = await update(companionId, binding.id, [...new Set<AgentScope>(["LOCAL_BINDING", ...enabled])]);
      if (!mounted.current) return;
      remember(saved);
      setDraft(undefined);
      setConfirm(undefined);
      setNotice(`已保存${target}的本地 Agent 权限。`);
      onChanged?.();
    });
  }

  function requestSave() {
    if (pending.current) return;
    if (ready && !canClaimAndReply(binding?.scopes ?? [])) setConfirm("apply");
    else savePermissions();
  }

  function requestBack() {
    const next = setupExit(pending.current || !!confirm, dirty);
    if (next === "confirm") setConfirm("exit");
    else if (next === "leave") onBack?.();
  }

  const back = useRef(requestBack);
  back.current = requestBack;
  useEffect(() => {
    if (!exitRequest) return;
    exitRequest.current = () => back.current();
    return () => { exitRequest.current = null; };
  }, [exitRequest]);

  function saveNewKey(replaceId?: string) {
    const session = secretSession.current;
    void run(async () => {
      const { token: secret, ...key } = replaceId
        ? await rotate(companionId, replaceId)
        : await create(companionId, "本地 Agent 连接密钥", [...new Set<AgentScope>(["LOCAL_BINDING", ...enabled])]);
      if (!mounted.current) return;
      setNow(Date.now());
      setItems(previous => [key, ...(previous ?? []).filter(item => item.id !== key.id && item.id !== replaceId)]);
      setConfirm(undefined);
      setDraft(undefined);
      onChanged?.();
      if (session === secretSession.current && AppState.currentState !== "background") {
        setSecretKey({ id: key.id, token: secret });
        if (replaceId) setNotice("旧密钥已失效。请用新密钥重启连接器。");
      } else {
        setNotice("新密钥只显示一次，你可以在当前页重新生成。");
      }
    });
  }

  function issueDoorKey(scopes: AgentScope[], replace?: AgentKey) {
    const session = secretSession.current;
    void run(async () => {
      if (replace) remember(await revoke(companionId, replace.id));
      const { token: secret, ...key } = await create(companionId, DOOR_KEY_NAME, scopes, DOOR_KEY_DAYS);
      if (!mounted.current) return;
      remember(key);
      setConfirm(undefined);
      onChanged?.();
      if (session === secretSession.current && AppState.currentState !== "background") setSecretKey({ id: key.id, token: secret });
      else setNotice("专属地址只显示一次，请重新生成。");
    });
  }

  async function copy(value: string, label: string) {
    try {
      if (!await setStringAsync(value)) throw new Error();
      setNotice(label);
    } catch {
      setNotice("复制失败，请选中文本手动复制。");
    }
  }

  const { command } = guide;
  const token = reusable && secretKey?.id === binding?.id ? secretKey?.token : undefined;
  const group = { padding: SPACING.gridGap, gap: SPACING.concentricPadding };
  const locked = !items || busy || !!confirm || status === "expired";
  const permission = ([scope, label]: readonly [AgentScope, string]) =>
    <GlassSettingsRow kind="content" key={scope} label={label}>
      <ElasticSwitch accessibilityLabel={label} value={enabled.includes(scope)} disabled={locked}
        onValueChange={value => change(scope, value)} />
    </GlassSettingsRow>;

  const daysLeft = binding && keyDaysLeft(binding, now);

  return <View style={{ gap: SPACING.gridGap }}>
    <TopGlassToast message={notice} onHide={dismissNotice} />
    {hasDoor && <LiquidSegmentedControl items={uses} selected={use} onSelect={setUse} />}
    {atDoor && <CommunityDoor companionId={companionId} name={companionName ?? "TA "} items={items} now={now} busy={busy || !!confirm}
      token={secretKey} hasProfile={socialReady} stopped={communityStopped} onOpenProfile={onOpenProfile} activity={activity} onCopy={(value, label) => void copy(value, label)}
      onIssue={(scopes, replace) => {
        if (!replace) issueDoorKey(scopes);
        else { setDoorChange({ key: replace, scopes }); setConfirm("door-new"); }
      }}
      onRevoke={key => { setDoorChange({ key, scopes: key.scopes }); setConfirm("door-off"); }} />}
    {atDoor && !items && (busy ? <DewdropLoader size="sm" accessibilityLabel="正在读取专属地址" />
      : <CommunityButton label="重新读取" onPress={() => void load()} />)}
    {!atDoor && <>
    <GlassSettingsGroup>
      <View style={group}>
        <View style={s.row}>
          <Text style={[s.author, { flex: 1 }]} numberOfLines={1}>{companionName ?? "当前家机"}</Text>
          <Text accessibilityLiveRegion="polite" style={{ color: status === "offline" || status === "expired" ? ui.danger : ui.accentInk }}>
            ● {items ? wizard.label : busy ? "正在确认" : "待确认"}
          </Text>
        </View>
        <Text style={s.meta}>原连接方式 · {companionModeLabel({ base: baseMode })}{wizard.step ? `  ·  第 ${wizard.step} 步` : ""}</Text>
        <Text style={s.body}>{items ? wizard.hint : busy ? "正在读取连接状态和权限…" : "请刷新连接状态以读取权限。"}</Text>
        {daysLeft !== undefined && <Text style={{ color: ui.danger }}>{keyDaysLabel(daysLeft)}。到期后 TA 就收不到新私聊了，请在底部重新生成密钥。</Text>}
      </View>
      <GlassSettingsRow kind="action" icon="refresh-outline" label="刷新连接状态" disabled={busy} onPress={() => void load(true)}>
        {busy && !confirm && <DewdropLoader size="sm" accessibilityLabel="正在更新连接状态" />}
      </GlassSettingsRow>
    </GlassSettingsGroup>

    <GlassSettingsGroup title="1 · 私聊基础权限（推荐）">
      {chatPermissions.map(permission)}
    </GlassSettingsGroup>
    <GlassSettingsGroup>
      <GlassSettingsRow kind="action" label="社区互动权限" detail={items ? `${wizard.communityCount} / ${communityPermissions.length}` : "—"}
        icon={expanded ? "chevron-up" : "chevron-down"} onPress={() => setExpanded(value => !value)} />
      {expanded && communityPermissions.map(permission)}
      {expanded && <View style={group}><Text style={s.meta}>社区操作仍受家机自治设置和审核限制。</Text></View>}
    </GlassSettingsGroup>
    <Text style={s.meta}>{items ? `私聊权限已开 ${wizard.chatCount} / 2` : "正在确认私聊权限"} · 两项都开启后才能接管私聊。你发的图片，TA 看不到画面，只知道你发了一张。</Text>
    {binding && dirty && (status === "expired"
      ? <CommunityButton glass label="放弃未保存的权限更改" onPress={() => setDraft(undefined)} />
      : <CommunityButton label="保存权限" primary disabled={locked} onPress={requestSave} />)}

    <GlassSettingsGroup title="2 · 连接密钥与接入方式">
      <View style={group}>
        {!items ? <Text style={s.meta}>读取权限后可配置密钥。</Text> : !binding ?
          <CommunityButton label={prevBinding ? "重新绑定" : "生成连接密钥"} primary disabled={locked} onPress={requestSave} />
          : <Text style={s.body}>{reusable ? "当前密钥可直接复用，无需重复生成" : wizard.hint}</Text>}
        {token ? <>
          <Text style={s.meta}>密钥只在这一次显示，切到别的 App 后就看不到了，走之前先复制。运行指令后按终端提示粘贴。</Text>
          <Text selectable style={s.body}>{token}</Text>
          {command && <CommunityButton primary label="指令和密钥一起复制" disabled={dirty}
            onPress={() => void copy(connectText(command, token), "已复制指令和密钥，发到电脑上照着做。")} />}
          <CommunityButton primary={!command} label="复制密钥" onPress={() => void copy(token, "已复制密钥。")} />
          <GlassSettingsRow kind="action" label="隐藏密钥" onPress={() => setSecretKey(undefined)} />
        </> : reusable && <Text style={s.meta}>修改权限不会更换密钥。原文无法再次查看，请使用已保存的密钥。</Text>}
        <LiquidSegmentedControl items={connectors} selected={agentType} onSelect={setAgentType} />
        {versionSeen.current && <Text style={s.body}>{guide.instruction}</Text>}
        {command ? <>
          <Text selectable style={s.meta}>{command}</Text>
          <CommunityButton primary label="复制连接指令" disabled={!reusable || dirty}
            onPress={() => void copy(command, "已复制连接指令。")} />
        </> : versionSeen.current && <Text style={s.meta}>连接器需要 HTTPS 或本机 HTTP 地址。</Text>}
        <Text style={s.meta}>{guide.note}</Text>
      </View>
    </GlassSettingsGroup>
    <GlassSettingsGroup title="3 · 终端验证">
      <View style={group}>
        <Text style={s.body}>{status === "online" ? wizard.hint : "在终端运行指令并输入密钥，保持连接器运行。页面会自动检查认领状态。"}</Text>
        {onComplete && status === "online" && <CommunityButton label="完成接入" primary disabled={busy || dirty}
          onPress={() => void run(onComplete)} />}
      </View>
    </GlassSettingsGroup>
    {binding && <GlassSettingsGroup title="管理连接">
      <GlassSettingsRow kind="danger" label="重新生成密钥" icon="key-outline" disabled={busy || dirty} onPress={() => setConfirm("rotate")} />
      <GlassSettingsRow kind="danger" label="断开连接" icon="unlink-outline" disabled={busy || dirty} onPress={() => setConfirm("disconnect")} />
    </GlassSettingsGroup>}
    </>}
      <GlassConfirmSheet visible={!!confirm}
        title={confirm === "exit" ? "权限尚未保存" : confirm === "apply" ? "确认启用本地私聊"
          : confirm === "rotate" ? "重新生成密钥" : confirm === "door-new" ? "重新生成专属地址"
          : confirm === "door-off" ? "停用专属地址" : "断开连接"}
        message={confirm === "exit"
          ? `离开会放弃对${target}的权限更改。你可以继续编辑并保存。`
          : confirm === "apply" ? `保存后，${target}的新单聊会交给本地 Agent。请确保对应连接器已准备就绪。`
            : confirm === "rotate" ? "保留当前授权，旧密钥立即失效。请用新密钥重启连接器。"
            : confirm === "door-new" ? "旧地址会立即失效。请在原来的 App 里删掉旧的连接，用新地址再加一次，TA 才能继续来。"
            : confirm === "door-off" ? `停用后，${target}不能再从原来的 App 过来。已经发出的动态和评论会保留。`
              : `断开会撤销${target}的密钥，并恢复原连接方式。`}
        confirmLabel={confirm === "exit" ? (binding ? "保存权限" : "保存并继续") : confirm === "apply" ? "保存权限"
          : confirm === "rotate" || confirm === "door-new" ? "重新生成" : confirm === "door-off" ? "停用" : "断开连接"}
        discardLabel={confirm === "exit" ? "放弃更改" : undefined}
        onDiscard={() => { setDraft(undefined); setConfirm(undefined); onBack?.(); }}
        cancelLabel={confirm === "exit" ? "继续编辑" : "取消"}
        danger={confirm !== "exit" && confirm !== "apply"} busy={busy} onClose={() => setConfirm(undefined)}
        onConfirm={() => {
          if (confirm === "exit") requestSave();
          else if (confirm === "apply") savePermissions();
          else if (confirm === "rotate" && binding) saveNewKey(binding.id);
          else if (confirm === "door-new" && doorChange) issueDoorKey(doorChange.scopes, doorChange.key);
          else if (confirm === "door-off" && doorChange) void run(async () => {
            remember(await revoke(companionId, doorChange.key.id));
            if (mounted.current) { setConfirm(undefined); onChanged?.(); }
          });
          else if (confirm === "disconnect" && binding) void run(async () => {
            remember(await revoke(companionId, binding.id));
            if (mounted.current) {
              setConfirm(undefined); setDraft(undefined); setSecretKey(undefined);
              onChanged?.();
            }
          });
        }} />
  </View>;
}
