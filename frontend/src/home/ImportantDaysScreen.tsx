import { CUSTOM_LIMIT, dayIssue, normalizeDay, offsetDay } from "./important-days";
import { WellTextInput } from "../components/NeumorphicWell";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionDays } from "../../../contracts/chat.ts";
import { safeClientMessage } from "../adapters/real-api";
import { makeIdempotencyKey, type ChatClient } from "../chat/client";
import { CommunityButton as Button, useCommunityStyles } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { GlassPopover } from "../components/GlassPopover";
import { PressableScale } from "../components/PressableScale";
import { SubPageHeader } from "../components/SubPageHeader";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { AnniversaryPill } from "./AnniversaryPill";
import type { HomeScope } from "./keys";

const FIRSTS: Record<string, string> = {
  FIRST_MESSAGE: "第一次私聊",
  FIRST_ACTION: "第一次小家互动",
  FIRST_VOICE: "第一次语音",
  FIRST_DIARY: "第一篇日记",
  FIRST_POST: "第一条社区动态",
};

const DAY_PRESETS = ["纪念日", "生日", "旅行"] as const;

type Form = { kind: "add" | "marry" | "divorce" } | { kind: "delete"; id: string };

function dayStatus(dateStr: string, todayStr?: string): { label: string; upcoming: boolean } | undefined {
  if (!todayStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{4}-\d{2}-\d{2}$/.test(todayStr)) return undefined;
  const diffDays = Math.round((Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${todayStr}T00:00:00Z`)) / 86_400_000);
  if (diffDays === 0) return { label: "就在今天", upcoming: true };
  if (diffDays > 0) return { label: `还有 ${diffDays} 天`, upcoming: true };
  return { label: `已过 ${Math.abs(diffDays)} 天`, upcoming: false };
}

export function ImportantDaysScreen({ client, scope, onBack }: { client: ChatClient; scope: HomeScope; onBack?: () => void }) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui, typography } = useSkin();
  const [data, setData] = useState<CompanionDays>();
  const [loadError, setLoadError] = useState("");
  const [revision, reload] = useState(0);
  const [form, setForm] = useState<Form>();
  const [menuItemId, setMenuItemId] = useState<string>();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  const command = useRef<string>(undefined);
  const id = scope.companionId;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    setLoadError("");
    void client.companionDays?.(id).then(value => { if (current) setData(value); })
      .catch(problem => { if (current) setLoadError(safeClientMessage(problem).title); });
    return () => { current = false; };
  }, [client, id, revision]);

  function open(next: Form) {
    setTitle("");
    setDate(data?.today ?? "");
    setError("");
    command.current = undefined;
    setForm(next);
  }

  const married = data?.items.some(item => item.kind === "MARRIED" && !item.endedOn);
  const customCount = data?.items.filter(item => item.kind === "CUSTOM").length ?? 0;
  const issue = data && (form?.kind === "add" || form?.kind === "marry")
    ? dayIssue(form.kind, date, data.today, customCount) : "";
  const blocked = !!issue || (form?.kind === "add" && !title.trim());

  function changeDate(value: string) {
    command.current = undefined;
    setError("");
    setDate(normalizeDay(value));
  }

  const canCreateAny = !!data && !loadError && !!(client.addCompanionDay || (!married && client.marry));

  const countdownRows = useMemo(() => {
    if (!data) return [];
    const customAndMarriage = data.items.map(item => ({
      key: `item:${item.id}`,
      id: item.id,
      title: item.title ?? (item.kind === "MARRIED" ? "结婚纪念日" : "重要日子"),
      date: item.date,
      endedOn: item.endedOn,
      canEnd: item.kind === "MARRIED" && !item.endedOn && !!client.divorce,
      deletable: item.kind === "CUSTOM" && Boolean(client.deleteCompanionDay),
      status: dayStatus(item.date, data.today),
      icon: (item.kind === "MARRIED" ? "heart-outline" : "calendar-outline") as keyof typeof Ionicons.glyphMap,
    }));
    const firstRows = data.firsts.map(item => ({
      key: `first:${item.kind}`,
      id: item.kind,
      title: FIRSTS[item.kind] ?? "第一次",
      date: item.date,
      endedOn: undefined,
      canEnd: false,
      deletable: false,
      status: dayStatus(item.date, data.today),
      icon: "flag-outline" as keyof typeof Ionicons.glyphMap,
    }));
    return [...customAndMarriage, ...firstRows];
  }, [data, client.deleteCompanionDay, client.divorce]);

  async function save() {
    if (!data || !form || blocked || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      switch (form.kind) {
        case "add":
          command.current ??= makeIdempotencyKey("day");
          await client.addCompanionDay?.(id, { title: title.trim(), date }, command.current);
          break;
        case "marry": await client.marry?.(id, { date }); break;
        case "divorce": await client.divorce?.(id); break;
        case "delete": await client.deleteCompanionDay?.(id, form.id); break;
      }
      if (!alive.current) return;
      setForm(undefined);
      reload(value => value + 1);
    } catch (problem) {
      if (alive.current) setError(safeClientMessage(problem).title);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return <>
    <ScrollView style={s.page} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
      <SubPageHeader
        title="纪念日"
        onBack={onBack}
        right={canCreateAny ? (
          <PressableScale
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel="新增纪念日"
            onPress={() => open({ kind: client.addCompanionDay ? "add" : "marry" })}
            style={styles.addBtn}
            contentStyle={styles.addBtnInner}
          >
            <Ionicons name="add" size={16} color={ui.primaryInk} />
            <Text style={[styles.addBtnText, { color: ui.primaryInk }]}>新增</Text>
          </PressableScale>
        ) : undefined}
      />

      <View style={styles.body}>
        <AnniversaryPill
          client={client}
          scope={scope}
          active
          renderTrigger={({ onPress, disabled, accessibilityLabel, days, startDate, ready }) => (
            <PressableScale
              variant="card"
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              disabled={disabled}
              onPress={onPress}
              contentStyle={styles.heroCard}
            >
              <View style={styles.heroHeaderRow}>
                <Text style={styles.heroTitle}>我们的纪念日</Text>
                <Ionicons name="chevron-forward" size={15} color={ui.muted} />
              </View>
              {days !== undefined && startDate ? (
                <>
                  <View style={styles.heroCountRow}>
                    <Text style={styles.heroLead}>已经在一起</Text>
                    <Text style={[styles.heroNumber, { color: ui.accent }]}>{days}</Text>
                    <Text style={styles.heroUnit}>天</Text>
                  </View>
                  <Text style={[typography.diaryDate, styles.heroDate]}>始于 {startDate}</Text>
                </>
              ) : (
                <Text style={s.meta}>
                  {ready ? "轻触卡片设置你们开始的那一天，自动记录相伴天数。" : "正在同步主纪念日…"}
                </Text>
              )}
            </PressableScale>
          )}
        />

        {loadError ? (
          <View style={s.card}>
            <Text accessibilityRole="alert" style={s.error}>{loadError}</Text>
            <Button label="重试" onPress={() => reload(value => value + 1)} />
          </View>
        ) : !data ? (
          <Text style={s.meta}>正在读取纪念日…</Text>
        ) : countdownRows.length === 0 ? (
          <View style={s.card}>
            <Text style={s.meta}>{canCreateAny ? "点右上角「新增」记录重要日子。" : "还没有其他纪念日。"}</Text>
          </View>
        ) : (
          <View style={styles.list}>
            {countdownRows.map(row => (
              <View key={row.key} style={[s.card, styles.milestoneCard]}>
                <View style={styles.milestoneLeft}>
                  <View style={[styles.iconWell, { backgroundColor: ui.accentWash }]}>
                    <Ionicons name={row.icon} size={17} color={ui.accentInk} />
                  </View>
                  <View style={styles.milestoneText}>
                    <Text style={s.author}>{row.title}</Text>
                    <Text style={[typography.diaryDate, styles.milestoneDate]}>{row.date}</Text>
                    {row.endedOn && <Text style={s.meta}>于 {row.endedOn} 结束</Text>}
                  </View>
                </View>
                <View style={styles.milestoneRight}>
                  {row.status && (
                    <Text
                      style={[
                        styles.daysBadge,
                        row.status.upcoming
                          ? { color: ui.primaryInk, backgroundColor: ui.primaryFill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.primaryBorder }
                          : { color: ui.accentInk, backgroundColor: ui.accentWash },
                      ]}
                    >
                      {row.status.label}
                    </Text>
                  )}
                  {(row.deletable || row.canEnd) && (
                    <>
                      <PressableScale
                        haptic="selection"
                        accessibilityRole="button"
                        accessibilityLabel={row.title + "的更多操作"}
                        onPress={() => setMenuItemId(row.id)}
                        style={styles.moreBtn}
                        contentStyle={styles.moreBtnInner}
                      >
                        <Ionicons name="ellipsis-horizontal" size={16} color={ui.muted} />
                      </PressableScale>
                      <GlassPopover
                        visible={menuItemId === row.id}
                        onClose={() => setMenuItemId(undefined)}
                        items={[{
                          key: row.canEnd ? "divorce" : "delete",
                          label: row.canEnd ? "解除婚姻" : "删除日子",
                          icon: row.canEnd ? "heart-dislike-outline" : "trash-outline",
                          destructive: true,
                          onPress: () => open(row.canEnd ? { kind: "divorce" } : { kind: "delete", id: row.id }),
                        }]}
                      />
                    </>
                  )}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </ScrollView>

    <BottomSheet
      visible={!!form}
      title={form?.kind === "divorce" ? "解除婚姻" : form?.kind === "marry" ? "登记结婚" : form?.kind === "delete" ? "删除重要日子" : "新增倒数日"}
      actions={
        <Button
          primary
          label={busy ? "正在保存…" : form?.kind === "divorce" ? "确认解除" : form?.kind === "marry" ? "确认结婚" : form?.kind === "delete" ? "确认删除" : "保存"}
          disabled={busy || blocked}
          onPress={() => void save()}
        />
      }
      avoidKeyboard
      onClose={() => { if (!pending.current) setForm(undefined); }}
    >
      <View style={styles.sheetCard}>
        {(client.addCompanionDay && !married && client.marry && (form?.kind === "add" || form?.kind === "marry")) && (
          <View style={styles.formTabs}>
            {(["add", "marry"] as const).map(kind => (
              <PressableScale key={kind} accessibilityRole="tab" accessibilityState={{ selected: form.kind === kind }}
                haptic={kind === form.kind ? "none" : "selection"} disabled={busy}
                onPress={() => { if (kind !== form.kind) { setError(""); setForm({ kind }); } }}
                style={[styles.formTab, form.kind === kind && styles.formTabActive]}
                contentStyle={styles.formTabInner}
              >
                <Text style={[styles.formTabText, form.kind === kind && styles.formTabTextActive]}>
                  {kind === "add" ? "重要日子" : "登记结婚"}
                </Text>
              </PressableScale>
            ))}
          </View>
        )}
        {form?.kind === "add" && (
          <View style={styles.presetRow}>
            {DAY_PRESETS.map(preset => (
              <PressableScale
                key={preset}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ selected: title === preset }}
                haptic="selection"
                onPress={() => { command.current = undefined; setError(""); setTitle(preset); }}
                style={[styles.presetChip, title === preset && styles.presetChipActive]}
                contentStyle={styles.presetChipInner}
              >
                <Text style={[styles.presetText, title === preset && styles.presetTextActive]}>{preset}</Text>
              </PressableScale>
            ))}
          </View>
        )}
        {form?.kind === "divorce" && <Text style={s.body}>确认后立即生效，历史记录会保留。</Text>}
        {form?.kind === "delete" && <Text style={s.body}>确认删除这个日子？</Text>}
        {form?.kind === "add" && (
          <WellTextInput
            accessibilityLabel="日子名称"
            placeholder="日子名称（如：纪念日、生日、第一次看海）"
            placeholderTextColor={ui.placeholder}
            style={s.input}
            value={title}

            editable={!busy}
            onChangeText={value => { command.current = undefined; setError(""); setTitle(Array.from(value).slice(0, 20).join("")); }}
          />
        )}
        {data && (form?.kind === "add" || form?.kind === "marry") && (
          <>
            <WellTextInput
              accessibilityLabel="日期，输入八位年月日"
              placeholder="年月日，例如 20260228"
              placeholderTextColor={ui.placeholder}
              style={s.input}
              value={date}
              keyboardType="number-pad"
              selectTextOnFocus
              editable={!busy}
              onChangeText={changeDate}
            />
            <View style={styles.presetRow}>
              {["昨天", "今天", "明天"].map((label, index) => {
                const value = offsetDay(data.today, index - 1);
                if (form.kind === "marry" && value > data.today) return null;
                const selected = date === value;
                return (
                  <PressableScale key={label} disabled={busy} accessibilityRole="button"
                    accessibilityState={{ selected }} haptic={selected ? "none" : "selection"}
                    onPress={() => changeDate(value)}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                    contentStyle={styles.presetChipInner}>
                    <Text style={[styles.presetText, selected && styles.presetTextActive]}>{label}</Text>
                  </PressableScale>
                );
              })}
            </View>
            {!!issue ? <Text style={s.error}>{issue}</Text> : form.kind === "add" && (
              <Text style={styles.heroDate}>已记录 {customCount}/{CUSTOM_LIMIT} 个重要日子 · 名称最多 20 字</Text>
            )}
          </>
        )}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      </View>
    </BottomSheet>
  </>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  scrollContent: { paddingBottom: 48, gap: SPACING.gridGap },
  body: { paddingHorizontal: CHROME.screenInset, gap: SPACING.gridGap },
  addBtn: { borderRadius: RADIUS.chip, backgroundColor: ui.primaryFill, borderWidth: 1, borderColor: ui.primaryBorder, overflow: "hidden" },
  addBtnInner: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingHorizontal: 14 },
  addBtnText: { fontSize: 13, fontWeight: "700" },
  heroCard: {
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    padding: 20,
    gap: 8,
  },
  heroHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  heroTitle: { fontSize: 14, fontWeight: "600", color: ui.accentInk },
  heroCountRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 6, marginTop: 2 },
  heroLead: { fontSize: 15, fontWeight: "500", color: ui.ink },
  heroNumber: { fontSize: 38, fontWeight: "700", fontVariant: ["tabular-nums"], letterSpacing: -0.6 },
  heroUnit: { fontSize: 15, fontWeight: "700", color: ui.accentInk },
  heroDate: { color: ui.muted },
  list: { gap: SPACING.gridGap },
  milestoneCard: {
    flexWrap: "wrap",
    borderRadius: RADIUS.cardOuter,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    shadowOpacity: 0,
    elevation: 0,
  },
  milestoneLeft: { flexGrow: 1, flexBasis: 152, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  iconWell: { width: 36, height: 36, borderRadius: RADIUS.chip, alignItems: "center", justifyContent: "center" },
  milestoneText: { flex: 1, minWidth: 0, gap: 2 },
  milestoneDate: { color: ui.muted },
  milestoneRight: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 },
  daysBadge: {
    fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"],
    borderRadius: RADIUS.chip, paddingHorizontal: 10, paddingVertical: 5, overflow: "hidden",
  },
  moreBtn: { width: 44, height: 44, borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  moreBtnInner: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  sheetCard: { gap: 12, paddingBottom: 8 },
  formTabs: { flexDirection: "row", gap: 8 },
  formTab: { flex: 1, borderRadius: RADIUS.chip, backgroundColor: ui.accentWash },
  formTabActive: { backgroundColor: ui.primaryFill, borderWidth: 1, borderColor: ui.primaryBorder },
  formTabInner: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  formTabText: { fontSize: 13, fontWeight: "600", color: ui.accentInk },
  formTabTextActive: { color: ui.primaryInk, fontWeight: "700" },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  presetChip: { borderRadius: RADIUS.chip, backgroundColor: ui.accentWash },
  presetChipActive: { backgroundColor: ui.primaryFill, borderWidth: 1, borderColor: ui.primaryBorder },
  presetChipInner: { minHeight: 44, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  presetText: { fontSize: 12.5, fontWeight: "600", color: ui.accentInk },
  presetTextActive: { color: ui.primaryInk, fontWeight: "700" },
});
