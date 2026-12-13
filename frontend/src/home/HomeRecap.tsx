import { useEffect, useRef, useState } from "react";
import { Text, View, type LayoutRectangle } from "react-native";
import type { HomeChange, HomeChanges, HomeWeek } from "../../../contracts/chat.ts";
import type { ChatClient } from "../chat/client";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { offsetDay } from "./important-days";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { useAppIsActive } from "../state/useAppIsActive";
import { recapIsVisible, hasWeekActivity, homeChangeLabel, weekMetrics } from "./recap";

export function HomeRecap({ changes, client, id, active, inHomeStack, viewport, onChange, onWeek }: {
  changes?: HomeChanges; client: ChatClient; id: string; active: boolean; inHomeStack: boolean; viewport: { offset: number; height: number };
  onChange: (item: HomeChange) => void; onWeek: () => void;
}) {
  const [box, setBox] = useState<LayoutRectangle>();
  const visible = box && recapIsVisible(box.y, box.height, viewport.offset, viewport.height);
  const foreground = useAppIsActive();
  const attempted = useRef<string | null>(null);
  const weekly = !!changes?.weeklyDue && !!client.homeWeek;

  const items = (changes?.items ?? []).filter(homeChangeLabel);
  const since = changes?.since;
  useEffect(() => {
    if (!active || !inHomeStack || !foreground || !visible || !since || (!items.length && !weekly) || attempted.current === since || !client.markHomeChangesSeen) return;
    const mark = client.markHomeChangesSeen;
    const frame = requestAnimationFrame(() => {
      attempted.current = since;
      void mark(id).catch(() => { if (attempted.current === since) attempted.current = null; });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, client, foreground, id, inHomeStack, items.length, since, visible, weekly]);

  if (!items.length && !weekly) return null;
  return <View onLayout={event => setBox(event.nativeEvent.layout)}>
    <GlassSettingsGroup>
      {items.map(item => <GlassSettingsRow kind="link" key={item.kind} label={homeChangeLabel(item)!} onPress={() => onChange(item)} />)}
      {weekly && <GlassSettingsRow kind="link" label="查看上周小结" onPress={onWeek} />}
    </GlassSettingsGroup>
  </View>;
}

type WeekLoad = { status: "loading" | "failed"; from?: string } | { status: "ready" };

export function HomeWeekDetail({ id, initial, read }: { id: string; initial?: HomeWeek; read: ChatClient["homeWeek"] }) {
  const s = useCommunityStyles();
  const [week, setWeek] = useState<HomeWeek | undefined>(initial);
  const [latest, setLatest] = useState(initial?.from ?? "");
  const [load, setLoad] = useState<WeekLoad>(initial ? { status: "ready" } : { status: "loading" });

  useEffect(() => {
    if (load.status !== "loading" || !read) return;
    let current = true;
    void read(id, load.from).then(result => {
      if (!current) return;
      if (!load.from) setLatest(result.from);
      setWeek(result);
      setLoad({ status: "ready" });
    }).catch(() => {
      if (current) setLoad({ status: "failed", from: load.from });
    });
    return () => { current = false; };
  }, [read, id, load]);

  const next = week && offsetDay(week.from, 7);
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.author}>每周小结</Text>
    {!read ? <Text style={s.meta}>暂时无法读取小结。</Text>
      : load.status === "loading" ? <Text style={s.meta}>正在读取{load.from ?? "上周"}的小结…</Text>
      : load.status === "failed" && <CommunityButton label="读取失败，点此重试"
          onPress={() => setLoad({ status: "loading", from: load.from })} />}
    {week && <>
      <Text style={s.meta}>{week.from} – {week.to}</Text>
      {!hasWeekActivity(week) && <Text style={s.body}>这一周没有新记录。</Text>}
      {!!week.diaryOpening && <Text selectable style={s.body}>{week.diaryOpening}</Text>}
      {week.togetherDays !== null && <Text style={s.body}>相伴第 {week.togetherDays} 天</Text>}
      {weekMetrics(week).filter(([, count]) => count > 0).map(([label, count]) =>
        <Text key={label} style={s.meta}>{label} · {count}</Text>)}
      {read && <View style={s.row}>
        <CommunityButton label="前一周" disabled={load.status === "loading"}
          onPress={() => setLoad({ status: "loading", from: offsetDay(week.from, -7) })} />
        {next && next <= latest && <CommunityButton label="后一周" disabled={load.status === "loading"}
          onPress={() => setLoad({ status: "loading", from: next })} />}
      </View>}
    </>}
  </View>;
}
