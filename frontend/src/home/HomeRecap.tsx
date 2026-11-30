import { useEffect, useRef, useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import type { HomeChange, HomeChanges, HomeWeek } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { useAppIsActive } from "../state/useAppIsActive";
import { hasWeekActivity, homeChangeLabel, weekMetrics } from "./recap";

export function HomeRecap({ client, id, active, inHomeStack, visible, onLayout, onChange, onWeek }: {
  client: ChatClient; id: string; active: boolean; inHomeStack: boolean; visible: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
  onChange: (item: HomeChange) => void; onWeek: (week: HomeWeek) => void;
}) {
  const s = useCommunityStyles();
  const foreground = useAppIsActive();
  const [changes, setChanges] = useState<HomeChanges>();
  const [week, setWeek] = useState<HomeWeek>();
  const attempted = useRef<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (inHomeStack && foreground) return;
    loaded.current = false;
    setChanges(undefined);
    setWeek(undefined);
  }, [foreground, inHomeStack]);

  useEffect(() => {
    if (!active || !foreground || loaded.current || !client.homeChanges) return;
    let current = true;
    void client.homeChanges(id).then(async payload => {
      if (!current) return;
      setChanges(payload);
      const summary = payload.weeklyDue
        ? await client.homeWeek?.(id).catch(() => undefined)
        : undefined;
      if (!current) return;
      setWeek(summary && hasWeekActivity(summary) ? summary : undefined);
      loaded.current = !payload.weeklyDue || summary !== undefined;
    }).catch(() => undefined);
    return () => { current = false; };
  }, [active, client, foreground, id]);

  const items = (changes?.items ?? []).filter(homeChangeLabel).slice(0, 3);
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

  if (!items.length && !week) return null;
  return <>
    {!!items.length && <View style={s.card} onLayout={onLayout}>
      <Text accessibilityRole="header" style={s.author}>回来时的变化</Text>
      {items.map(item => <CommunityButton key={item.kind} label={homeChangeLabel(item)!} onPress={() => onChange(item)} />)}
    </View>}
    {week && <CommunityButton label="查看上周小结" onPress={() => onWeek(week)} />}
  </>;
}

export function HomeWeekDetail({ week }: { week: HomeWeek }) {
  const s = useCommunityStyles();
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>每周小结</Text>
    <Text style={s.meta}>{week.from} – {week.to}</Text>
    {weekMetrics(week).map(([label, count]) => <Text key={label} style={s.body}>{label} · {count}</Text>)}
    {week.togetherDays !== null && <Text style={s.body}>相伴第 {week.togetherDays} 天</Text>}
    {!!week.diaryOpening && <Text style={s.body}>{week.diaryOpening}</Text>}
  </View>;
}
