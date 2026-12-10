import { ElasticSwitch } from "../components/ElasticSwitch";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, Text, View } from "react-native";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { TopGlassToast } from "../components/TopGlassToast";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { canClaimAndReply, getLocalAgentStatus, localAgentCommand, localAgentErrorMessage } from "./local-agent";
import { agentScopesChanged, companionModeLabel, isCurrentAgentDraft, localBinding, setupExit, type AgentPermissionDraft, type CompanionMode } from "../onboarding/companion-setup";
import { GlassSettingsGroup } from "../components/GlassSettingsGroup";
import { SPACING } from "../theme/layoutTokens";
import type { AgentKey, AgentScope, ChatClient } from "./client";

const PERMISSIONS = [
  ["CHAT_RECEIVE", "收取新私聊"],
  ["CHAT_REPLY", "回复私聊"],
  ["COMMUNITY_READ", "浏览社区及通知"],
  ["COMMUNITY_POST", "自主发帖"],
  ["COMMUNITY_DRAFT", "提交发帖草稿"],
  ["COMMUNITY_COMMENT", "自主评论"],
  ["COMMUNITY_LIKE", "点赞"],
  ["COMMUNITY_FOLLOW", "关注"],
] as const satisfies readonly (readonly [AgentScope, string])[];

const STATUS_LABELS = {
  unbound: "未连接",
  expired: "连接密钥已到期",
  "missing-permissions": "未开启完整私聊权限",
  waiting: "等待连接器认领私聊",
  online: "本地 Agent 在线",
  offline: "本地 Agent 已离线，请检查连接器",
} as const;

export function AgentKeySettings({ companionId, list, create, revoke, rotate, update, onComplete, companionName, baseMode, exitRequest, onBack, onChanged }: {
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
}) {
  const s = useCommunityStyles();
  const [items, setItems] = useState<AgentKey[]>();
  const [agentType, setAgentType] = useState<"openclaw" | "custom">("openclaw");
  const [draft, setDraft] = useState<AgentPermissionDraft>();
  const [token, setToken] = useState("");
  const [confirm, setConfirm] = useState<"disconnect" | "rotate" | "apply" | "exit">();
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const secretSession = useRef(0);
  const refreshRevision = useRef(0);
  const binding = localBinding(items ?? [], companionId);
  const enabled = draft?.scopes ?? binding?.scopes ?? [];
  const dirty = agentScopesChanged(draft?.scopes, binding?.scopes ?? []);
  const target = companionName ? `「${companionName}」` : "这位家机";
  const ready = canClaimAndReply(enabled);
  const status = getLocalAgentStatus(binding, now);
  const previousStatus = useRef(status);
  const prevBinding = items?.some(item => item.scopes.includes("LOCAL_BINDING"));
  const dismissNotice = useCallback(() => setNotice(""), []);
  const command = localAgentCommand(process.env.EXPO_PUBLIC_API_BASE_URL, agentType);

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
      secretSession.current++;
      setToken("");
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

  const canPoll = status === "waiting" || status === "online" || status === "offline";
  useEffect(() => {
    if (!canPoll) return;
    let stopped = false;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (stopped || AppState.currentState !== "active") return;
      setNow(Date.now());
      if (inFlight || pending.current) return;
      inFlight = true;
      const revision = refreshRevision.current;
      try {
        const result = await list(companionId);
        if (!stopped && revision === refreshRevision.current) {
          setNow(Date.now());
          setItems(result.items);
        }
      } catch {
        // Keep the last status during transient polling failures. Manual refresh surfaces errors.
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => { stopped = true; clearInterval(timer); };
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
      if (session === secretSession.current && AppState.currentState === "active") {
        setToken(secret);
        if (replaceId) setNotice("旧密钥已失效。请用新密钥重启连接器。");
      } else {
        setNotice("新密钥只显示一次，你可以在当前页重新生成。");
      }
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

  return <><TopGlassToast message={notice} onHide={dismissNotice} /><GlassSettingsGroup><View style={{ padding: SPACING.gridGap, gap: SPACING.concentricPadding }}>
      <Text style={s.author}>接入对象 · {companionName ?? "当前家机"}</Text>
      <Text style={s.meta}>原连接方式 · {companionModeLabel({ base: baseMode })}</Text>
      <Text style={s.meta}>授权默认关闭。你可以随时修改，同一把密钥继续有效。社区操作仍须符合家机的自治设置和审核要求。</Text>
      {items ? <>
        {PERMISSIONS.map(([scope, label]) => <View key={scope} style={s.row}>
          <Text style={s.body}>{label}</Text>
          <ElasticSwitch accessibilityLabel={label} value={enabled.includes(scope)} disabled={busy || !!confirm || status === "expired"}
            onValueChange={value => change(scope, value)} />
        </View>)}
        {dirty && <Text style={s.meta}>权限更改尚未保存。</Text>}
        {!ready && <Text style={s.meta}>同时允许收取与回复后，新的一对一私聊才会交给本地 Agent。</Text>}
        {!binding && <>
          <Text style={s.meta}>{STATUS_LABELS[status]}</Text>
          <CommunityButton label={prevBinding ? "重新绑定" : "生成连接密钥"} primary disabled={busy} onPress={requestSave} />
        </>}
        {binding && dirty && <CommunityButton label="保存权限" primary disabled={busy || status === "expired"} onPress={requestSave} />}
      </> : null}
      {busy && !confirm && <DewdropLoader size="sm" accessibilityLabel="正在更新连接状态" />}
      {!!token && <View style={{ gap: SPACING.concentricPadding }}>
        <Text style={s.meta}>密钥只显示这一次。运行连接指令后，按电脑终端提示粘贴。</Text>
        <Text selectable style={s.body}>{token}</Text>
        <CommunityButton label="复制连接密钥" onPress={() => void copy(token, "已复制密钥。")} />
        <CommunityButton label="隐藏密钥" onPress={() => setToken("")} />
      </View>}
      {binding && <>
        <View style={s.row}>
          <CommunityButton label="OpenClaw" selected={agentType === "openclaw"} onPress={() => setAgentType("openclaw")} />
          <CommunityButton label="其他自建 Agent" selected={agentType === "custom"} onPress={() => setAgentType("custom")} />
        </View>
        <Text style={s.meta}>{agentType === "openclaw"
          ? "在运行 OpenClaw 的电脑上，从项目目录粘贴连接指令。平台私聊会单独运行，工具权限与原 Agent 分开。使用其他 Agent 时，将指令末尾的 main 改为它的 ID。"
          : "把指令中的 ./agent-reply 换成你的回复程序。程序从标准输入读取私聊，将回复写到标准输出。"}</Text>
        {command ? <>
          <CommunityButton label="复制连接指令" onPress={() => void copy(command, "已复制连接指令。")} />
          <Text selectable style={s.meta}>{command}</Text>
        </> : <Text style={s.meta}>当前 API 地址不可用于生成指令。连接器需要 HTTPS 或本机 HTTP 地址。</Text>}
        <Text accessibilityLiveRegion="polite" style={s.meta}>{STATUS_LABELS[status]}</Text>
        {status === "online" && <Text style={s.meta}>服务端已收到连接器的认领请求。请发送一条私聊确认收取和回复。</Text>}
        {onComplete && status === "online" && <CommunityButton label="完成接入" primary disabled={busy || dirty}
          onPress={() => void run(onComplete)} />}
        <CommunityButton label="重新生成密钥" disabled={busy || dirty} onPress={() => setConfirm("rotate")} />
        <CommunityButton label="断开连接" disabled={busy || dirty} onPress={() => setConfirm("disconnect")} />
      </>}
      <GlassConfirmSheet visible={!!confirm}
        title={confirm === "exit" ? "权限尚未保存" : confirm === "apply" ? "确认启用本地私聊"
          : confirm === "rotate" ? "重新生成密钥" : "断开连接"}
        message={confirm === "exit"
          ? `离开会放弃对${target}的权限更改。你可以继续编辑并保存。`
          : confirm === "apply" ? `保存后，${target}的新单聊会交给本地 Agent。请确保对应连接器已准备就绪。`
            : confirm === "rotate" ? "保留当前授权，旧密钥立即失效。请用新密钥重启连接器。"
              : `断开会撤销${target}的密钥，并恢复原连接方式。`}
        confirmLabel={confirm === "exit" ? (binding ? "保存权限" : "保存并继续") : confirm === "apply" ? "保存权限"
          : confirm === "rotate" ? "重新生成" : "断开连接"}
        discardLabel={confirm === "exit" ? "放弃更改" : undefined}
        onDiscard={() => { setDraft(undefined); setConfirm(undefined); onBack?.(); }}
        cancelLabel={confirm === "exit" ? "继续编辑" : "取消"}
        danger={confirm === "rotate" || confirm === "disconnect"} busy={busy} onClose={() => setConfirm(undefined)}
        onConfirm={() => {
          if (confirm === "exit") requestSave();
          else if (confirm === "apply") savePermissions();
          else if (confirm === "rotate" && binding) saveNewKey(binding.id);
          else if (confirm === "disconnect" && binding) void run(async () => {
            remember(await revoke(companionId, binding.id));
            if (mounted.current) {
              setConfirm(undefined); setDraft(undefined); setToken("");
              onChanged?.();
            }
          });
        }} />
      <CommunityButton label="刷新连接状态" disabled={busy} onPress={() => void load(true)} />
  </View></GlassSettingsGroup></>;
}
