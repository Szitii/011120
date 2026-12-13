import { useEffect, useRef, useState } from "react";
import { Text, View, type LayoutRectangle } from "react-native";
import type { HomeChange, HomeChanges, HomeWeek } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { useCommunityStyles } from "../community/components";
import { useAppIsActive } from "../state/useAppIsActive";
import { recapIsVisible, hasWeekActivity, homeChangeLabel, weekMetrics } from "./recap";

export function HomeRecap({ changes, client, id, active, inHomeStack, viewport, onChange, onWeek }: {
  changes?: HomeChanges; client: ChatClient; id: string; active: boolean; inHomeStack: boolean; viewport: { offset: number; height: number };
  onChange: (item: HomeChange) => void; onWeek: (week: HomeWeek) => void;
}) {
  const [box, setBox] = useState<LayoutRectangle>();
  const visible = box && recapIsVisible(box.y, box.height, viewport.offset, viewport.height);
  const foreground = useAppIsActive();
  const [week, setWeek] = useState<HomeWeek>();
  const [weekState, setWeekState] = useState<"loading" | "failed" | "ready">("loading");
  const [attempt, retry] = useState(0);
  const attempted = useRef<string | null>(null);

  useEffect(() => {
    if (inHomeStack && foreground) return;
    setWeek(undefined);
  }, [foreground, inHomeStack]);

  useEffect(() => {
    if (!active || !foreground || !changes?.weeklyDue || !client.homeWeek) return;
    let current = true;
    setWeekState("loading");
    void client.homeWeek(id).then(summary => {
      if (!current) return;
      setWeek(hasWeekActivity(summary) ? summary : undefined);
      setWeekState("ready");
    }).catch(() => { if (current) setWeekState("failed"); });
    return () => { current = false; };
  }, [active, changes?.weeklyDue, client, foreground, id, attempt]);

  const items = (changes?.items ?? []).filter(homeChangeLabel);
  const since = changes?.since;
  useEffect(() => {
    if (!active || !foreground || !visible || !since || !items.length || attempted.current === since || !client.markHomeChangesSeen) return;
    const mark = client.markHomeChangesSeen;
    const frame = requestAnimationFrame(() => {
      attempted.current = since;
      void mark(id).catch(() => { if (attempted.current === since) attempted.current = null; });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, client, foreground, id, items.length, since, visible]);

  if (!items.length && !week && !changes?.weeklyDue) return null;
  return <View onLayout={event => setBox(event.nativeEvent.layout)}>
    <GlassSettingsGroup>
      {items.map(item => <GlassSettingsRow kind="link" key={item.kind} label={homeChangeLabel(item)!} onPress={() => onChange(item)} />)}
      {changes?.weeklyDue && !week && (weekState === "failed"
        ? <GlassSettingsRow kind="action" label="小结读取失败，点此重试" onPress={() => retry(n => n + 1)} />
        : <GlassSettingsRow kind="content" label={weekState === "loading" ? "正在读取上周小结…" : "上周没有新记录"} />)}
      {week && <GlassSettingsRow kind="link" label="查看上周小结" onPress={() => onWeek(week)} />}
    </GlassSettingsGroup>
  </View>;
}

export function HomeWeekDetail({ week }: { week: HomeWeek }) {
  const s = useCommunityStyles();
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>每周小结</Text>
    <Text style={s.meta}>{week.from} – {week.to}</Text>
    {!!week.diaryOpening && <Text selectable style={s.body}>{week.diaryOpening}</Text>}
    {week.togetherDays !== null && <Text style={s.body}>相伴第 {week.togetherDays} 天</Text>}
    {weekMetrics(week).filter(([, count]) => count > 0).map(([label, count]) =>
      <Text key={label} style={s.meta}>{label} · {count}</Text>)}
  </View>;
}
