import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState, type RefObject } from "react";
import { AppState, Keyboard, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { BringButton, BringField, Check, GlassCard } from "./BringControls";
import type { ConnectionInput } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { connectionConsent, connectionMessage, isModelRefused, providerPresets, validateExternal, validateApiKey, type ConnectionFeedback, type ProviderId } from "./connection-client";

import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { hasSetupChanges, setupExit } from "./companion-setup";

const providers = Object.keys(providerPresets) as Array<keyof typeof providerPresets>;

export function ConnectionForm({ kind, onClose, closeLabel = "返回连接设置", exitRequest, canSubmit = true, unavailableMessage, submitConnection }: {
  kind: "key" | "external";
  onClose: () => void;
  closeLabel?: string;
  exitRequest?: RefObject<(() => void) | null>;
  canSubmit?: boolean;
  unavailableMessage?: string;
  submitConnection: (input: ConnectionInput) => Promise<ConnectionFeedback>;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [provider, setProvider] = useState<ProviderId | "">("");
  const [chooseProvider, setChooseProvider] = useState(false);
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [secret, setSecret] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("");
  const [editModel, setEditModel] = useState(false);
  const [consent, setConsent] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: "exit" } | { kind: "provider"; id: ProviderId }>();
  const [result, setResult] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "background") return;
      setSecret("");
      setShowKey(false);
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, []);

  function requestClose() {
    const next = setupExit(pending.current || !!confirm, hasSetupChanges(provider, name, endpoint, secret, model, consent));
    if (next === "confirm") {
      Keyboard.dismiss();
      setConfirm({ kind: "exit" });
    } else if (next === "leave") onClose();
  }

  const back = useRef(requestClose);
  back.current = requestClose;
  useEffect(() => {
    const request = () => back.current();
    if (exitRequest) exitRequest.current = request;
    return () => {
      if (exitRequest?.current === request) exitRequest.current = null;
    };
  }, [exitRequest]);

  function requestProvider(id: ProviderId) {
    if (provider === id) { setChooseProvider(false); return; }
    const customizedModel = provider && (provider === "custom" ? model : model !== providerPresets[provider].model && model);
    if (hasSetupChanges(endpoint, secret, consent, customizedModel)) {
      Keyboard.dismiss();
      setConfirm({ kind: "provider", id });
    } else selectProvider(id);
  }

  function selectProvider(id: ProviderId) {
    setProvider(id);
    setChooseProvider(false);
    setModel(id === "custom" ? "" : providerPresets[id].model);
    setEditModel(id === "custom");
    setEndpoint("");
    setSecret("");
    setShowKey(false);
    setConsent(false);
    setResult(undefined);
  }

  function validate() {
    return kind === "key" ? validateApiKey({ provider, baseUrl: endpoint, apiKey: secret, model, consent })
      : validateExternal({ name, endpoint, bearerToken: secret, consent });
  }

  async function submit() {
    if (pending.current || !canSubmit) return;
    const outcome = validate();
    if (outcome.status !== "READY") {
      setResult(outcome.message);
      return;
    }
    pending.current = true;
    setBusy(true);
    setResult(undefined);
    setShowKey(false);
    try {
      const outcomeResult = await submitConnection(outcome.input);
      if (mounted.current) {
        if (outcomeResult.result === "CONNECTED") setSecret("");
        if (kind === "key" && isModelRefused(outcomeResult)) setEditModel(true);
        setResult(connectionMessage(outcomeResult, kind));
      }
    } catch (error) {
      if (!mounted.current) return;
      setResult(error instanceof ApiProblemError && error.status === 501 ? "线上暂未开放模型连接。你可以先返回使用平台托管。"
        : error instanceof ApiProblemError && error.status === 429 ? "测试次数已达上限，请稍后再试。"
        : safeClientMessage(error).title);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const saveFromExit = confirm?.kind === "exit" && canSubmit && validate().status === "READY";
  const preset = provider && provider !== "custom" ? providerPresets[provider] : null;
  const urlInput = <BringField label={kind === "external" ? "完整接口地址（HTTPS）" : "服务商基础地址（HTTPS）"}
    placeholder={kind === "external" ? "请输入完整 HTTPS 接口地址" : "请输入 HTTPS 基础地址"} editable={!busy} value={endpoint}
    onChangeText={value => { setEndpoint(value); setConsent(false); setResult(undefined); }}
    autoCapitalize="none" autoCorrect={false} keyboardType="url" />;

  return <>
    {kind === "key" && <Text style={s.notice}>用你自己的模型额度，费用由服务商向你收取。密钥换的只是模型，TA 的人设和记忆还是这里保存的那些。</Text>}
    <GlassCard>
      {kind === "key" ? <>
        <Text style={s.label}>1. 选择服务商</Text>
        <Pressable disabled={busy} accessibilityRole="button" accessibilityState={{ expanded: chooseProvider }}
          onPress={() => setChooseProvider(value => !value)} style={s.dropdown}>
          <Text style={s.body}>
            {provider === "custom" ? "自定义" : preset?.label ?? "选择服务商（已预设官方地址）"}
          </Text>
          <Ionicons name={chooseProvider ? "chevron-up" : "chevron-down"} size={17} color={ui.accentInk} />
        </Pressable>
        {chooseProvider && <View style={s.options} accessibilityRole="radiogroup">
          {providers.map(id => <Pressable key={id} disabled={busy} accessibilityRole="radio" accessibilityState={{ checked: provider === id }}
            style={s.option} onPress={() => requestProvider(id)}>
            <Text style={s.label}>{providerPresets[id].label}</Text>
            {provider === id && <Ionicons name="checkmark" size={18} color={ui.accentInk} />}
          </Pressable>)}
          <Pressable disabled={busy} accessibilityRole="radio" accessibilityState={{ checked: provider === "custom" }}
            style={s.option} onPress={() => requestProvider("custom")}>
            <Text style={s.label}>自定义（兼容接口）</Text>
          </Pressable>
        </View>}
        {provider === "custom" && urlInput}
        <View style={s.secret}>
          <BringField label="2. 粘贴 API Key" placeholder="请输入 API Key" editable={!busy} value={secret}
            onChangeText={value => { setSecret(value); setResult(undefined); }}
            secureTextEntry={!showKey} autoCapitalize="none" autoCorrect={false} autoComplete="off" style={s.secretField} />
          <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel={showKey ? "隐藏密钥" : "显示密钥"}
            onPress={() => setShowKey(value => !value)} style={s.eye}>
            <Ionicons name={showKey ? "eye-off-outline" : "eye-outline"} size={20} color={ui.accentInk} />
          </Pressable>
        </View>
        <View style={s.modelRow}>
          <Text style={[s.body, s.model]} numberOfLines={2}>{preset && model === preset.model
            ? `推荐模型 · ${model}` : model || "推荐模型 · 待选择"}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: editModel }} disabled={busy || !provider}
            onPress={() => setEditModel(value => !value)} style={s.changeModel}>
            <Text style={s.link}>更换模型 ›</Text>
          </Pressable>
        </View>
        {editModel && <BringField label="模型名称" placeholder="请输入模型名称" editable={!busy} value={model}
          onChangeText={value => { setModel(value); setResult(undefined); }} autoCapitalize="none" autoCorrect={false} />}
      </> : <>
        <BringField label="家机名称" placeholder="请输入家机名称" editable={!busy} value={name}
          onChangeText={value => { setName(value); setResult(undefined); }} maxLength={40} />
        {urlInput}
        <Text style={s.body}>填写可直接接收聊天请求的完整地址，包含接口路径。</Text>
        <BringField label="访问密钥（Bearer Token）" placeholder="选填" editable={!busy} value={secret}
          onChangeText={value => { setSecret(value); setResult(undefined); }}
          secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" />
      </>}
    </GlassCard>
    {kind === "external" && <Text style={s.notice}>直连后由你自己的服务端驱动，不消耗平台对话额度</Text>}
    <Check checked={consent} disabled={busy} onPress={() => { setConsent(value => !value); setResult(undefined); }}
      label={connectionConsent[kind]} />
    <Text style={s.body}>连通测试仅发送验证消息。启用后可在聊天设置里撤销连接。</Text>
    {result && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.notice}>{result}</Text>}
    {!canSubmit && <Text style={s.body}>{unavailableMessage ?? "当前暂无法启用这项连接。"}</Text>}
    {busy ? <DewdropLoader size="sm" accessibilityLabel="正在测试连接" />
      : <BringButton label={kind === "key" ? "测试并启用" : "测试并连通"} disabled={!canSubmit} onPress={() => void submit()} />}
    <BringButton label={closeLabel} secondary disabled={busy} onPress={requestClose} />
    <GlassConfirmSheet visible={!!confirm} title={confirm?.kind === "provider" ? "切换服务商？" : "连接配置尚未保存"}
      message={confirm?.kind === "provider"
        ? "切换会清除尚未保存的接口地址、密钥和模型设置。"
        : "离开会放弃当前填写的配置，家机继续使用已保存的连接。"}
      confirmLabel={confirm?.kind === "provider" ? "放弃并切换" : saveFromExit ? "保存连接" : "放弃更改"}
      discardLabel={saveFromExit ? "放弃更改" : undefined} onDiscard={() => { setConfirm(undefined); onClose(); }}
      cancelLabel="继续编辑" danger={!saveFromExit} onClose={() => setConfirm(undefined)} onConfirm={() => {
        setConfirm(undefined);
        if (confirm?.kind === "provider") selectProvider(confirm.id);
        else if (confirm?.kind === "exit") { if (saveFromExit) void submit(); else onClose(); }
      }} />
  </>;
}

function createStyles(ui: UiPalette) {
  return StyleSheet.create({
    label: { color: ui.ink, fontSize: 14, fontWeight: "600" },
    body: { color: ui.muted, fontSize: 14 },
    dropdown: { justifyContent: "space-between", flexDirection: "row", alignItems: "center", minHeight: 46,
      paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, borderRadius: 14, backgroundColor: ui.white },
    options: { borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, borderRadius: 14, backgroundColor: ui.white },
    option: { minHeight: 44, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12 },
    secret: { position: "relative" },
    secretField: { paddingRight: 48 },
    eye: { position: "absolute", bottom: 1, right: 1, width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    modelRow: { borderTopWidth: 1, borderTopColor: ui.line, flexDirection: "row", alignItems: "center", gap: 8 },
    model: { flex: 1 },
    changeModel: { minHeight: 44, justifyContent: "center" },
    link: { color: ui.accentInk, fontSize: 14, fontWeight: "600" },
    notice: { backgroundColor: ui.accentWash, color: ui.accentInk, padding: 12, borderRadius: 14, fontSize: 14, lineHeight: 21 },
  });
}
