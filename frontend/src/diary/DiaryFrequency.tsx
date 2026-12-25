import { ElasticSwitch } from "../components/ElasticSwitch";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { CommunityButton, useCommunityStyles } from "../community/components";
import type { DiarySettings } from "../../../contracts/chat";
import type { DiaryClient } from "./client";

const diaryInterval: Record<Exclude<DiarySettings["frequency"], "OFF">, string> = {
  RARE: "72 小时",
  DAILY: "20 小时",
  OFTEN: "6 小时",
};
const usage = "写日记会使用当前连接的额度。平台托管使用平台额度或积分，自带 Key 使用服务商额度，自建家机使用你配置的服务。";

const options = [["OFF", "不写"], ["RARE", "偶尔"], ["DAILY", "每天"], ["OFTEN", "常写"]] as const;

export function DiaryFrequency({ client, companionId, evenings }: {
  client: DiaryClient; companionId: string;
  /** The server writes 偶尔 and 每天 in the evening (from 0.11.0; before, at any hour). */
  evenings: boolean;
}) {
  const s = useCommunityStyles();
  const [settings, setSettings] = useState<DiarySettings>();
  const [busy, setBusy] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const session = useRef(0);

  async function update(change?: Partial<Pick<DiarySettings, "frequency" | "autoWrite">>) {
    if (pending.current || (change && !settings)) return;
    const scope = session.current;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const latest = change && settings
        ? await client.saveSettings(companionId, { frequency: settings.frequency, revision: settings.revision, ...change })
        : await client.getSettings(companionId);
      if (scope === session.current) setSettings(latest);
    } catch (error) {
      if (scope !== session.current) return;
      if (error instanceof ApiProblemError && error.status === 409) {
        setSettings(undefined);
        setMessage("日记设置已在别处更新，请重新选择。");
        try {
          const latest = await client.getSettings(companionId);
          if (scope === session.current) setSettings(latest);
        } catch (readError) {
          if (scope === session.current) setMessage(safeClientMessage(readError).title);
        }
      } else {
        setMessage(safeClientMessage(error).title);
      }
    } finally {
      if (scope === session.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    void update();
    return () => {
      session.current++;
      pending.current = false;
    };
  }, [client, companionId]);

  const autoWriteSupported = typeof settings?.autoWrite === "boolean";
  const autoWriteEnabled = settings?.autoWrite === true;
  const noDiary = settings?.frequency === "OFF";
  const frequency = settings?.frequency;
  const description = frequency === "OFF" ? "当前已关闭日记写作。"
    : frequency && `距上篇至少 ${diaryInterval[frequency]}，有新内容时才可能写一篇。`;

  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>日记频率</Text>
    {!!description && <Text style={s.meta}>{description}</Text>}
    {message !== "" && <Text accessibilityLiveRegion="polite" style={s.meta}>{message}</Text>}
    {settings ? <>
      <View style={[s.row, { flexWrap: "wrap" }]}>
        {options.map(([value, label]) => <CommunityButton key={value} label={label}
          selected={settings.frequency === value} disabled={busy || confirming || settings.frequency === value}
          onPress={() => void update({ frequency: value })} />)}
      </View>
      {!noDiary && <>
        <Text style={s.meta}>{!autoWriteEnabled ? "打开日记本时才会检查。"
          : frequency === "OFTEN" || !evenings ? "打开日记本时会检查，后台也会检查。" : "打开日记本时会检查；不打开的话，会在晚上 9 点以后写。"}</Text>
        {!confirming && <Text style={s.meta}>{usage}</Text>}
      </>}
      {autoWriteSupported && <>
        <View style={[s.row, { justifyContent: "space-between", alignItems: "center" }]}>
          <Text style={s.author}>不打开也写日记</Text>
          <ElasticSwitch accessibilityLabel="不打开也写日记" value={autoWriteEnabled}
            disabled={busy || confirming || (noDiary && !autoWriteEnabled)}
            onValueChange={value => {
              if (value) setConfirming(true);
              else void update({ autoWrite: false });
            }} />
        </View>
        {confirming && <>
          <Text style={s.body}>{usage}</Text>
          <View style={s.row}>
            <CommunityButton label="取消" onPress={() => setConfirming(false)} />
            <CommunityButton label="确认开启" primary onPress={() => {
              setConfirming(false);
              void update({ autoWrite: true });
            }} />
          </View>
        </>}
      </>}
    </> : busy ? <DewdropLoader size="sm" accessibilityLabel="正在读取日记设置" />
      : <CommunityButton label="重新加载" onPress={() => void update()} />}
  </View>;
}
