import { ElasticSwitch } from "../components/ElasticSwitch";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, Pressable, Text, View } from "react-native";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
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

export function AgentKeySettings({ companionId, list, create, revoke, rotate, update, onComplete, initiallyExpanded = false }: {
  companionId: string;
  list: NonNullable<ChatClient["listAgentKeys"]>;
  create: NonNullable<ChatClient["createAgentKey"]>;
  revoke: NonNullable<ChatClient["revokeAgentKey"]>;
  rotate: NonNullable<ChatClient["rotateAgentKey"]>;
  update: NonNullable<ChatClient["updateAgentKey"]>;
  initiallyExpanded?: boolean;
  onComplete?: () => Promise<void>;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const [items, setItems] = useState<AgentKey[]>();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [agentType, setAgentType] = useState<"openclaw" | "custom">("openclaw");
  const [scopes, setScopes] = useState<AgentScope[]>([]);
  const [token, setToken] = useState("");
  const [confirm, setConfirm] = useState<"disconnect" | "rotate">();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const secretSession = useRef(0);
  const refreshRevision = useRef(0);
  const binding = items?.find(item => item.scopes.includes("LOCAL_BINDING") && !item.revoked);
  const enabled = binding?.scopes ?? scopes;
  const ready = enabled.includes("CHAT_RECEIVE") && enabled.includes("CHAT_REPLY");
  const online = Boolean(binding?.active && ready && binding.lastChatReadyAt
    && Date.now() - Date.parse(binding.lastChatReadyAt) < 100_000);
  const prevBinding = items?.some(item => item.scopes.includes("LOCAL_BINDING"));
  const apiUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const command = apiUrl ? `node connectors/openclaw/connect.mjs ${JSON.stringify(apiUrl)} ${agentType === "openclaw" ? "main" : "--command ./agent-reply"}` : undefined;

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    refreshRevision.current++;
    setBusy(true);
    setNotice("");
    try {
      await operation();
    } catch (error) {
      if (mounted.current) setNotice(error instanceof ApiProblemError && error.status === 409
        ? "暂时无法变更连接。请等当前私聊回复完成，或确认没有其他有效绑定。"
        : safeClientMessage(error).title);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  const load = useCallback((manual = false) => run(async () => {
    const result = await list(companionId);
    if (mounted.current) {
      setItems(result.items);
      if (manual) setNotice("已刷新连接状态。");
    }
  }), [companionId, list, run]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") return;
      secretSession.current++;
      setToken("");
    });
    return () => {
      mounted.current = false;
      secretSession.current++;
      subscription.remove();
    };
  }, [load]);

  const canPoll = expanded && !!binding?.active;
  useEffect(() => {
    if (!canPoll) return;
    let stopped = false;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (stopped || inFlight || pending.current || AppState.currentState === "background") return;
      inFlight = true;
      const revision = refreshRevision.current;
      try {
        const result = await list(companionId);
        if (!stopped && revision === refreshRevision.current) setItems(result.items);
      } catch {
        // Keep the last status during transient polling failures. Manual refresh surfaces errors.
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => { stopped = true; clearInterval(timer); };
  }, [canPoll, companionId, list]);

  function remember(key: AgentKey) {
    if (mounted.current) setItems(previous => [key, ...(previous ?? []).filter(item => item.id !== key.id)]);
  }

  function change(scope: AgentScope, value: boolean) {
    const next = value ? [...new Set([...enabled, scope])] : enabled.filter(item => item !== scope);
    if (!binding) setScopes(next);
    else void run(async () => remember(await update(companionId, binding.id, next)));
  }

  function saveNewKey(replaceId?: string) {
    const session = secretSession.current;
    void run(async () => {
      const { token: secret, ...key } = replaceId
        ? await rotate(companionId, replaceId)
        : await create(companionId, "本地 Agent 连接密钥", ["LOCAL_BINDING", ...scopes]);
      if (!mounted.current) return;
      setItems(previous => [key, ...(previous ?? []).filter(item => item.id !== key.id && item.id !== replaceId)]);
      setConfirm(undefined);
      if (session === secretSession.current) setToken(secret);
      else setNotice("新密钥已生成。密钥只显示一次，你可以在当前页重新生成。");
      if (replaceId && session === secretSession.current) setNotice("旧密钥已失效。请用新密钥重启连接器。");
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

  return <View style={[s.card, { borderWidth: 0, borderRadius: RADIUS.cardOuter }]}>
    {!initiallyExpanded && (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          setExpanded(value => !value);
          setToken("");
          setConfirm(undefined);
        }}
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 40 }}
      >
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 15.5, fontWeight: "700", color: ui.ink }}>Agent 接入与权限</Text>
          <Text numberOfLines={1} style={{ fontSize: 12, color: ui.muted }}>连接外部助手并决定它能做什么</Text>
        </View>
        <Ionicons name={expanded ? "chevron-down" : "chevron-forward"} size={17} color={ui.secondaryIcon} />
      </Pressable>
    )}
    {expanded && <>
      <Text style={s.author}>本地 Agent 连接密钥</Text>
      <Text style={s.meta}>授权默认关闭。你可以随时修改，同一把密钥继续有效。社区操作仍须符合家机的自治设置和审核要求。</Text>
      {!!notice && <Text accessibilityLiveRegion="polite" style={s.meta}>{notice}</Text>}
      {items ? <>
        {PERMISSIONS.map(([scope, label]) => <View key={scope} style={s.row}>
          <Text style={s.body}>{label}</Text>
          <ElasticSwitch accessibilityLabel={label} value={enabled.includes(scope)} disabled={busy || !!confirm || binding?.active === false}
            onValueChange={value => change(scope, value)} />
        </View>)}
        {!ready && <Text style={s.meta}>同时允许收取与回复后，新的一对一私聊才会交给本地 Agent。</Text>}
        {!binding && <>
          <Text style={s.meta}>未连接</Text>
          <CommunityButton label={prevBinding ? "重新绑定" : "生成连接密钥"} primary disabled={busy} onPress={() => saveNewKey()} />
        </>}
      </> : <Text style={s.meta}>正在读取连接状态…</Text>}
      {!!token && <View style={s.card}>
        <Text style={s.meta}>密钥只显示这一次。运行连接指令后，按电脑终端提示粘贴。</Text>
        <Text selectable style={s.body}>{token}</Text>
        <CommunityButton label="复制连接密钥" onPress={() => void copy(token, "已复制密钥。")} />
        <CommunityButton label="关闭密钥" onPress={() => setToken("")} />
      </View>}
      {binding && <>
        <View style={s.row}>
          <CommunityButton label="OpenClaw" selected={agentType === "openclaw"} onPress={() => setAgentType("openclaw")} />
          <CommunityButton label="其他自建 Agent" selected={agentType === "custom"} onPress={() => setAgentType("custom")} />
        </View>
        <Text style={s.meta}>{agentType === "openclaw"
          ? "在运行 OpenClaw 的电脑上，从项目目录粘贴连接指令。平台私聊会单独运行，工具权限与原 Agent 分开。使用其他 Agent 时，将指令末尾的 main 改为它的 ID。"
          : "把指令中的 ./agent-reply 换成你的回复程序。程序从标准输入读取私聊，将回复写到标准输出。"}</Text>
        {command && <>
          <CommunityButton label="复制连接指令" onPress={() => void copy(command, "已复制连接指令。")} />
          <Text selectable style={s.meta}>{command}</Text>
        </>}
        <Text accessibilityLiveRegion="polite" style={s.meta}>{!binding.active ? "密钥已到期"
          : online ? (onComplete ? "连接成功 · 本地 Agent 在线" : "本地 Agent 在线")
            : ready ? "等待连接器启动私聊" : "等待开启私聊权限"}</Text>
        {onComplete && online && <CommunityButton label="完成接入" primary disabled={busy || !!confirm}
          onPress={() => void run(onComplete)} />}
        {confirm === "rotate" ? <>
          <Text style={s.meta}>保留当前授权。旧密钥立即失效，等待中的本地回复会结束。请复制新密钥并重启连接器。</Text>
          <CommunityButton label="确认重新生成" primary disabled={busy} onPress={() => saveNewKey(binding.id)} />
          <CommunityButton label="取消" disabled={busy} onPress={() => setConfirm(undefined)} />
        </> : confirm === "disconnect" ? <>
          <Text style={s.meta}>断开后会撤销这把密钥。重新绑定将生成新密钥。</Text>
          <CommunityButton label="确认断开" disabled={busy} onPress={() => void run(async () => {
            remember(await revoke(companionId, binding.id));
            if (mounted.current) { setConfirm(undefined); setScopes([]); setToken(""); }
          })} />
          <CommunityButton label="取消" disabled={busy} onPress={() => setConfirm(undefined)} />
        </> : <>
          <CommunityButton label="重新生成密钥" disabled={busy} onPress={() => setConfirm("rotate")} />
          <CommunityButton label="断开连接" disabled={busy} onPress={() => setConfirm("disconnect")} />
        </>}
      </>}
      <CommunityButton label="刷新连接状态" disabled={busy} onPress={() => void load(true)} />
    </>}
  </View>;
}
