import {
  CUSTOM_LIMIT,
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
import type { CompanionDays } from "../../../contracts/chat.ts";
import { safeClientMessage } from "../adapters/real-api";
import { makeIdempotencyKey, type ChatClient } from "../chat/client";
import { CommunityButton as Button, useCommunityStyles } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { SubPageHeader } from "../components/SubPageHeader";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { hapticSelection } from "../utils/haptics";
import { AnniversaryPill } from "./AnniversaryPill";
import type { HomeScope } from "./keys";

const FIRSTS: Record<string, string> = {
  FIRST_MESSAGE: "第一次私聊",
  FIRST_ACTION: "第一次小家互动",
  FIRST_VOICE: "第一次语音",
  FIRST_DIARY: "第一篇日记",
  FIRST_POST: "第一条社区动态",
};

type Form =
  | { kind: "add" }
  | { kind: "edit"; id: string; deletable: boolean; canEnd: boolean; editable: boolean }
  | { kind: "divorce" }
  | { kind: "delete"; id: string };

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
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "delete" | "divorce"; id?: string; title: string }>();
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

  function open(next: Form, initialTitle = "", initialDate?: string) {
    setTitle(initialTitle);
    setDate(initialDate ?? data?.today ?? "");
    setDatePickerExpanded(false);
    setError("");
    command.current = undefined;
    setForm(next);
  }

  const customCount = data?.items.filter(item => item.kind === "CUSTOM").length ?? 0;
  const issue = data && (form?.kind === "add" || (form?.kind === "edit" && form.editable))
    ? dayIssue("add", date, data.today, form.kind === "edit" ? Math.max(0, customCount - 1) : customCount) : "";
  const blocked = !!issue || ((form?.kind === "add" || (form?.kind === "edit" && form.editable)) && !title.trim());

  function changeDate(value: string) {
    command.current = undefined;
    setError("");
    setDate(normalizeDay(value));
  }

  const canCreateAny = !!data && !loadError && !!client.addCompanionDay;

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
      attribution: resolveDayAttribution(item as { createdBy?: DayAttribution }),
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
      attribution: resolveDayAttribution({}),
    }));
    return [...customAndMarriage, ...firstRows];
  }, [data, client.deleteCompanionDay, client.divorce]);

  const nearestUpcomingKey = useMemo(
    () => findNearestUpcomingKey(countdownRows.map(r => ({ key: r.key, diffDays: r.status?.diffDays }))),
    [countdownRows],
  );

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
        case "edit":
          if (form.editable) {
            command.current ??= makeIdempotencyKey("day");
            await client.addCompanionDay?.(id, { title: title.trim(), date }, command.current);
            await client.deleteCompanionDay?.(id, form.id);
          }
          break;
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
                      accessibilityLabel={`已相伴 ${heroDisplay.primary} ${heroDisplay.unit}，轻点切换刻度`}
                      onPress={() => {
                        hapticSelection();
                        setScale(current => nextDayScale(current));
                      }}
                      contentStyle={styles.heroScaleTap}
                    >
                      <View style={styles.heroNumberRow}>
                        <Text style={[styles.heroNumber, scale === "monthsDays" && styles.heroNumberCompact]}>
                          {heroDisplay.primary}
                        </Text>
                        <Text style={styles.heroUnit}>{heroDisplay.unit}</Text>
                      </View>
                    </PressableScale>
                    <PressableScale
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityLabel={accessibilityLabel}
                      disabled={disabled}
                      onPress={onPress}
                      contentStyle={styles.heroSubtitleTap}
                    >
                      <Text style={[typography.diaryDate, styles.heroSubtitle]}>
                        纪念日 · {formatDayDotDate(startDate)}
                      </Text>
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

        {loadError ? (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.emptyBox}>
              <Text accessibilityRole="alert" style={s.error}>{loadError}</Text>
              <Button label="重试" onPress={() => reload(value => value + 1)} />
            </View>
          </View>
        ) : !data ? (
          <View style={styles.centerLoader}>
            <DewdropLoader size="sm" accessibilityLabel="正在读取纪念日" />
          </View>
        ) : countdownRows.length === 0 ? (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            <View style={styles.emptyBox}>
              <Text style={s.meta}>{canCreateAny ? "点击右上角 + 记录重要日子" : "暂无其他纪念日"}</Text>
            </View>
          </View>
        ) : (
          <View style={styles.glassGroup}>
            <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
            {countdownRows.map((row, index) => {
              const highlight = row.key === nearestUpcomingKey;
              const attr = row.attribution;
              const editable = row.deletable && Boolean(client.addCompanionDay);
              return (
                <PressableScale
                  key={row.key}
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={`编辑 ${row.title}`}
                  onPress={() => open(
                    { kind: "edit", id: row.id, deletable: row.deletable, canEnd: row.canEnd, editable },
                    row.title,
                    row.date,
                  )}
                  style={[
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
                  ]}
                  contentStyle={styles.listRow}
                >
                  <View style={styles.rowLeft}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{row.title}</Text>
                    <View style={styles.rowMetaLine}>
                      <Text style={styles.rowDate}>{formatDayDotDate(row.date)}</Text>
                      {attr.kind === "COMPANION" ? (
                        <View style={styles.attrInline}>
                          <Text style={styles.rowDate}> · </Text>
                          <StableAvatar entityId={attr.id} name={attr.name ?? "家机"} role="companion" uri={attr.avatar} size={14} />
                          <Text style={styles.rowDate}> {attr.name}</Text>
                        </View>
                      ) : (
                        <Text style={styles.rowDate}> · 你</Text>
                      )}
                      {row.endedOn && <Text style={styles.rowDate}> · {formatDayDotDate(row.endedOn)} 结束</Text>}
                    </View>
                  </View>

                  <View style={styles.rowRight}>
                    {row.status && (
                      <Text style={[styles.rowCountdown, highlight && { color: ui.accent, fontWeight: "600" }]}>
                        {row.status.label}
                      </Text>
                    )}
                    <Ionicons name="chevron-forward" size={14} color={ui.muted} />
                  </View>
                </PressableScale>
              );
            })}
          </View>
        )}

        <Text style={styles.deviceFootnote}>仅保存于当前设备</Text>
      </View>
    </ScrollView>

    <BottomSheet
      glass
      visible={!!form}
      title={form?.kind === "edit" ? "编辑" : form?.kind === "divorce" ? "解除婚姻" : form?.kind === "delete" ? "删除重要日子" : "新增"}
      actions={
        <View style={styles.sheetFooterActions}>
          {(form?.kind === "add" || (form?.kind === "edit" && form.editable) || form?.kind === "divorce" || form?.kind === "delete") && (
            <Button
              primary
              label={busy ? "正在保存…" : form?.kind === "divorce" ? "确认解除" : form?.kind === "delete" ? "确认删除" : "保存"}
              disabled={busy || blocked}
              onPress={() => void save()}
            />
          )}
          {form?.kind === "edit" && (form.deletable || form.canEnd) && (
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                const target = { kind: form.canEnd ? "divorce" as const : "delete" as const, id: form.id, title };
                setForm(undefined);
                setConfirmDelete(target);
              }}
              contentStyle={styles.sheetDeleteTextBtn}
            >
              <Text style={[styles.sheetDeleteText, { color: ui.danger }]}>
                {form.canEnd ? "解除婚姻" : "删除"}
              </Text>
            </PressableScale>
          )}
        </View>
      }
      avoidKeyboard
      onClose={() => { if (!pending.current) setForm(undefined); }}
    >
      <View style={styles.sheetCard}>
        {form?.kind === "divorce" && <Text style={s.body}>确认后立即生效，历史记录会保留。</Text>}
        {form?.kind === "delete" && <Text style={s.body}>确认删除这个日子？</Text>}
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
                disabled={form.kind === "edit" && !form.editable}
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
          <Text style={styles.rowDate}>里程碑记录由系统自动生成，暂不支持修改。</Text>
        )}
        {!!issue && <Text style={s.error}>{issue}</Text>}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      </View>
    </BottomSheet>

    <GlassConfirmSheet
      visible={!!confirmDelete}
      title={confirmDelete?.kind === "divorce" ? "解除婚姻？" : `删除「${confirmDelete?.title ?? "重要日子"}」？`}
      message="删除后仅从当前列表移除。"
      confirmLabel={confirmDelete?.kind === "divorce" ? "解除" : "删除"}
      onClose={() => { if (!busy) setConfirmDelete(undefined); }}
      onConfirm={() => {
        const target = confirmDelete;
        if (!target) return;
        setConfirmDelete(undefined);
        void (async () => {
          pending.current = true;
          setBusy(true);
          try {
            if (target.kind === "divorce") await client.divorce?.(id);
            else if (target.id) await client.deleteCompanionDay?.(id, target.id);
            if (alive.current) reload(v => v + 1);
          } catch (problem) {
            if (alive.current) setError(safeClientMessage(problem).title);
          } finally {
            pending.current = false;
            if (alive.current) setBusy(false);
          }
        })();
      }}
    />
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
  moreBtn: { width: 36, height: 36, borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  moreBtnInner: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  deviceFootnote: {
    textAlign: "center",
    fontSize: 12,
    color: ui.muted,
    paddingTop: 4,
  },
  sheetFooterActions: {
    gap: 6,
  },
  sheetDeleteTextBtn: {
    minHeight: 40,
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
