import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Animated, Platform, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton } from "../community/components";
import { BottomSheet } from "../components/BottomSheet";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { hapticSelection } from "../utils/haptics";
import { ApiProblemError } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import type { Anniversary as RemoteAnniversary } from "../../../contracts/chat";
import { daysTogether, type Anniversary } from "./anniversary";
import { homeStorageKey, type HomeScope } from "./keys";

function parseDateParts(iso: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (m) {
    return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

function formatIsoDate(year: number, month: number, day: number) {
  const maxDay = daysInMonth(year, month);
  const clamped = Math.max(1, Math.min(day, maxDay));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

const WHEEL_ITEM_HEIGHT = 36;
const WHEEL_VISIBLE_ROWS = 5;
const WHEEL_HEIGHT = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ROWS;
const WHEEL_EDGE_PAD = (WHEEL_HEIGHT - WHEEL_ITEM_HEIGHT) / 2;
const MIN_YEAR = 1900;

function DateWheelColumn({
  options,
  selectedValue,
  formatLabel,
  accessibilityLabel,
  disabled,
  visibleKey,
  reducedMotion,
  inkColor,
  onSelect,
}: {
  options: readonly number[];
  selectedValue: number;
  formatLabel: (val: number) => string;
  accessibilityLabel: string;
  disabled: boolean;
  visibleKey: number;
  reducedMotion: boolean;
  inkColor: string;
  onSelect: (val: number) => void;
}) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const lastHapticIndex = useRef(-1);
  const syncingRef = useRef(false);

  const selectedIndex = Math.max(0, options.indexOf(selectedValue));

  useEffect(() => {
    const targetY = selectedIndex * WHEEL_ITEM_HEIGHT;
    syncingRef.current = true;
    lastHapticIndex.current = selectedIndex;
    scrollY.setValue(targetY);
    const id = requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: targetY, animated: false });
      syncingRef.current = false;
    });
    return () => cancelAnimationFrame(id);
  }, [visibleKey, options.length]);

  function commitOffset(offsetY: number) {
    if (disabled) return;
    const idx = Math.max(0, Math.min(options.length - 1, Math.round(offsetY / WHEEL_ITEM_HEIGHT)));
    const nextVal = options[idx];
    if (nextVal !== undefined && nextVal !== selectedValue) {
      onSelect(nextVal);
    }
  }

  function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const y = event.nativeEvent.contentOffset.y;
    scrollY.setValue(y);
    if (syncingRef.current) return;
    const idx = Math.max(0, Math.min(options.length - 1, Math.round(y / WHEEL_ITEM_HEIGHT)));
    if (idx !== lastHapticIndex.current) {
      lastHapticIndex.current = idx;
      hapticSelection();
    }
  }

  function handleScrollEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    commitOffset(event.nativeEvent.contentOffset.y);
  }

  function tapOption(idx: number) {
    if (disabled) return;
    const targetY = idx * WHEEL_ITEM_HEIGHT;
    lastHapticIndex.current = idx;
    hapticSelection();
    scrollRef.current?.scrollTo({ y: targetY, animated: !reducedMotion });
    const nextVal = options[idx];
    if (nextVal !== undefined && nextVal !== selectedValue) {
      onSelect(nextVal);
    }
  }

  return (
    <View style={wheelStyles.column} accessibilityLabel={accessibilityLabel}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ITEM_HEIGHT}
        decelerationRate="fast"
        bounces={Platform.OS === "ios"}
        scrollEnabled={!disabled}
        nestedScrollEnabled
        scrollEventThrottle={16}
        onScroll={handleScroll}
        onMomentumScrollEnd={handleScrollEnd}
        onScrollEndDrag={(e) => {
          const vy = e.nativeEvent.velocity?.y ?? 0;
          if (Math.abs(vy) < 0.05) handleScrollEnd(e);
        }}
        contentContainerStyle={{ paddingVertical: WHEEL_EDGE_PAD }}
      >
        {options.map((val, idx) => {
          const center = idx * WHEEL_ITEM_HEIGHT;
          const opacity = scrollY.interpolate({
            inputRange: [
              center - WHEEL_ITEM_HEIGHT * 2,
              center - WHEEL_ITEM_HEIGHT,
              center,
              center + WHEEL_ITEM_HEIGHT,
              center + WHEEL_ITEM_HEIGHT * 2,
            ],
            outputRange: [0.26, 0.62, 1, 0.62, 0.26],
            extrapolate: "clamp",
          });
          const scale = scrollY.interpolate({
            inputRange: [
              center - WHEEL_ITEM_HEIGHT * 2,
              center - WHEEL_ITEM_HEIGHT,
              center,
              center + WHEEL_ITEM_HEIGHT,
              center + WHEEL_ITEM_HEIGHT * 2,
            ],
            outputRange: [0.86, 0.94, 1, 0.94, 0.86],
            extrapolate: "clamp",
          });
          const isSelected = val === selectedValue;
          return (
            <Pressable
              key={val}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={formatLabel(val)}
              onPress={() => tapOption(idx)}
              style={wheelStyles.item}
            >
              <Animated.Text
                numberOfLines={1}
                style={[
                  wheelStyles.itemText,
                  {
                    color: inkColor,
                    fontWeight: isSelected ? "700" : "500",
                    opacity,
                    transform: [{ scale }],
                  },
                ]}
              >
                {formatLabel(val)}
              </Animated.Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const wheelStyles = StyleSheet.create({
  column: {
    flex: 1,
    height: WHEEL_HEIGHT,
    overflow: "hidden",
  },
  item: {
    height: WHEEL_ITEM_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  itemText: {
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
});

export function AnniversaryPill({ scope, client, active, renderTrigger }: {
  scope: HomeScope;
  client?: ChatClient;
  active: boolean;
  renderTrigger?: (input: {
    onPress: () => void;
    disabled: boolean;
    accessibilityLabel: string;
    days?: number;
    startDate?: string;
    ready: boolean;
  }) => ReactNode;
}) {
  const { skin, ui } = useSkin();
  const st = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const key = homeStorageKey(scope, "anniversary");
  const [anniversary, setAnniversary] = useState<Anniversary>();
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [openSeq, setOpenSeq] = useState(0);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [remote, setRemote] = useState<RemoteAnniversary>();
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const usesCloud = Boolean(client?.getAnniversary && client.saveAnniversary);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setReady(false);
    void (async () => {
      let saved: Anniversary | undefined;
      try {
        const raw = await AsyncStorage.getItem(key).catch(() => null);
        if (!current) return;
        if (raw) {
          try {
            const value: Anniversary = JSON.parse(raw);
            if (value && typeof value.startDate === "string" && typeof value.timeZone === "string" && daysTogether(value)) saved = value;
          } catch { /* A corrupt legacy date should not block cloud loading. */ }
        }
        if (!client?.getAnniversary || !client.saveAnniversary) {
          setAnniversary(saved);
          return;
        }
        let value = await client.getAnniversary(scope.companionId);
        if (!current) return;
        if (!value.startDate && value.revision === 1 && saved) {
          try {
            value = await client.saveAnniversary(scope.companionId, { ...saved, revision: value.revision });
          } catch (error) {
            if (!(error instanceof ApiProblemError) || error.status !== 409) throw error;
            value = await client.getAnniversary(scope.companionId);
          }
        }
        if (!current) return;
        // A cloud value, including a later explicit clear, is authoritative after migration.
        if (saved && (value.startDate || value.revision > 1)) void AsyncStorage.removeItem(key).catch(() => undefined);
        setRemote(value);
        setAnniversary(value.startDate ? { startDate: value.startDate, timeZone: value.timeZone } : undefined);
        setError("");
      } catch {
        if (current) {
          setRemote(undefined);
          if (saved) setAnniversary(saved);
          setError("暂时无法同步纪念日，请重新加载。");
        }
      } finally {
        if (current) setReady(true);
      }
    })();
    return () => { current = false; };
  }, [active, client, key, scope.companionId, reload]);

  function openSheet() {
    setConfirmClear(false);
    if (anniversary?.startDate) {
      setDraft(anniversary.startDate);
    } else {
      const now = new Date();
      setDraft(formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate()));
    }
    if (!usesCloud || remote) setError("");
    setOpenSeq(seq => seq + 1);
    setOpen(true);
  }

  function updateDatePart(field: "year" | "month" | "day", value: number) {
    const cur = parseDateParts(draft);
    const year = field === "year" ? value : cur.year;
    const month = field === "month" ? value : cur.month;
    const day = field === "day" ? value : cur.day;
    setDraft(formatIsoDate(year, month, day));
    setError("");
  }

  async function save(clear = false) {
    if (!ready || pending.current || (usesCloud && !remote)) return;
    const next = {
      startDate: draft.trim(),
      timeZone: anniversary?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    if (!clear && daysTogether(next) === undefined) {
      setError("请选择今天或更早的日期。");
      return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      if (client?.saveAnniversary && remote) {
        const value = await client.saveAnniversary(scope.companionId, { ...next, startDate: clear ? null : next.startDate, revision: remote.revision });
        setRemote(value);
        await AsyncStorage.removeItem(key).catch(() => undefined);
        setAnniversary(value.startDate ? { startDate: value.startDate, timeZone: value.timeZone } : undefined);
      } else {
        if (clear) await AsyncStorage.removeItem(key);
        else await AsyncStorage.setItem(key, JSON.stringify(next));
        setAnniversary(clear ? undefined : next);
      }
      setOpen(false);
    } catch (error) {
      if (error instanceof ApiProblemError && error.status === 409 && client?.getAnniversary) {
        setConfirmClear(false);
        try {
          const latest = await client.getAnniversary(scope.companionId);
          setRemote(latest);
          setAnniversary(latest.startDate ? { startDate: latest.startDate, timeZone: latest.timeZone } : undefined);
          setDraft(latest.startDate ?? draft);
          setOpenSeq(seq => seq + 1);
          setError("另一台设备已更新，请确认日期后再保存。");
        } catch {
          setRemote(undefined);
          setError("无法读取最新日期，请重新加载。");
        }
      } else setError("日期没保存成功，请再试一次。");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const days = anniversary && daysTogether(anniversary);
  const label = !ready ? "纪念日" : days ? `在一起的第 ${days} 天 · 纪念日` : "设置我们的纪念日";
  const previewDays = daysTogether({
    startDate: draft,
    timeZone: anniversary?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const nextMilestone = previewDays === undefined ? undefined : (Math.floor(previewDays / 100) + 1) * 100;
  const parts = parseDateParts(draft);
  const currentYear = new Date().getFullYear();
  const yearOptions = useMemo(
    () => Array.from({ length: Math.max(1, currentYear - MIN_YEAR + 1) }, (_, idx) => MIN_YEAR + idx),
    [currentYear],
  );
  const monthOptions = useMemo(() => Array.from({ length: 12 }, (_, idx) => idx + 1), []);
  const dayOptions = useMemo(
    () => Array.from({ length: daysInMonth(parts.year, parts.month) }, (_, idx) => idx + 1),
    [parts.year, parts.month],
  );
  const fadeTopColors = useMemo(
    () => [ui.white, skin.isDark ? "rgba(28, 32, 42, 0)" : "rgba(255, 255, 255, 0)"] as const,
    [skin.isDark, ui.white],
  );
  const fadeBottomColors = useMemo(
    () => [skin.isDark ? "rgba(28, 32, 42, 0)" : "rgba(255, 255, 255, 0)", ui.white] as const,
    [skin.isDark, ui.white],
  );

  return (
    <>
      {renderTrigger ? renderTrigger({
        onPress: openSheet,
        disabled: !ready,
        accessibilityLabel: label,
        days,
        startDate: anniversary?.startDate,
        ready,
      }) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          disabled={!ready}
          onPress={openSheet}
          style={({ pressed }) => [st.pill, { borderColor: skin.colors.border }, pressed && { opacity: 0.78 }]}
        >
          <LiquidGlassSurface glass borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
          <Ionicons name="calendar-outline" size={14} color={ui.accentInk} />
          <Text style={st.pillText}>{label}</Text>
          <Ionicons name="chevron-forward" size={14} color={ui.muted} />
        </Pressable>
      )}

      <BottomSheet visible={open} title="纪念日" onClose={() => { if (!saving) setOpen(false); }}>
        <ScrollView contentContainerStyle={st.sheetBody} keyboardShouldPersistTaps="handled">
          {confirmClear ? <>
            <Text style={st.heroSub}>清除相伴起始日？相伴天数将停止显示，其他纪念日和聊天记录不受影响。</Text>
            {!!error && <Text accessibilityRole="alert" style={st.errorText}>{error}</Text>}
            <CommunityButton label="取消" disabled={saving} onPress={() => setConfirmClear(false)} />
            <CommunityButton label="确认清除起始日" disabled={saving || !ready || (usesCloud && !remote)}
              onPress={() => void save(true)} />
          </> : <>
            <View style={st.heroCard}>
              <Text style={st.heroEyebrow}>我们的纪念日</Text>
              <View style={st.heroNumberRow}>
                <Text style={st.heroNumber}>{previewDays ?? "—"}</Text>
                <Text style={st.heroUnit}>天</Text>
              </View>
              <Text style={st.heroSub}>
                始于 {parts.year} 年 {parts.month} 月 {parts.day} 日
              </Text>
              {previewDays !== undefined && nextMilestone !== undefined && (
                <Text style={st.heroSub}>距离 {nextMilestone} 天还有 {nextMilestone - previewDays} 天</Text>
              )}
            </View>

            <View style={st.formCard}>
              <Text style={st.fieldLabel}>开始日期</Text>
              <View style={st.wheelStage}>
                <View pointerEvents="none" style={[st.specularBand, {
                  borderColor: skin.isDark ? "rgba(226, 232, 242, 0.28)" : "rgba(220, 228, 240, 0.85)",
                }]}>
                  <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
                </View>
                <View style={st.wheelRow}>
                  <DateWheelColumn
                    options={yearOptions}
                    selectedValue={parts.year}
                    formatLabel={val => `${val} 年`}
                    accessibilityLabel="选择年份"
                    disabled={saving}
                    visibleKey={openSeq}
                    reducedMotion={reducedMotion}
                    inkColor={ui.ink}
                    onSelect={val => updateDatePart("year", val)}
                  />
                  <DateWheelColumn
                    options={monthOptions}
                    selectedValue={parts.month}
                    formatLabel={val => `${val} 月`}
                    accessibilityLabel="选择月份"
                    disabled={saving}
                    visibleKey={openSeq}
                    reducedMotion={reducedMotion}
                    inkColor={ui.ink}
                    onSelect={val => updateDatePart("month", val)}
                  />
                  <DateWheelColumn
                    options={dayOptions}
                    selectedValue={parts.day}
                    formatLabel={val => `${val} 日`}
                    accessibilityLabel="选择日期"
                    disabled={saving}
                    visibleKey={openSeq}
                    reducedMotion={reducedMotion}
                    inkColor={ui.ink}
                    onSelect={val => updateDatePart("day", val)}
                  />
                </View>
                <LinearGradient pointerEvents="none" colors={fadeTopColors} style={st.wheelFadeTop} />
                <LinearGradient pointerEvents="none" colors={fadeBottomColors} style={st.wheelFadeBottom} />
              </View>
            </View>

            {(error || previewDays === undefined) && <Text accessibilityRole="alert" style={st.errorText}>
              {error || "请选择今天或更早的日期。"}
            </Text>}

            <CommunityButton primary label={saving ? "保存中…" : "保存纪念日"}
              disabled={!ready || saving || previewDays === undefined || (usesCloud && !remote)} onPress={() => void save()} />
            {anniversary && <CommunityButton label="清除纪念日"
              disabled={!ready || saving || (usesCloud && !remote)} onPress={() => { setError(""); setConfirmClear(true); }} />}
          </>}
          {usesCloud && ready && !remote && <CommunityButton label="重新加载" onPress={() => setReload(value => value + 1)} />}
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  pillText: { fontSize: 13.5, fontWeight: "600", color: ui.ink },
  sheetBody: { gap: 14, paddingBottom: 12 },
  heroCard: {
    borderRadius: 20,
    backgroundColor: ui.accentWash,
    borderWidth: 1,
    borderColor: ui.highlight,
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 4,
  },
  heroEyebrow: { fontSize: 13.5, fontWeight: "600", color: ui.accentInk },
  heroNumberRow: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  heroNumber: { fontSize: 40, fontWeight: "800", color: ui.accent, letterSpacing: -0.5 },
  heroUnit: { fontSize: 15, fontWeight: "700", color: ui.accentInk },
  heroSub: { fontSize: 12, color: ui.muted, marginTop: 2 },
  formCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ui.line,
    backgroundColor: ui.white,
    padding: 16,
    gap: 10,
  },
  fieldLabel: { fontSize: 13.5, fontWeight: "700", color: ui.ink },
  wheelStage: {
    position: "relative",
    height: WHEEL_HEIGHT,
    justifyContent: "center",
    overflow: "hidden",
  },
  specularBand: {
    position: "absolute",
    left: 0,
    right: 0,
    top: WHEEL_EDGE_PAD,
    height: WHEEL_ITEM_HEIGHT,
    borderRadius: RADIUS.chip,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  wheelRow: {
    flexDirection: "row",
    gap: 6,
  },
  wheelFadeTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: WHEEL_EDGE_PAD * 0.72,
  },
  wheelFadeBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: WHEEL_EDGE_PAD * 0.72,
  },
  errorText: { fontSize: 12.5, color: ui.danger, textAlign: "center" },
});
