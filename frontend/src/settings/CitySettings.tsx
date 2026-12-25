import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "../components/SafeArea";
import { Modal } from "../components/AppModal";
import type { CityCandidate, OwnerCity } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import type { ChatClient } from "../chat/client";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassHeaderAction, GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { WellTextInput } from "../components/NeumorphicWell";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import { CHROME, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

const MAX_CITY_QUERY = 40;
const CITY_DEBOUNCE_MS = 500;

function CitySearchInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <WellTextInput value={value} onChangeText={onChange} accessibilityLabel="城市名称" placeholder="输入城市名称"
    autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" />;
}

export function CitySettings({ load, save, search, features, enabled, onClose }: {
  load: NonNullable<ChatClient["ownerCity"]>;
  save: NonNullable<ChatClient["saveOwnerCity"]>;
  search: NonNullable<ChatClient["searchCities"]>;
  features?: ChatClient["features"];
  enabled?: boolean;
  onClose: () => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const [city, setCity] = useState<OwnerCity | null>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CityCandidate>();
  const [results, setResults] = useState<CityCandidate[]>();
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [off, setOff] = useState(false);
  const [retry, setRetry] = useState(0);
  const [searchRetry, setSearchRetry] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const dismissNotice = useCallback(() => setNotice(""), []);
  const effectiveQuery = query.trim();
  const tooLong = Array.from(effectiveQuery).length > MAX_CITY_QUERY;
  const canSearch = enabled === true && !off;
  const featureOff = enabled === false || off;

  useEffect(() => {
    let active = true;
    void load().then(result => {
      if (active) setCity(result.city);
    }).catch(error => {
      if (!active) return;
      setLoadFailed(true);
      setNotice(safeClientMessage(error).title);
    });
    return () => { active = false; };
  }, [load, retry]);

  useEffect(() => {
    if (!canSearch || !effectiveQuery || tooLong || selected) return;
    let current = true;
    const timer = setTimeout(() => {
      void search(effectiveQuery).then(result => {
        if (current) setResults(result.items);
      }).catch(async error => {
        if (!current) return;
        if (error instanceof ApiProblemError && error.status === 503) {
          // The shared error code cannot tell an operator switch from a provider outage.
          const flags = await features?.().catch(() => undefined);
          if (!current) return;
          if (flags?.companionWeather === false) {
            setOff(true);
            setNotice("所在城市暂未开放。");
            return;
          }
          setNotice("暂时搜不到城市，请稍后再试。");
        } else {
          setNotice(safeClientMessage(error).title);
        }
        setSearchFailed(true);
      });
    }, CITY_DEBOUNCE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [canSearch, effectiveQuery, features, search, searchRetry, selected, tooLong]);

  function close() {
    if (pending.current) return;
    Keyboard.dismiss();
    onClose();
  }

  async function persist(next: OwnerCity | null) {
    if (pending.current || (next && !canSearch)) return;
    pending.current = true;
    setSaving(true);
    Keyboard.dismiss();
    try {
      const result = await save(next);
      setCity(result.city);
      setSelected(undefined);
      setResults(undefined);
      setSearchFailed(false);
      setQuery("");
      setNotice(next ? "已保存所在城市。" : "已清除所在城市。");
    } catch (error) {
      setNotice(safeClientMessage(error).title);
    } finally {
      setConfirm(false);
      setSaving(false);
      pending.current = false;
    }
  }

  return <Modal presentationStyle="fullScreen" animationType={reducedMotion ? "none" : "slide"} onRequestClose={close}>
    <SafeAreaView style={[styles.page, { backgroundColor: ui.background[0] }]}>
      <KeyboardSafeFormView contentContainerStyle={styles.content}
        header={<SubPageHeader title="所在城市" onBack={close}
          right={saving && !confirm ? <DewdropLoader size="sm" accessibilityLabel="正在保存城市" />
            : <GlassHeaderAction label="保存" disabled={!selected || !canSearch || saving || city === undefined}
              onPress={() => { if (selected) void persist(selected); }} />} />}>
        {city === undefined ? loadFailed
          ? <GlassEmptyState icon="location-outline" title="无法读取所在城市" actionLabel="重试"
            onAction={() => { setLoadFailed(false); setRetry(value => value + 1); }} compact />
          : <DewdropLoader size="sm" accessibilityLabel="正在读取所在城市" />
          : <GlassSettingsGroup>
            <GlassSettingsRow kind="content" label="当前城市" detail={city?.name ?? "未设置"} />
            {!!city && <GlassSettingsRow kind="danger" label="清除城市" disabled={saving} onPress={() => {
              Keyboard.dismiss();
              setConfirm(true);
            }} />}
          </GlassSettingsGroup>}
        {canSearch ? <>
          <Text style={{ color: ui.muted, lineHeight: 21 }}>保存后，家机就能在聊天时了解你所在城市的天气。</Text>
          <CitySearchInput value={query} onChange={value => {
            if (value.trim() !== effectiveQuery || selected) {
              setResults(undefined);
              setSelected(undefined);
              setSearchFailed(false);
            }
            setQuery(value);
          }} />
          {tooLong ? <Text style={{ color: ui.danger }}>城市名称最多 40 字。</Text>
            : effectiveQuery && !selected && (searchFailed
              ? <GlassEmptyState icon="search-outline" title="暂时搜不到城市" actionLabel="重试"
                onAction={() => { setSearchFailed(false); setSearchRetry(value => value + 1); }} compact />
              : results === undefined ? <DewdropLoader size="sm" accessibilityLabel="正在搜索城市" />
                : results.length === 0 ? <GlassEmptyState icon="search-outline" title="没有匹配的城市" subtitle="可换个名称试试。" compact /> : null)}
          {!!results?.length && <GlassSettingsGroup>
            {results.map(place => <GlassSettingsRow kind="choice" key={JSON.stringify([place.name, place.latitude, place.longitude, place.timeZone])}
              label={place.name} subtitle={Array.from(new Set([place.admin1, place.admin2, place.country]))
                .filter(part => part && part !== place.name).join(" · ")}
              selected={selected === place} disabled={saving} onPress={() => { Keyboard.dismiss(); setSelected(place); }} />)}
          </GlassSettingsGroup>}
        </> : featureOff
          ? <GlassEmptyState icon="cloud-outline" title="城市搜索暂未开放" compact />
          : <DewdropLoader size="sm" accessibilityLabel="正在确认城市搜索状态" />}
      </KeyboardSafeFormView>
      <TopGlassToast message={notice} onHide={dismissNotice} />
      <GlassConfirmSheet visible={confirm} title="清除所在城市" message="清除后，家机将不会收到这座城市的天气信息。"
        confirmLabel="清除城市" danger busy={saving} onClose={() => setConfirm(false)} onConfirm={() => void persist(null)} />
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: SPACING.concentricPadding, paddingBottom: SPACING.sectionGap, gap: SPACING.gridGap },
});
