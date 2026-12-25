import { useEffect, useState } from "react";
import { AppState, Keyboard, Text, View } from "react-native";
import type { CompanionIdentity } from "../../contracts";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { BringButton, BringField, Check, GlassCard, createStyles } from "../BringControls";
import { saveCompanionProvenance } from "../companion-provenance";
import { hasSetupChanges } from "../companion-setup";
import { connectionConsent, connectionMessage, validateExternal } from "../connection-client";
import { createNamedIdentity } from "./named-identity";
import type { BringShell } from "./shell";

/** 连接外部 HTTPS 服务: the companion is made first, then connected, so that a wrong address does not make a second one. */
export function useExternal(shell: BringShell, { available: canConfigureConnection, onCreated }: {
  /** Connections can be set up at the moment. */
  available: boolean;
  onCreated: (identity: CompanionIdentity, approvedFields: string[], connectionKind: "external") => void;
}) {
  const { api, ownerId, mounted, run, say } = shell;
  const [extName, setExtName] = useState("");
  const [extEndpoint, setExtEndpoint] = useState("");
  const [extToken, setExtToken] = useState("");
  const [extConsent, setExtConsent] = useState(false);
  const [createdExternal, setCreatedExternal] = useState<CompanionIdentity>();

  // The token does not stay on the screen of a phone that was put away.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "background") { setExtToken(""); setExtConsent(false); }
    });
    return () => subscription.remove();
  }, []);

  function submitExternal() {
    const saveConnection = api.chat?.saveConnection;
    if (!canConfigureConnection || !saveConnection) {
      say("当前无法配置自建连接，请返回选择其它接入方式，或稍后重试。");
      return;
    }
    Keyboard.dismiss();
    const outcome = validateExternal({
      name: extName,
      endpoint: extEndpoint,
      bearerToken: extToken,
      consent: extConsent,
    });
    if (outcome.status !== "READY") {
      say(outcome.message);
      return;
    }
    void run(async () => {
      let identity = createdExternal;
      if (!identity) {
        identity = await createNamedIdentity(shell, extName, "ext");
        if (!identity) return;
        if (ownerId) {
          await saveCompanionProvenance(ownerId, identity.companionId, {
            kind: "external",
            createdAt: new Date().toISOString(),
          }).catch(() => undefined);
        }
        if (!mounted.current) return;
        setCreatedExternal(identity);
      }

      const saved = await saveConnection(identity.companionId, outcome.input);
      if (!mounted.current) return;
      if (saved.result === "CONNECTED") {
        setExtToken("");
        onCreated(identity, ["displayName"], "external");
        return;
      }
      say(connectionMessage(saved, "external"));
    });
  }

  return {
    available: canConfigureConnection,
    name: extName, setName: setExtName, endpoint: extEndpoint, token: extToken, setToken: setExtToken, consent: extConsent,
    /** Another address is another place for everything that is sent: agreed to again. */
    setEndpoint: (value: string) => { setExtEndpoint(value); setExtConsent(false); say(""); },
    toggleConsent: () => setExtConsent(prev => !prev),
    /** Made already; only the connection is missing. */
    created: createdExternal,
    submit: submitExternal,
    ready: canConfigureConnection && validateExternal({ name: extName, endpoint: extEndpoint, bearerToken: extToken, consent: extConsent }).status === "READY",
    dirty: hasSetupChanges(createdExternal ? undefined : extName, extEndpoint, extToken, extConsent),
    clear: () => { setExtName(""); setExtEndpoint(""); setExtToken(""); setExtConsent(false); },
  };
}

export function ExternalStep({ external: { available, name, setName, endpoint, setEndpoint, token, setToken, consent, toggleConsent, created, submit }, shell: { busy }, onKeep }: {
  external: ReturnType<typeof useExternal>;
  shell: BringShell;
  /** The companion stays, to be connected another time. */
  onKeep: () => void;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  return <>
    <GlassCard>
      <BringField label="家机名称" placeholder="请输入家机名称" value={name} onChangeText={setName} editable={!busy} maxLength={40} />
      <BringField label="完整接口地址（HTTPS）" placeholder="请输入完整 HTTPS 接口地址" value={endpoint} onChangeText={setEndpoint}
        editable={!busy} autoCapitalize="none" autoCorrect={false} />
      <Text style={s.hint}>填写可直接接收聊天请求的完整地址，包含接口路径。</Text>
      <BringField label="访问密钥（Bearer Token）" placeholder="选填" value={token} onChangeText={setToken}
        secureTextEntry editable={!busy} autoCapitalize="none" autoCorrect={false} autoComplete="off" />
    </GlassCard>
    <View style={{ borderRadius: 14, backgroundColor: ui.accentWash, paddingHorizontal: 14, paddingVertical: 11 }}>
      <Text style={{ fontSize: 13, color: ui.accentInk, lineHeight: 19 }}>
        连接成功后，聊天回复由你配置的外部服务提供；外部服务可能产生费用。
      </Text>
    </View>
    <Check label={connectionConsent.external} checked={consent}
      onPress={toggleConsent} disabled={busy} />
    {!available && <Text style={s.hint}>当前无法配置自建连接，请稍后重试。</Text>}
    <BringButton label={busy ? "正在测试…" : created ? "重试连接" : "保存家机并测试连接"}
      disabled={busy || !available || !name.trim() || !endpoint.trim() || !consent}
      onPress={submit} />
    {created && <Text style={s.hint}>「{created.displayName}」已保存，外部连接还未启用。</Text>}
    {created && (
      <BringButton label="保留家机，稍后再连接" secondary disabled={busy} onPress={onKeep} />
    )}
  </>;
}
