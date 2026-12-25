import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState, type RefObject } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { CompanionConnection } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { CommunityButton } from "../community/components";
import type { OwnerCompanionSummary } from "../contracts";
import { Check } from "../onboarding/BringControls";
import { connectionConsent, connectionMessage, providerPresets, type ProviderId } from "../onboarding/connection-client";
import { ConnectionForm } from "../onboarding/ConnectionForm";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { ChatClient } from "./client";

type ReusableSource = { companion: OwnerCompanionSummary; connection: CompanionConnection };

function reusableLabel(conn: CompanionConnection): string {
  if (conn.kind === "EXTERNAL") return conn.name ? `自建家机 · ${conn.name}` : "自建家机";
  const preset = conn.provider && conn.provider in providerPresets
    ? providerPresets[conn.provider as Exclude<ProviderId, "custom">].label
    : conn.provider ?? "自定义模型";
  return conn.keyHint ? `${preset} · ••••${conn.keyHint}` : preset;
}

export function ConnectionSettings({
  client,
  companionId,
  companions = [],
  mode,
  onModeChange,
  enabled,
  featureLoadNotice,
  retryFeatures,
  onAvailabilityChanged,
  onConnectionChange,
  exitRequest,
  companionName,
  onSaved,
}: {
  client: ChatClient;
  companionId: string;
  companions?: OwnerCompanionSummary[];
  mode?: "key" | "external";
  onModeChange: (next?: "key" | "external") => void;
  enabled: boolean;
  featureLoadNotice?: string;
  retryFeatures?: () => void;
  onAvailabilityChanged: () => void;
  onConnectionChange?: (connection?: CompanionConnection) => void;
  exitRequest?: RefObject<(() => void) | null>;
  companionName?: string;
  onSaved?: () => void;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTargetId, setCopyTargetId] = useState<string>();
  const [copyConsent, setCopyConsent] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const [reusable, setReusable] = useState<ReusableSource[]>([]);
  const [connection, setConnection] = useState<CompanionConnection>();
  const [loading, setLoading] = useState(Boolean(client.getConnection));
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  const request = useRef(0);
  const onConnChangeRef = useRef(onConnectionChange);
  onConnChangeRef.current = onConnectionChange;

  useEffect(() => { if (mode) setCopyOpen(false); }, [mode]);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    const version = ++request.current;
    const getConn = client.getConnection;
    if (getConn) {
      setLoading(true);
      void getConn(companionId).then(value => {
        if (!active || version !== request.current) return;
        setConnection(value);
        onConnChangeRef.current?.(value);
        setLoadError(false);
      }).catch(error => {
        if (!active || version !== request.current) return;
        setLoadError(true);
        setNotice(safeClientMessage(error).title);
      }).finally(() => {
        if (active) setLoading(false);
      });
      void Promise.allSettled(companions.filter(item => item.companionId !== companionId)
        .map(async item => ({ companion: item, connection: await getConn(item.companionId) })))
        .then(results => {
          if (active) setReusable(results.flatMap(result => result.status === "fulfilled" && result.value.connection.kind !== "PLATFORM" ? [result.value] : []));
        });
    }
    return () => { active = false; mounted.current = false; };
  }, [client, companionId, companions]);

  async function revoke() {
    if (pending.current || !client.removeConnection) return;
    pending.current = true;
    request.current++;
    setRevoking(true);
    try {
      const value = await client.removeConnection(companionId);
      if (mounted.current) {
        setConnection(value);
        onConnChangeRef.current?.(value);
        setConfirm(false);
        setNotice("已恢复平台托管。");
        onSaved?.();
      }
    } catch (error) {
      if (mounted.current) { setConfirm(false); setNotice(safeClientMessage(error).title); }
    } finally {
      pending.current = false;
      if (mounted.current) setRevoking(false);
    }
  }

  if (!client.saveConnection) return null;
  const save = client.saveConnection;
  const kindLabel = loading && !connection
    ? "读取中…"
    : !connection && loadError
      ? "读取失败"
      : connection?.kind === "BYOK"
        ? "自带 API Key"
        : connection?.kind === "EXTERNAL"
          ? "外部 HTTPS"
          : connection?.kind === "PLATFORM" ? "平台托管" : "未读取到连接方式";

  const copySource = reusable.find(item => item.companion.companionId === copyTargetId);
  async function submitCopy() {
    if (pending.current || copyBusy || !copyTargetId || !copyConsent) return;
    if (!copySource) return;
    pending.current = true;
    setCopyBusy(true);
    setCopyNotice("");
    setNotice("");
    request.current++;
    try {
      const result = await save(companionId, { copyFrom: copyTargetId, consent: true });
      if (!mounted.current) return;
      if (result.result === "CONNECTED") {
        setConnection(result.connection);
        onConnChangeRef.current?.(result.connection);
        setCopyOpen(false);
        setCopyConsent(false);
        setNotice("已沿用连接并保存。");
        onSaved?.();
      } else {
        setCopyNotice(connectionMessage(result, copySource.connection.kind === "EXTERNAL" ? "external" : "key"));
      }
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof ApiProblemError && error.status === 501) onAvailabilityChanged();
      setCopyNotice(safeClientMessage(error).title);
    } finally {
      pending.current = false;
      if (mounted.current) setCopyBusy(false);
    }
  }

  return <>
      {companionName && <Text style={{ color: ui.muted }}>配置对象 · {companionName}</Text>}
      {!mode && (loading ? <DewdropLoader size="sm" accessibilityLabel="正在读取连接方式" />
        : <GlassSettingsGroup><GlassSettingsRow kind="content" label="当前连接" detail={`${kindLabel}${connection?.keyHint ? ` · ••••${connection.keyHint}` : ""}`}
          subtitle={connection?.kind === "BYOK" && connection.model ? `模型 ${connection.model}` : undefined} /></GlassSettingsGroup>)}
      {!!notice && <Text accessibilityRole="alert" style={s.notice}>{notice}</Text>}

      {mode ? (
        <View style={s.bodyWrap}>
          <ConnectionForm
            key={mode}
            kind={mode}
            exitRequest={exitRequest} canSubmit={enabled} unavailableMessage={featureLoadNotice}
            onClose={() => onModeChange(undefined)}
            submitConnection={async input => {
              request.current++;
              setNotice("");
              try {
                const result = await save(companionId, input);
                if (mounted.current) {
                  setConnection(result.connection);
                  onConnChangeRef.current?.(result.connection);
                  if (result.result === "CONNECTED") {
                    onModeChange(undefined);
                    setNotice("已连接并保存。");
                    onSaved?.();
                  }
                }
                return result;
              } catch (error) {
                if (error instanceof ApiProblemError && error.status === 501) onAvailabilityChanged();
                throw error;
              }
            }}
          />
        </View>
      ) : (
        <View style={s.bodyWrap}>
          {enabled ? (
            <GlassSettingsGroup>
              <GlassSettingsRow kind="link" label="配置自带 API Key" disabled={revoking || copyBusy} onPress={() => onModeChange("key")} />
              <GlassSettingsRow kind="link" label="配置外部 HTTPS 服务" disabled={revoking || copyBusy} onPress={() => onModeChange("external")} />
              {reusable.length > 0 && (
                <>
                  <Pressable
                    style={s.optionRow}
                    disabled={revoking || copyBusy}
                    onPress={() => {
                      setCopyOpen(prev => !prev);
                      setCopyNotice("");
                      if (!copyTargetId && reusable[0]) setCopyTargetId(reusable[0].companion.companionId);
                    }}
                  >
                    <Text style={s.optionLabel}>和另一个家机用同一个连接</Text>
                    <Ionicons name="chevron-forward" size={16} color={ui.muted} />
                  </Pressable>
                  {copyOpen && (
                    <View style={s.copyPanel}>
                      <Text style={s.mutedText}>选择一个已配置连接的家机（服务端直接复制配置，无需重填密钥）：</Text>
                      {reusable.map(({ companion, connection: src }) => {
                        const selected = copyTargetId === companion.companionId;
                        return (
                          <Pressable
                            key={companion.companionId}
                            accessibilityRole="button"
                            disabled={copyBusy}
                            onPress={() => { setCopyTargetId(companion.companionId); setCopyConsent(false); setCopyNotice(""); }}
                            style={[s.copyItem, selected && s.copyItemSelected]}
                          >
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={s.optionLabel}>{companion.displayName}</Text>
                              <Text style={s.mutedText}>{reusableLabel(src)}</Text>
                            </View>
                            {selected && <Ionicons name="checkmark-circle" size={18} color={ui.accent} />}
                          </Pressable>
                        );
                      })}
                      <Check
                        checked={copyConsent}
                        onPress={() => setCopyConsent(prev => !prev)}
                        label={connectionConsent[copySource?.connection.kind === "EXTERNAL" ? "external" : "key"]}
                      />
                      {!!copyNotice && <Text accessibilityRole="alert" style={s.notice}>{copyNotice}</Text>}
                      <CommunityButton
                        primary
                        label={copyBusy ? "正在测试连接…" : "沿用并测试连接"}
                        disabled={copyBusy || !copyTargetId || !copyConsent}
                        onPress={() => void submitCopy()}
                      />
                    </View>
                  )}
                </>
              )}
            </GlassSettingsGroup>
          ) : <>
            <Text style={s.mutedText}>{featureLoadNotice ?? "连接自己的模型暂未开放。"}</Text>
            {retryFeatures && <CommunityButton label="重试读取功能状态" onPress={retryFeatures} />}
          </>}

          {connection && connection.kind !== "PLATFORM" &&
            <CommunityButton label="恢复平台托管" disabled={revoking} onPress={() => setConfirm(true)} />}
        </View>
      )}
      <GlassConfirmSheet visible={confirm} title="恢复平台托管？" message="当前配置的外部连接将从这位家机移除。"
        danger confirmLabel="恢复平台托管" busy={revoking} onClose={() => setConfirm(false)} onConfirm={() => void revoke()} />
    </>;

}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  notice: { fontSize: 13, color: ui.accentInk },
  bodyWrap: { gap: 10 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionLabel: { fontSize: 14, fontWeight: "600", color: ui.ink },
  mutedText: { fontSize: 13, color: ui.muted },
  copyPanel: {
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: ui.background[0],
  },
  copyItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  copyItemSelected: {
    backgroundColor: ui.accentWash,
  },
});
