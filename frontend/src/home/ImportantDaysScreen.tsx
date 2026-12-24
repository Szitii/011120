import {
  applyDayChange,
  changeDay,
  CUSTOM_LIMIT,
  readHiddenFirsts,
  setFirstHidden,
  dayIssue,
  findNearestUpcomingKey,
  formatAnniversaryScale,
  formatDayDotDate,
  nextDayScale,
  normalizeDay,
  offsetDay,
  resolveDayAttribution,
  type DayAttribution,
  type DayScale,
} from "./important-days";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionDay, CompanionDays } from "../../../contracts/chat.ts";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { makeIdempotencyKey, type ChatClient } from "../chat/client";
import { CommunityButton as Button, useCommunityStyles } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";

import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { SubPageHeader } from "../components/SubPageHeader";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

import { AnniversaryPill } from "./AnniversaryPill";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { homeStorageKey, type HomeScope } from "./keys";

const FIRSTS: Record<string, string> = {
  FIRST_MESSAGE: "第一次私聊",
  FIRST_ACTION: "第一次小家互动",
  FIRST_VOICE: "第一次语音",
  FIRST_DIARY: "第一篇日记",
  FIRST_POST: "第一条社区动态",
};

type Form =
  | { kind: "first"; id: string; hidden: boolean }
  | { kind: "add" }
  | { kind: "edit"; id: string; original: string; editable: boolean }
  | { kind: "cleanup"; id: string }
  | { kind: "delete"; id: string; original: string; editable: boolean };

function dayStatus(dateStr: string, todayStr?: string): { label: string; diffDays: number } | undefined {
  if (!todayStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{4}-\d{2}-\d{2}$/.test(todayStr)) return undefined;
  const diffDays = Math.round((Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${todayStr}T00:00:00Z`)) / 86_400_000);
  if (diffDays === 0) return { label: "就在今天", diffDays };
  if (diffDays > 0) return { label: `${diffDays} 天后`, diffDays };
  return { label: `${Math.abs(diffDays)} 天前`, diffDays };
}

export function ImportantDaysScreen({ client, scope, onBack }: { client: ChatClient; scope: HomeScope; onBack?: () => void }) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui, typography } = useSkin();
  const [data, setData] = useState<CompanionDays>();
  const [loadError, setLoadError] = useState("");
  const [revision, reload] = useState(0);
  const [scale, setScale] = useState<DayScale>("days");
  const [form, setForm] = useState<Form>();
  const [datePickerExpanded, setDatePickerExpanded] = useState(false);

  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  const command = useRef<string>(undefined);
  const id = scope.companionId;
  const visibilityKey = homeStorageKey(scope, "days:hidden-firsts");
  const [hidden, setHidden] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [preferenceError, setPreferenceError] = useState(false);
  const [preferencesReady, setPreferencesReady] = useState(false);

  useEffect(() => {
    let current = true;
    setPreferencesReady(false);
    setPreferenceError(false);
    void AsyncStorage.getItem(visibilityKey).then(readHiddenFirsts).then(value => {
      if (current) setHidden(value);
    }).catch(() => {
      if (current) setPreferenceError(true);
    }).finally(() => {
      if (current) setPreferencesReady(true);
    });
    return () => { current = false; };
  }, [visibilityKey, revision]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    setLoadError("");
    void client.companionDays?.(id).then(value => { if (current) setData(value); })
      .catch(problem => {
        if (!current) return;
        if (problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status)) setData(undefined);
        setLoadError(safeClientMessage(problem).title);
      });
    return () => { current = false; };
  }, [client, id, revision]);

  function open(next: Form, initialTitle = "", initialDate?: string) {
    setTitle(initialTitle);
    setDate(initialDate ?? data?.today ?? "");
    setDatePickerExpanded(false);
    setError("");
    command.current = undefined;
    setForm(next);
  }

  const customCount = data?.items.filter(item => item.kind === "CUSTOM").length ?? 0;
  const writing = form?.kind === "add" || (form?.kind === "edit" && form.editable);
  const issue = data && writing
    ? dayIssue("add", date, data.today, form.kind === "edit" ? 0 : customCount)
    : "";
  const original = form?.kind === "edit" ? data?.items.find(item => item.id === form.id) : undefined;
  const unchanged = original && original.title === title.trim() && original.date === date;
  const blocked = !!issue || (writing && (!title.trim() || !!unchanged));

  function changeDate(value: string) {
    command.current = undefined;
    setError("");
    setDate(normalizeDay(value));
  }

  const canCreateAny = !!data && !loadError && !!client.addCompanionDay;

  const hiddenCount = data?.firsts.filter(item => hidden.includes(item.kind)).length ?? 0;
  const countdownRows = useMemo(() => {
    if (!data) return [];
    const customDays = data.items.filter(item => item.kind === "CUSTOM").map(item => ({
      key: `item:${item.id}`,
      first: false, hidden: false,
      id: item.id,
      title: item.title ?? "重要日子",
      date: item.date,

      deletable: item.kind === "CUSTOM" && Boolean(client.deleteCompanionDay),
      status: dayStatus(item.date, data.today),
      attribution: resolveDayAttribution(item as { createdBy?: DayAttribution }),
    }));
    const firstRows = data.firsts.map(item => ({
      key: `first:${item.kind}`,
      first: true, hidden: hidden.includes(item.kind),
      id: item.kind,
      title: FIRSTS[item.kind] ?? "第一次",
      date: item.date,

      deletable: false,
      status: dayStatus(item.date, data.today),
      attribution: resolveDayAttribution({}),
    }));
    return [...customDays, ...firstRows.filter(row => showHidden || !row.hidden)];
  }, [data, client.deleteCompanionDay, hidden, showHidden]);

  const nearestUpcomingKey = useMemo(
    () => findNearestUpcomingKey(countdownRows.map(r => ({ key: r.key, diffDays: r.status?.diffDays }))),
    [countdownRows],
  );

  async function save() {
    if (!data || !form || blocked || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    let saved: CompanionDay | undefined;
    try {
      switch (form.kind) {
        case "first": {
          if (!preferencesReady || preferenceError) return;
          const next = setFirstHidden(hidden, form.id, !form.hidden);
          await AsyncStorage.setItem(visibilityKey, JSON.stringify(next));
          if (!alive.current) return;
          setHidden(next);
          if (!form.hidden || !data.firsts.some(item => next.includes(item.kind))) setShowHidden(false);
          setForm(undefined);
          return;
        }
        case "add":
        case "edit": {
          if (form.kind === "edit" && form.editable) {
            const changed = await changeDay(client, id, form.id, { title: title.trim(), date });
            if (changed === "gone") {
              if (alive.current) setError("这个日子已经在别的设备上删除了。");
              reload(value => value + 1);
              return;
            }
            if (changed !== "unsupported") { saved = changed; break; }
            if (customCount >= CUSTOM_LIMIT) {
              if (alive.current) setError("已存满 20 个日子，服务器更新前，编辑需要一个空位。");
              return;
            }
          }
          if (!client.addCompanionDay || (form.kind === "edit" && (!form.editable || !client.deleteCompanionDay))) return;
          command.current ??= makeIdempotencyKey("day");
          saved = await client.addCompanionDay(id, { title: title.trim(), date }, command.current);
          if (form.kind === "edit" && saved.id !== form.id) {
            if (alive.current) {
              setData({ ...data, items: applyDayChange(data.items, undefined, saved) });
              setForm({ kind: "cleanup", id: form.id });
            }
            await client.deleteCompanionDay!(id, form.id);
          }
          break;
        }
        case "cleanup":
        case "delete":
          if (!client.deleteCompanionDay) return;
          await client.deleteCompanionDay(id, form.id);
          break;
      }
      if (!alive.current) return;
      setData({ ...data, items: applyDayChange(data.items, form.kind === "add" ? undefined : form.id, saved) });
      setForm(undefined);
      reload(value => value + 1);
    } catch (problem) {
      if (alive.current) setError(form.kind === "first" ? "未能保存显示偏好，请重试。" : safeClientMessage(problem).title);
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
            onPress={() => open({ kind: "add" })}
            style={styles.circleHeaderBtn}
            contentStyle={styles.circleHeaderBtnInner}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={22} style={StyleSheet.absoluteFill} />
            <Ionicons name="add" size={20} color={ui.ink} />
          </PressableScale>
        ) : undefined}
      />

      <View style={styles.body}>
        <AnniversaryPill
          client={client}
          scope={scope}
          active
          renderTrigger={({ onPress, disabled, accessibilityLabel, days, startDate, ready }) => {
            const heroDisplay = days !== undefined && startDate ? formatAnniversaryScale(days, startDate, scale) : undefined;
            return (
              <View style={styles.heroWrap}>
                {heroDisplay && startDate ? (
                  <>
                    <PressableScale
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityLabel={`已相伴 ${heroDisplay.primary} ${heroDisplay.unit}，编辑起始日`}
                      disabled={disabled}
                      onPress={onPress}
                      contentStyle={styles.heroScaleTap}
                    >
                      <View style={styles.heroNumberRow}>
                        <Text style={[styles.heroNumber, scale === "monthsDays" && styles.heroNumberCompact]}>
                          {heroDisplay.primary}
                        </Text>
                        <Text style={styles.heroUnit}>{heroDisplay.unit}</Text>
                      </View>
                      <Text style={[typography.diaryDate, styles.heroSubtitle]}>
                        {formatDayDotDate(startDate)} · 编辑起始日
                      </Text>
                    </PressableScale>
                    <PressableScale haptic="selection" accessibilityRole="button"
                      accessibilityLabel="切换相伴时间单位"
                      onPress={() => setScale(current => nextDayScale(current))}
                      contentStyle={styles.heroSubtitleTap}>
                      <Text style={styles.heroSubtitle}>切换时间单位</Text>
                    </PressableScale>
                  </>
                ) : (
                  <PressableScale
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel={accessibilityLabel}
                    disabled={disabled}
                    onPress={onPress}
                    contentStyle={styles.heroEmptyTap}
                  >
                    <Text style={styles.heroEmptyText}>
                      {ready ? "轻触设置起始纪念日" : "正在同步主纪念日…"}
                    </Text>
                  </PressableScale>
                )}
              </View>
            );
          }}
        />

        {preferenceError && <Button label="显示偏好读取失败，重试" onPress={() => reload(v => v + 1)} />}
        {hiddenCount > 0 && !loadError && (
          <Button label={showHidden ? "收起已隐藏的记录" : `查看已隐藏的记录（${hiddenCount}）`}
            onPress={() => setShowHidden(value => !value)} />
        )}
        {!!loadError && (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass blur={false} variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.emptyBox}>
              <Text accessibilityRole="alert" style={s.error}>{loadError}</Text>
              <Button label="重试" onPress={() => reload(value => value + 1)} />
            </View>
          </View>
        )}
        {!data && loadError ? null : !data || !preferencesReady ? (
          <View style={styles.centerLoader}>
            <DewdropLoader size="sm" accessibilityLabel="正在读取纪念日" />
          </View>
        ) : countdownRows.length === 0 ? (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass blur={false} variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.emptyBox}>
              <Text style={s.meta}>{canCreateAny ? "点击右上角 + 记录重要日子" : "暂无其他纪念日"}</Text>
            </View>
          </View>
        ) : (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass blur={false} variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            {countdownRows.map((row, index) => {
              const highlight = row.key === nearestUpcomingKey;
              const attr = row.attribution;
              const interactive = !loadError && (row.first ? !preferenceError : row.deletable);
              const editable = row.deletable && Boolean(client.addCompanionDay);
              return (
                <PressableScale
                  key={row.key}
                  haptic="selection"
                  disabled={!interactive}
                  accessibilityRole={interactive ? "button" : "text"}
                  accessibilityLabel={row.first ? `${row.title}，${row.date}，${row.hidden ? "已隐藏" : "自动记录"}` : row.deletable ? `编辑 ${row.title}` : `${row.title}，${row.date}`}
                  onPress={() => row.first
                    ? open({ kind: "first", id: row.id, hidden: row.hidden }, row.title, row.date)
                    : open({ kind: "edit", id: row.id, original: row.title, editable }, row.title, row.date)}
                  style={[
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
                  ]}
                  contentStyle={styles.listRow}
                >
                  <View style={styles.rowLeft}>
                    <Text style={styles.rowTitle} numberOfLines={2}>{row.title}</Text>
                    <View style={styles.rowMetaLine}>
                      <Text style={styles.rowDate}>{formatDayDotDate(row.date)}</Text>
                      {row.first && <Text style={styles.rowDate}>{row.hidden ? " · 已隐藏" : " · 自动记录"}</Text>}
                      {attr.kind === "COMPANION" ? (
                        <View style={styles.attrInline}>
                          <Text style={styles.rowDate}> · </Text>
                          <StableAvatar entityId={attr.id} name={attr.name ?? "家机"} role="companion" uri={attr.avatar} size={14} />
                          <Text style={styles.rowDate}> {attr.name}</Text>
                        </View>
                      ) : row.deletable && (
                        <Text style={styles.rowDate}> · 你</Text>
                      )}

                    </View>
                  </View>

                  <View style={styles.rowRight}>
                    {row.status && (
                      <Text style={[styles.rowCountdown, highlight && { color: ui.accent, fontWeight: "600" }]}>
                        {row.status.label}
                      </Text>
                    )}
                    {interactive && <Ionicons name="chevron-forward" size={14} color={ui.muted} />}
                  </View>
                </PressableScale>
              );
            })}
          </View>
        )}

      </View>
    </ScrollView>

    <BottomSheet
      glass
      visible={!!form}
      title={form?.kind === "first" ? title : form?.kind === "edit" ? "编辑纪念日" : form?.kind === "cleanup" ? "新记录已保存" : form?.kind === "delete" ? "删除重要日子" : "新增"}
      actions={
        <View style={styles.sheetFooterActions}>
          {form?.kind === "first" && <Button label={form.hidden ? "恢复显示" : "在这台设备上隐藏"}
            disabled={busy || !preferencesReady || preferenceError} onPress={() => void save()} />}
          {(form?.kind === "add" || (form?.kind === "edit" && form.editable) || form?.kind === "cleanup" || form?.kind === "delete") && (
            <Button
              primary
              label={busy ? "正在保存…" : form?.kind === "cleanup" ? "重试清理旧记录" : form?.kind === "delete" ? "确认删除" : "保存"}
              disabled={busy || blocked}
              onPress={() => void save()}
            />
          )}
          {form?.kind === "delete" && (
            <Button label="取消" disabled={busy} onPress={() => {
              if (pending.current) return;
              setError("");
              setForm({ ...form, kind: "edit" });
            }} />
          )}
          {form?.kind === "edit" && (
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                if (pending.current) return;
                setError("");
                setForm({ ...form, kind: "delete" });
              }}
              contentStyle={styles.sheetDeleteTextBtn}
            >
              <Text style={[styles.sheetDeleteText, { color: ui.danger }]}>
                删除
              </Text>
            </PressableScale>
          )}
        </View>
      }
      avoidKeyboard
      onClose={() => {
        if (pending.current) return;
        if (form?.kind === "cleanup") reload(value => value + 1);
        setForm(undefined);
      }}
    >
      <View style={styles.sheetCard}>

        {form?.kind === "first" && <>
          <Text style={s.body}>{formatDayDotDate(date)}</Text>
          <Text style={s.meta}>根据历史记录自动生成，日期无法修改。隐藏后可以在纪念日列表中恢复。</Text>
        </>}
        {form?.kind === "cleanup" && <Text style={s.body}>{busy ? "正在清理旧记录…" : "旧记录未能确认删除。可以重试，或关闭后检查列表。"}</Text>}
        {form?.kind === "delete" && <Text style={s.body}>确认删除「{form.original}」？</Text>}
        {(form?.kind === "add" || form?.kind === "edit") && data && (
          <View style={styles.sheetFormGroup}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.cardInner} style={StyleSheet.absoluteFill} />
            <View style={styles.sheetFieldRow}>
              <Text style={styles.sheetFieldLabel}>名称</Text>
              <TextInput
                accessibilityLabel="日子名称"
                placeholder="例如：第一次看海"
                placeholderTextColor={ui.placeholder}
                style={styles.sheetFieldInput}
                value={title}
                editable={!busy && (form.kind === "add" || form.editable)}
                onChangeText={value => { command.current = undefined; setError(""); setTitle(Array.from(value).slice(0, 20).join("")); }}
              />
              <Text style={styles.charCount}>{Array.from(title).length}/20</Text>
            </View>
            <View style={[styles.sheetDateHeader, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line }]}>
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ expanded: datePickerExpanded }}
                disabled={busy || (form.kind === "edit" && !form.editable)}
                onPress={() => setDatePickerExpanded(v => !v)}
                style={styles.sheetDateTrigger}
                contentStyle={styles.sheetDateTriggerInner}
              >
                <Text style={styles.sheetFieldLabel}>日期</Text>
                <View style={styles.sheetDateRight}>
                  <Text style={styles.sheetDateValue}>{formatDayDotDate(date || data.today)}</Text>
                  {(form.kind === "add" || form.editable) && (
                    <Ionicons name={datePickerExpanded ? "chevron-up" : "chevron-down"} size={15} color={ui.muted} />
                  )}
                </View>
              </PressableScale>
              {datePickerExpanded && (form.kind === "add" || form.editable) && (
                <View style={styles.sheetDateExpanded}>
                  <TextInput
                    accessibilityLabel="日期，输入八位年月日"
                    placeholder="20260807"
                    placeholderTextColor={ui.placeholder}
                    style={[styles.sheetDateInput, { borderColor: ui.line, color: ui.ink }]}
                    value={date}
                    keyboardType="number-pad"
                    selectTextOnFocus
                    editable={!busy}
                    onChangeText={changeDate}
                  />
                  <View style={styles.quickDateRow}>
                    {["昨天", "今天", "明天"].map((label, index) => {
                      const value = offsetDay(data.today, index - 1);
                      const selected = date === value;
                      return (
                        <PressableScale
                          key={label}
                          disabled={busy}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          haptic={selected ? "none" : "selection"}
                          onPress={() => changeDate(value)}
                          style={[styles.quickChip, selected && { backgroundColor: ui.accentWash, borderColor: ui.accent }]}
                          contentStyle={styles.quickChipInner}
                        >
                          <Text style={[styles.quickChipText, selected && { color: ui.accent, fontWeight: "600" }]}>{label}</Text>
                        </PressableScale>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>
          </View>
        )}
        {form?.kind === "edit" && !form.editable && (
          <Text style={styles.rowDate}>当前仅支持删除。</Text>
        )}
        {!!issue && <Text style={s.error}>{issue}</Text>}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      </View>
    </BottomSheet>

  </>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  scrollContent: { paddingBottom: 48, gap: SPACING.gridGap },
  body: { paddingHorizontal: CHROME.screenInset, gap: 18 },
  circleHeaderBtn: { width: 44, height: 44, borderRadius: 22, overflow: "hidden" },
  circleHeaderBtnInner: { flex: 1, alignItems: "center", justifyContent: "center" },
  heroWrap: {
    paddingVertical: 28,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  heroScaleTap: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  heroNumberRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 6,
  },
  heroNumber: {
    fontSize: 56,
    fontWeight: "200",
    color: ui.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -1.5,
  },
  heroNumberCompact: {
    fontSize: 40,
  },
  heroUnit: {
    fontSize: 16,
    fontWeight: "500",
    color: ui.muted,
  },
  heroSubtitleTap: {
    minHeight: 44, justifyContent: "center",
    paddingVertical: 4,
    paddingHorizontal: 12,
  },
  heroSubtitle: {
    fontSize: 13,
    color: ui.muted,
    fontVariant: ["tabular-nums"],
    letterSpacing: 0.4,
  },
  heroEmptyTap: {
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  heroEmptyText: {
    fontSize: 14,
    color: ui.accent,
    fontWeight: "500",
  },
  centerLoader: {
    paddingVertical: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  glassGroup: {
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  emptyBox: {
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  rowLeft: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: ui.ink,
  },
  rowMetaLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  rowDate: {
    fontSize: 12,
    fontWeight: "400",
    lineHeight: 16,
    color: ui.muted,
    fontVariant: ["tabular-nums"],
  },
  attrInline: {
    flexDirection: "row",
    alignItems: "center",
  },
  rowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  rowCountdown: {
    fontSize: 13,
    color: ui.muted,
    fontVariant: ["tabular-nums"],
  },
  sheetFooterActions: {
    gap: 6,
  },
  sheetDeleteTextBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetDeleteText: {
    fontSize: 14,
    fontWeight: "500",
  },
  sheetCard: { gap: 12, paddingBottom: 8 },
  sheetFormGroup: {
    borderRadius: RADIUS.cardInner,
    overflow: "hidden",
  },
  sheetFieldRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    minHeight: 48,
    gap: 10,
  },
  sheetFieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: ui.ink,
    minWidth: 40,
  },
  sheetFieldInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 14.5,
    color: ui.ink,
    backgroundColor: "transparent",
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  charCount: {
    fontSize: 12,
    color: ui.muted,
    fontVariant: ["tabular-nums"],
  },
  sheetDateHeader: {
    paddingHorizontal: 14,
  },
  sheetDateTrigger: {
    minHeight: 48,
  },
  sheetDateTriggerInner: {
    flex: 1,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sheetDateRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sheetDateValue: {
    fontSize: 14,
    fontWeight: "400",
    color: ui.muted,
    fontVariant: ["tabular-nums"],
  },
  sheetDateExpanded: {
    paddingBottom: 12,
    gap: 8,
  },
  sheetDateInput: {
    height: 44,
    borderRadius: RADIUS.chip,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    fontSize: 14,
    backgroundColor: "transparent",
    fontVariant: ["tabular-nums"],
  },
  quickDateRow: {
    flexDirection: "row",
    gap: 8,
  },
  quickChip: {
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  quickChipInner: {
    minHeight: 34,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  quickChipText: {
    fontSize: 12.5,
    color: ui.muted,
  },
});
