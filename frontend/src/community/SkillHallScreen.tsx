import { useEffect, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionSkills, SharedSkill, SharedSkillMine, SharedSkillReportInput, SharedSkillSubmission } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../api/errors";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { WellTextInput } from "../components/NeumorphicWell";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { BottomSheet } from "../components/BottomSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { hapticSelection } from "../utils/haptics";
import { ActorLine } from "./ActorLine";
import { CommunityButton as Button, useCommunityStyles } from "../components/kit";
import { ReportFields } from "./ReportForm";
import { singleColumnPlaza } from "./creation";
import { advanceCursor } from "../state/page-cursor";
import { CommunityRequestScope } from "./request-scope";
import {
  enabledSkillCount, mergeSharedSkills, SKILL_SEARCH_LIMIT, SKILL_SUMMARY_LIMIT, skillSubmissionLabels, skillSubmissionLimit,
  skillSubmissionRefusal, skillTextLength, validSkillSummary, type SkillHallClient,
} from "./skill-hall";

type Panel = { type: "detail" | "report"; skill: SharedSkill }
  | { type: "submit" | "companions" }
  | { type: "withdraw"; submission: SharedSkillSubmission };
type Shelf = {
  key: string;
  items: SharedSkill[];
  nextCursor: string | null;
  loading: boolean;
  error?: string;
};

const layout = StyleSheet.create({
  lineInput: { minHeight: 44, textAlignVertical: "center" },
});
const SKILL_VIEWS = [{ key: "shelf", label: "浏览技能" }, { key: "mine", label: "我的投稿" }] as const;
const SKILL_CATEGORIES = [["all", "全部"], ["popular", "有人在用"], ["enabled", "已启用"]] as const;
type SkillCategory = (typeof SKILL_CATEGORIES)[number][0];
const CONTROL_ICON_SIZE = 17;

export function SkillHallScreen({
  client, companions, initialCompanionId, initialSkillId, visible, communityRevision, embedded, singleColumn: forceSingleColumn, initialSharedSkill, embeddedSearch, submitTrigger, mineTrigger, onBack, onOpenAuthor, onOpenCompanionSkills,
}: {
  client: SkillHallClient;
  companions: OwnerCompanionSummary[];
  initialCompanionId?: string;
  initialSkillId?: string;
  visible: boolean;
  communityRevision: number;
  embedded?: boolean;
  singleColumn?: boolean;
  initialSharedSkill?: SharedSkill;
  embeddedSearch?: boolean;
  submitTrigger?: number;
  mineTrigger?: number;
  onBack?: () => void;
  onOpenAuthor: (actorId: string) => void;
  onOpenCompanionSkills?: (companionId: string) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = forceSingleColumn || singleColumnPlaza(width, fontScale);
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [view, setView] = useState<"shelf" | "mine">("shelf");
  const [category, setCategory] = useState<SkillCategory>("all");
  const [companionChoice, setCompanionChoice] = useState(initialCompanionId);
  const companion = companions.find(item => item.companionId === companionChoice);
  const companionId = companion?.companionId;
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [revision, refreshShelf] = useState(0);
  const [ownRevision, refreshOwn] = useState(0);
  const shelfKey = JSON.stringify([companionId, query, communityRevision, revision]);
  const [shelf, setShelf] = useState<Shelf>();
  const currentShelf = shelf?.key === shelfKey ? shelf : undefined;
  const [own, setOwn] = useState<{ companionId: string; skills?: CompanionSkills; error?: string }>();
  const currentSkills = own?.companionId === companionId ? own : undefined;
  const [mine, setMine] = useState<SharedSkillMine>();
  const [mineLoading, setMineLoading] = useState(true);
  const [mineError, setMineError] = useState("");
  const [panel, setPanel] = useState<Panel | undefined>(initialSharedSkill ? { type: "detail", skill: initialSharedSkill } : initialSkillId ? { type: "submit" } : undefined);
  const [skillId, setSkillId] = useState(initialSkillId);
  const [summary, setSummary] = useState("");
  const [reportReason, setReportReason] = useState<SharedSkillReportInput["reason"]>("SPAM");
  const [reportDetails, setReportDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const readScope = useRef(new CommunityRequestScope());
  const ownScope = useRef(new CommunityRequestScope());
  const mineScope = useRef(new CommunityRequestScope());
  const alive = useRef(false);
  const mutating = useRef(false);
  const visited = useRef(new Set<string>());
  const pendingPage = useRef(false);
  const searchLimitReached = skillTextLength(searchText.trim()) > SKILL_SEARCH_LIMIT;
  const submissionLimit = mineError || mineLoading ? undefined : skillSubmissionLimit(mine);

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; mineScope.current.invalidate(); };
  }, []);

  useEffect(() => {
    if (embeddedSearch) setView("shelf");
    if (embedded && !embeddedSearch) { setQuery(""); setSearchText(""); }
  }, [embedded, embeddedSearch]);
  const lastSubmitTrigger = useRef(0);
  const lastMineTrigger = useRef(0);
  useLayoutEffect(() => {
    if (mineTrigger && mineTrigger > lastMineTrigger.current) {
      lastMineTrigger.current = mineTrigger;
      setView("mine");
      void loadMine();
    }
  }, [mineTrigger]);
  useLayoutEffect(() => {
    if (submitTrigger && submitTrigger > lastSubmitTrigger.current) {
      lastSubmitTrigger.current = submitTrigger;
      openPanel({ type: "submit" });
      void loadMine();
    }
  }, [submitTrigger]);

  const loadPage = useCallback(async (cursor?: string) => {
    if (pendingPage.current) return;
    pendingPage.current = true;
    const current = readScope.current.begin();
    setShelf(previous => ({
      key: shelfKey, items: previous?.key === shelfKey ? previous.items : [],
      nextCursor: cursor ?? null, loading: true,
    }));
    try {
      const result = await client.listSharedSkills({ companionId, q: query, cursor });
      if (!current()) return;
      const nextCursor = advanceCursor(visited.current, cursor, result.nextCursor);
      setShelf(previous => ({
        key: shelfKey,
        items: mergeSharedSkills(cursor && previous?.key === shelfKey ? previous.items : [], result.items),
        nextCursor,
        loading: false,
      }));
    } catch (problem) {
      const revoked = problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status);
      if (!current()) return;
      if (revoked) setPanel(previous => previous && "skill" in previous ? undefined : previous);
      setShelf(previous => previous?.key === shelfKey
        ? { ...previous, items: revoked ? [] : previous.items, nextCursor: revoked ? null : previous.nextCursor,
          error: safeClientMessage(problem).title, loading: false } : previous);
    } finally {
      if (current()) pendingPage.current = false;
    }
  }, [client, companionId, query, shelfKey]);

  useLayoutEffect(() => {
    if (!visible) return;
    void loadPage();
    return () => { readScope.current.invalidate(); pendingPage.current = false; };
  }, [loadPage, visible]);

  useLayoutEffect(() => {
    if (!visible || !companionId) return;
    const current = ownScope.current.begin();
    void client.listSkills(companionId).then(skills => {
      if (current()) setOwn({ companionId, skills });
    }).catch(problem => {
      if (current()) setOwn({ companionId, error: safeClientMessage(problem).title });
    });
    return () => ownScope.current.invalidate();
  }, [client, companionId, ownRevision, visible]);

  const loadMine = useCallback(async () => {
    const current = mineScope.current.begin();
    setMineLoading(true);
    setMineError("");
    try {
      const result = await client.listOwnSubmissions();
      if (current()) setMine(result);
    } catch (problem) {
      if (!current()) return;
      if (problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status)) {
        setMine(undefined);
        setPanel(previous => previous?.type === "withdraw" ? undefined : previous);
      }
      setMineError(safeClientMessage(problem).title);
    } finally {
      if (current()) setMineLoading(false);
    }
  }, [client]);

  function openPanel(next?: Panel) {
    if (mutating.current) return;
    setError("");
    setNotice("");
    setPanel(next);
  }

  function openSubmission() {
    openPanel({ type: "submit" });
    void loadMine();
  }

  // A direct entry from an owned skill starts the same submission flow.
  useLayoutEffect(() => {
    if (initialSkillId) void loadMine();
  }, [initialSkillId, loadMine]);

  async function mutate(action: "toggle" | "submit" | "withdraw" | "report", work: () => Promise<void>) {
    if (mutating.current) return;
    mutating.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (problem) {
      if (!alive.current) return;
      if (problem instanceof ApiProblemError) {
        if (problem.status === 404 && (action === "toggle" || action === "report")) {
          setPanel(undefined);
          setShelf(previous => previous && panel && "skill" in panel
            ? { ...previous, items: previous.items.filter(item => item.id !== panel.skill.id) }
            : previous);
          if (action === "toggle") refreshOwn(value => value + 1);
          setNotice("这项技能已不可操作。");
          return;
        }
        if (problem.status === 404 && action === "withdraw") {
          setPanel(undefined);
          setNotice("这份投稿已不存在。");
          void loadMine();
          refreshShelf(value => value + 1);
          return;
        }
        if (problem.status === 404 && action === "submit") {
          refreshOwn(value => value + 1);
          setError("这项技能已不可投稿。已保留投稿介绍，可以重新选择技能。");
          return;
        }
        if (problem.status === 409) {
          setError(action === "toggle" ? "开启技能数已达上限，请先关闭一个。"
            : action === "submit" ? "投稿已达到上限，正在更新投稿额度。"
            : action === "report" ? "已达到每日举报上限。" : safeClientMessage(problem).title);
          if (action === "submit") void loadMine();
          return;
        }
        if (action === "submit" && problem.status === 422 && problem.code === "SKILL_REFUSED") {
          setError(skillSubmissionRefusal(problem.field, problem.reason));
          return;
        }
      }
      setError(safeClientMessage(problem).title);
    } finally {
      mutating.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function submit() {
    if (!companionId || !currentSkills?.skills?.own.some(skill => skill.id === skillId)
        || !skillId || !validSkillSummary(summary) || submissionLimit || mineLoading || mineError) return;
    void mutate("submit", async () => {
      const result = await client.submitSharedSkill({ companionId, skillId, summary: summary.trim() });
      if (!alive.current) return;
      setPanel(undefined);
      setView("mine");
      setSkillId(undefined);
      setSummary("");
      setNotice(result.status === "APPROVED" ? "这份技能已上架，可以在我的投稿查看。" : "投稿已收到，可以在我的投稿查看审核状态。");
      void loadMine();
    });
  }

  function toggle(skill: SharedSkill) {
    if (!companionId || !currentSkills?.skills || pendingPage.current) return;
    const enabled = currentSkills.skills.shared?.some(item => item.id === skill.id) ?? false;
    void mutate("toggle", async () => {
      const result = await client.toggleOfficialSkill(companionId, skill.id, !enabled);
      if (!alive.current) return;
      ownScope.current.invalidate();
      setOwn({ companionId, skills: result });
      const activeSkill = result.shared.find(item => item.id === skill.id);
      const updated = activeSkill ?? { ...skill, enabled: false };
      setShelf(previous => previous?.key === shelfKey
        ? { ...previous, items: previous.items.map(item => item.id === updated.id ? updated : item) }
        : previous);
      setPanel(previous => previous?.type === "detail" && previous.skill.id === updated.id
        ? { ...previous, skill: updated } : previous);
    });
  }

  function toggleOfficial(id: string, enabled: boolean) {
    if (!companionId) return;
    void mutate("toggle", async () => {
      const result = await client.toggleOfficialSkill(companionId, id, enabled);
      if (!alive.current) return;
      ownScope.current.invalidate();
      setOwn({ companionId, skills: result });
    });
  }

  function withdraw(submission: SharedSkillSubmission) {
    void mutate("withdraw", async () => {
      const result = await client.withdrawSharedSkill(submission.id);
      if (result.deleted !== true) throw new Error("Skill withdrawal not confirmed.");
      if (!alive.current) return;
      setPanel(undefined);
      setMine(previous => previous && { ...previous, items: previous.items.filter(item => item.id !== submission.id) });
      setNotice("已撤回投稿。");
      void loadMine();
      refreshShelf(value => value + 1);
    });
  }

  function report(skill: SharedSkill) {
    if (skill.mine) return;
    void mutate("report", async () => {
      const details = reportDetails.trim();
      const result = await client.reportSharedSkill(skill.id, { reason: reportReason, ...(details ? { details } : {}) });
      if (result.reported !== true) throw new Error("Skill report not confirmed.");
      if (!alive.current) return;
      setPanel(undefined);
      setNotice("举报已提交。");
    });
  }

  const ownSkills = currentSkills?.skills?.own;
  const selectedSkill = ownSkills?.find(skill => skill.id === skillId);
  const sharedIds = useMemo(
    () => new Set(currentSkills?.skills?.shared?.map(item => item.id) ?? []),
    [currentSkills?.skills?.shared],
  );
  // They are no part of the shelf the server lists, and a new shelf is empty.
  const officialSkills = query || category === "popular" ? []
    : (currentSkills?.skills?.official ?? []).filter(skill => category === "all" || skill.enabled);
  const detailEnabled = panel?.type === "detail" && sharedIds.has(panel.skill.id);
  const noOwnSkills = Boolean(companionId && ownSkills && ownSkills.length === 0 && !currentSkills?.error);
  const hasReadyOwnSkills = Boolean(companionId && ownSkills && ownSkills.length > 0 && !currentSkills?.error);

  useEffect(() => {
    if (!companion && category === "enabled") setCategory("all");
  }, [companion, category]);

  const filteredShelfItems = useMemo(() => {
    const items = currentShelf?.items ?? [];
    return items.filter(skill => {
      if (category === "popular" && skill.usedBy <= 0) return false;
      if (category === "enabled" && !(currentSkills?.skills ? sharedIds.has(skill.id) : skill.enabled)) return false;
      return true;
    });
  }, [currentShelf?.items, category, sharedIds, currentSkills?.skills]);

  const shelfColumns = useMemo<[SharedSkill[], SharedSkill[]]>(() => {
    const cols: [SharedSkill[], SharedSkill[]] = [[], []];
    filteredShelfItems.forEach((skill, idx) => cols[idx % 2]!.push(skill));
    return cols;
  }, [filteredShelfItems]);

  const panelTitle = panel?.type === "detail" ? panel.skill.title : panel?.type === "submit" ? "投稿到广场"
    : panel?.type === "report" ? "举报技能" : panel?.type === "withdraw" ? "撤回投稿" : "选择家机";

  function submitSearch() {
    if (!searchLimitReached) setQuery(searchText.trim());
  }

  const companionSelector = (
    <PressableScale
      haptic="selection"
      accessibilityRole="button"
      accessibilityLabel={companion ? `当前配置家机 ${companion.displayName}，点击切换` : "选择家机"}
      onPress={() => openPanel({ type: "companions" })}
      style={styles.headerCompanionPill}
      contentStyle={styles.headerCompanionInner}
    >
      <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
      {companion ? (
        <>
          <StableAvatar
            entityId={companion.companionId}
            name={companion.displayName}
            role="companion"
            uri={companion.avatar}
            size={18}
          />
          <Text numberOfLines={1} style={styles.headerCompanionName}>{companion.displayName}</Text>
        </>
      ) : (
        <Text numberOfLines={1} style={styles.headerCompanionName}>选家机</Text>
      )}
      <Ionicons name="chevron-down" size={12} color={ui.secondaryIcon} />
    </PressableScale>
  );

  function renderSkillCard(skill: SharedSkill) {
    const isOn = currentSkills?.skills ? sharedIds.has(skill.id) : skill.enabled;
    return (
      <PressableScale
        key={skill.id}
        variant="card"
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={`查看技能 ${skill.title}，${skill.summary}，${skill.usedBy} 个家机在用${isOn ? "，已启用" : ""}`}
        onPress={() => openPanel({ type: "detail", skill })}
        style={singleColumn ? styles.singleColumnPress : undefined}
        contentStyle={[singleColumn ? styles.singleColumnCard : [s.card, styles.skillCard]]}
      >
        {singleColumn && (
          <LiquidGlassSurface glass blur={false} variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
        )}
        <View style={styles.cardBadgeRow}>
          <Text style={styles.cardTag}>{skill.mine ? "我的创作" : "广场技能"}</Text>
          {isOn && <Text style={styles.enabledPill}>已开启</Text>}
        </View>
        <Text style={styles.skillTitle} numberOfLines={singleColumn ? 1 : 2}>{skill.title}</Text>
        <Text style={styles.summary} numberOfLines={singleColumn ? 2 : 3}>{skill.summary}</Text>
        <View style={styles.singleCardFooter}>
          <Text style={[s.meta, styles.byline]} numberOfLines={1}>
            {skill.author?.displayName ?? "匿名"} · {skill.usedBy} 个家机在用
          </Text>
          {singleColumn && (
            <Text style={styles.actionHint}>{isOn ? "管理" : companions.length ? "查看与启用" : "查看"}</Text>
          )}
        </View>
      </PressableScale>
    );
  }

  return <>
    <TopGlassToast message={toastMessage || undefined} topOffset={58} onHide={() => setToastMessage("")} />
    <ScrollView style={s.page} contentContainerStyle={[s.content, styles.content, embedded && styles.embeddedContent]} keyboardShouldPersistTaps="handled">
      {!embedded ? (
        <>
          <SubPageHeader
            inset={false}
            title="技能广场"
            onBack={onBack}
            right={
              <View style={styles.headerRight}>
                {companionSelector}
                {companions.length > 0 && <Button label="投稿" primary onPress={openSubmission} />}
              </View>
            }
          />
          <LiquidSegmentedControl items={SKILL_VIEWS} selected={view} style={styles.tabs}
            onSelect={key => {
              setNotice("");
              setView(key);
              if (key === "mine") void loadMine();
            }} />
        </>
      ) : (
        <View style={styles.embeddedCompactRow}>
          {view === "mine" ? (
            <Button label="返回技能列表" onPress={() => setView("shelf")} />
          ) : (
            <>
              {companionSelector}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.embeddedChips}>
                {SKILL_CATEGORIES.filter(([key]) => key !== "enabled" || companion).map(([key, label]) => (
                  <PressableScale
                    key={key}
                    haptic="selection"
                    accessibilityRole="tab"
                    aria-selected={category === key}
                    onPress={() => setCategory(key)}
                    style={[styles.filterChip, category === key && styles.filterChipActive]}
                    contentStyle={styles.filterChipInner}
                  >
                    <Text style={[styles.filterChipText, category === key && styles.filterChipTextActive]}>{label}</Text>
                  </PressableScale>
                ))}
              </ScrollView>
            </>
          )}
        </View>
      )}
      {notice !== "" && <Text style={s.body} accessibilityLiveRegion="polite">{notice}</Text>}
      {view === "shelf" ? <>
        {(!embedded || embeddedSearch) && (
          <>
            <View style={styles.searchCapsule}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Pressable accessibilityRole="button" accessibilityLabel="搜索" disabled={searchLimitReached}
                onPress={submitSearch} style={({ pressed }) => [styles.searchAction, (pressed || searchLimitReached) && styles.pressed]}>
                <Ionicons name="search-outline" size={CONTROL_ICON_SIZE} color={ui.muted} />
              </Pressable>
              <TextInput autoFocus={embeddedSearch} accessibilityLabel="搜索技能" placeholder="搜索技能名称或介绍" placeholderTextColor={ui.placeholder}
                value={searchText} onChangeText={setSearchText} maxLength={SKILL_SEARCH_LIMIT * 2}
                style={styles.searchInput} returnKeyType="search" onSubmitEditing={submitSearch} />
              {!!searchText && <Pressable accessibilityRole="button" accessibilityLabel="清除搜索词"
                hitSlop={8}
                onPress={() => { setSearchText(""); setQuery(""); }}
                style={({ pressed }) => [styles.clearCircle, pressed && styles.pressed]}>
                <Ionicons name="close" size={14} color={ui.muted} />
              </Pressable>}
            </View>
            {searchLimitReached && <Text style={s.error}>搜索词最多 {SKILL_SEARCH_LIMIT} 字。</Text>}
            {!embedded && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterBar}>
              {SKILL_CATEGORIES.filter(([key]) => key !== "enabled" || companion).map(([key, label]) => (
                <PressableScale
                  key={key}
                  haptic="selection"
                  accessibilityRole="tab"
                  aria-selected={category === key}
                  onPress={() => setCategory(key)}
                  style={[styles.filterChip, category === key && styles.filterChipActive]}
                  contentStyle={styles.filterChipInner}
                >
                  <Text style={[styles.filterChipText, category === key && styles.filterChipTextActive]}>{label}</Text>
                </PressableScale>
              ))}
            </ScrollView>}
          </>
        )}
        {companion && currentSkills?.skills && officialSkills.length > 0 && (
          <View style={[s.card, styles.skillCard]}>
            <Text style={s.author}>官方技能</Text>
            <Text style={s.meta}>已启用 {enabledSkillCount(currentSkills.skills)}/{currentSkills.skills.maxEnabled}</Text>
            {officialSkills.map(skill => (
              <View key={skill.id} style={styles.toggleRow}>
                <View style={styles.toggleCopy}>
                  <Text style={styles.skillTitle}>{skill.title}</Text>
                  <Text style={s.meta}>{skill.summary}</Text>
                </View>
                <ElasticSwitch key={JSON.stringify([companionId, skill.id])} value={skill.enabled}
                  accessibilityLabel={`为 ${companion.displayName} 启用 ${skill.title}`}
                  disabled={busy} onValueChange={() => toggleOfficial(skill.id, !skill.enabled)} />
              </View>
            ))}
            {!panel && error !== "" && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
          </View>
        )}
        {filteredShelfItems.length > 0 && (
          singleColumn ? (
            <View style={styles.singleColumnList}>
              {filteredShelfItems.map(renderSkillCard)}
            </View>
          ) : (
            <View style={styles.masonryRow}>
              {shelfColumns.map((column, colIdx) => (
                <View key={colIdx} style={styles.masonryColumn}>
                  {column.map(renderSkillCard)}
                </View>
              ))}
            </View>
          )
        )}
        {(currentShelf?.loading || !currentShelf) && (
          <View style={styles.centerLoader}>
            <DewdropLoader size="md" accessibilityLabel="正在加载技能" />
          </View>
        )}
        {!!currentShelf?.error && (
          <GlassEmptyState
            icon="cloud-offline-outline"
            title={currentShelf.error}
            actionLabel="重试"
            onAction={() => void loadPage(currentShelf.nextCursor ?? undefined)}
          />
        )}
        {currentShelf && !currentShelf.loading && !currentShelf.error && (
          currentShelf.nextCursor ? (
            <Button label={filteredShelfItems.length ? "加载更多" : "继续查找技能"} onPress={() => void loadPage(currentShelf.nextCursor!)} />
          ) : !filteredShelfItems.length ? (
            query || category !== "all" ? (
              <GlassEmptyState
                icon="search-outline"
                title={!query && category === "enabled" ? "这位家机还没有启用广场技能" : "没有找到符合条件的技能"}
                subtitle={query ? "试试更短的关键词" : undefined}
                actionLabel={query ? "清空搜索和筛选" : "查看全部技能"}
                onAction={() => { setSearchText(""); setQuery(""); setCategory("all"); }}
              />
            ) : companions.length && !companion ? (
              <GlassEmptyState
                icon="layers-outline"
                title="广场还没有上架技能"
                subtitle="选一位家机，可以先给 TA 打开官方技能"
                actionLabel="选家机"
                onAction={() => openPanel({ type: "companions" })}
              />
            ) : (
              <GlassEmptyState
                icon="layers-outline"
                title="广场还没有上架技能"
                subtitle={companions.length ? "把你的自写技能投稿到广场，大家都能一起用" : "添加家机后，可以投稿自写技能。"}
                actionLabel={companions.length ? "去投稿" : undefined}
                actionIcon="add-outline"
                onAction={companions.length ? openSubmission : undefined}
              />
            )
          ) : null
        )}
      </> : <>
        {mine && <Text style={s.meta}>待审核 {mine.waiting}/{mine.maxWaiting} · 待审核及已上架 {mine.shared}/{mine.maxShared} · 今日剩余 {mine.todayLeft}</Text>}
        {mine?.items.map(item => (
          <View key={item.id} style={[s.card, styles.skillCard]}>
            <Text style={s.author}>{item.title}</Text>
            <Text style={s.meta}>{skillSubmissionLabels[item.status]}</Text>
            <Text style={s.body}>{item.summary}</Text>
            {!!item.note && (item.status === "REJECTED" || item.status === "REMOVED") &&
              <Text style={s.body}>审核说明：{item.note}</Text>}
            <Button label="撤回" onPress={() => openPanel({ type: "withdraw", submission: item })} />
          </View>
        ))}
        {mineLoading ? (
          <View style={styles.centerLoader}>
            <DewdropLoader size="md" accessibilityLabel="正在读取投稿" />
          </View>
        ) : <>
          {!!mineError && (
            <GlassEmptyState
              icon="cloud-offline-outline"
              title={mineError}
              actionLabel="重试"
              onAction={() => void loadMine()}
            />
          )}
          {!mineError && (!mine || mine.items.length === 0) && (
            <GlassEmptyState
              icon="layers-outline"
              title="还没有投稿"
              subtitle={companions.length ? "投稿审核通过后，会展示在技能广场中" : "添加家机后，可以投稿自写技能。"}
              actionLabel={companions.length ? "去投稿" : undefined}
              actionIcon="add-outline"
              onAction={companions.length ? openSubmission : undefined}
            />
          )}
          {!mineError && (mine?.items.length ?? 0) > 0 && (
            <Button label="刷新投稿状态" onPress={() => void loadMine()} />
          )}
        </>}
      </>}
    </ScrollView>

    <BottomSheet glass visible={visible && !!panel} title={panelTitle} avoidKeyboard
      actions={panel?.type === "submit" || panel?.type === "report" ? <>
        {panel.type === "submit" && (noOwnSkills ? (
          <Button
            label="前往设置技能"
            primary
            disabled={busy}
            onPress={() => {
              const targetId = companionId;
              openPanel();
              if (targetId && onOpenCompanionSkills) {
                onOpenCompanionSkills(targetId);
              } else {
                setToastMessage("请先在聊天设置的「技能」里创建一个技能。");
              }
            }}
          />
        ) : hasReadyOwnSkills ? (
          <Button label={busy ? "正在投稿…" : "提交审核"} primary
            disabled={busy || !selectedSkill || !validSkillSummary(summary) || !!submissionLimit || mineLoading || !!mineError}
            onPress={submit} />
        ) : null)}
        {panel.type === "report" && <Button label={busy ? "正在提交…" : "提交举报"} primary
          disabled={busy} onPress={() => report(panel.skill)} />}
      </> : undefined} onClose={() => openPanel()}>
      <View style={s.card}>
        {panel?.type === "companions" && (
          <ScrollView style={styles.companionSheetScroll} contentContainerStyle={styles.companionSheetList}>
            <Pressable
              accessibilityRole="button"
              onPress={() => { setCompanionChoice(undefined); openPanel(); }}
              style={({ pressed }) => [
                styles.companionOption,
                !companionId && styles.companionOptionActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="eye-outline" size={18} color={!companionId ? ui.primaryInk : ui.muted} />
              <Text style={[styles.companionOptionText, !companionId && styles.companionOptionTextActive]}>
                暂不选择，仅浏览
              </Text>
            </Pressable>
            {companions.map(item => {
              const selected = companionId === item.companionId;
              return (
                <Pressable
                  key={item.companionId}
                  accessibilityRole="button"
                  onPress={() => { setCompanionChoice(item.companionId); openPanel(); }}
                  style={({ pressed }) => [
                    styles.companionOption,
                    selected && styles.companionOptionActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <StableAvatar
                    entityId={item.companionId}
                    name={item.displayName}
                    role="companion"
                    uri={item.avatar}
                    size={28}
                  />
                  <Text style={[styles.companionOptionText, selected && styles.companionOptionTextActive]} numberOfLines={1}>
                    {item.displayName}
                  </Text>
                  {selected && <Ionicons name="checkmark" size={17} color={ui.primaryInk} />}
                </Pressable>
              );
            })}
            {!companions.length && (
              <GlassEmptyState
                icon="person-add-outline"
                title="还没有家机"
                subtitle="创建家机后即可为 TA 启用技能"
              />
            )}
          </ScrollView>
        )}
        {panel?.type === "detail" && <>
          <Text style={s.body}>{panel.skill.summary}</Text>
          {panel.skill.author ? <ActorLine actor={panel.skill.author} subtitle="技能作者" onPress={() => {
            if (mutating.current || !panel.skill.author) return;
            openPanel();
            onOpenAuthor(panel.skill.author.id);
          }} /> : <Text style={s.meta}>匿名</Text>}
          <Text style={s.meta}>{panel.skill.usedBy} 个家机在用</Text>
          <Text style={s.author}>技能全文</Text>
          <Text selectable style={s.body}>{panel.skill.body}</Text>
          {companions.length > 0 && (
            <View style={styles.detailSection}>
              <Text style={s.meta}>选择应用家机</Text>
              <View style={s.row}>
                {companions.map(item => (
                  <Button
                    key={item.companionId}
                    label={item.displayName}
                    selected={companionId === item.companionId}
                    disabled={busy}
                    onPress={() => {
                      hapticSelection();
                      setCompanionChoice(item.companionId);
                      setError("");
                    }}
                  />
                ))}
              </View>
            </View>
          )}
          {companion && currentSkills?.skills ? (
            <View style={styles.toggleRow}>
              <View style={styles.toggleCopy}>
                <Text style={s.author}>为 {companion.displayName} {detailEnabled ? "已启用" : "未启用"}</Text>
                <Text style={s.meta}>
                  当前已启用 {enabledSkillCount(currentSkills.skills)}/{currentSkills.skills.maxEnabled} 个（官方、广场和自写的一起算）
                </Text>
              </View>
              <ElasticSwitch key={JSON.stringify([companionId, panel.skill.id])} value={detailEnabled}
                accessibilityLabel={`为 ${companion.displayName} 启用 ${panel.skill.title}`}
                disabled={busy || currentShelf?.loading} onValueChange={() => toggle(panel.skill)} />
            </View>
          ) : (
            <Text style={s.meta}>{companion ? "家机技能尚未读取。" : companions.length ? "请先选择家机，再启用技能。" : "添加家机后，可以启用这项技能。"}</Text>
          )}
          {!!currentSkills?.error && <Button label="重试读取家机技能" onPress={() => refreshOwn(value => value + 1)} />}
          {!panel.skill.mine && <Button label="举报" disabled={busy} onPress={() => {
            setReportReason("SPAM"); setReportDetails(""); openPanel({ type: "report", skill: panel.skill });
          }} />}
        </>}
        {panel?.type === "submit" && <>
          <Text style={s.meta}>投稿将提交当前的技能名称和全文供审核。通过后，全文会在广场公开。</Text>
          <View style={s.row}>{companions.map(item => <Button key={item.companionId} label={item.displayName}
            selected={item.companionId === companionId} disabled={busy}
            onPress={() => { setCompanionChoice(item.companionId); setSkillId(undefined); setError(""); }} />)}</View>
          {!companionId ? <Text style={s.meta}>请选择拥有自写技能的家机。</Text>
            : currentSkills?.error ? <Button label="重试读取自写技能" onPress={() => refreshOwn(value => value + 1)} />
            : !ownSkills ? <Text style={s.meta}>正在读取自写技能…</Text>
            : ownSkills.length ? <View style={s.row}>{ownSkills.map(skill => <Button key={skill.id} label={skill.title}
              selected={skillId === skill.id} disabled={busy} onPress={() => { setSkillId(skill.id); setError(""); }} />)}</View>
            : <Text style={s.meta}>还没有可以投稿的技能。请先在聊天设置的「技能」里创建一个。</Text>}
          {hasReadyOwnSkills && <>
            {selectedSkill && <Text selectable style={s.body}>{selectedSkill.body}</Text>}
            <WellTextInput accessibilityLabel="投稿介绍" placeholder="一句话介绍" placeholderTextColor={ui.muted}
              style={[s.input, layout.lineInput]} value={summary} editable={!busy} onChangeText={value => { setSummary(value); setError(""); }}
              maxLength={SKILL_SUMMARY_LIMIT * 2} />
            <Text style={s.meta}>{skillTextLength(summary.trim())}/{SKILL_SUMMARY_LIMIT} 字，使用一行文字</Text>
          </>}
          {!!submissionLimit && <Text style={s.error}>{submissionLimit}</Text>}
          {!!mineError && <Button label="重试读取投稿额度" onPress={() => void loadMine()} />}
        </>}
        {panel?.type === "withdraw" && <>
          <Text style={s.body}>撤回「{panel.submission.title}」后，
            {panel.submission.status === "APPROVED" ? "它会从广场及所有已开启的家机中移除。" : "这份投稿将从列表移除。"}再次投稿需要重新审核。</Text>
          <Button label={busy ? "正在撤回…" : "确认撤回"} disabled={busy} onPress={() => withdraw(panel.submission)} />
        </>}
        {panel?.type === "report" && <>
          <ReportFields reason={reportReason} details={reportDetails} busy={busy}
            onReason={setReportReason} onDetails={setReportDetails} />

        </>}
        {error !== "" && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
      </View>
    </BottomSheet>
  </>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 4, gap: 10 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
  headerCompanionPill: {
    maxWidth: 108,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  headerCompanionInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  headerCompanionName: { color: ui.ink, fontSize: 12.5, fontWeight: "600", flexShrink: 1 },
  tabs: { width: "100%" },
  searchCapsule: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 6,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  searchAction: { width: 38, height: 44, alignItems: "center", justifyContent: "center" },
  searchInput: { position: "relative", flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 8, paddingRight: 8, color: ui.ink, fontSize: 14.5 },
  clearCircle: {
    width: 24,
    height: 24,
    marginRight: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    alignItems: "center",
    justifyContent: "center",
  },
  filterBar: { gap: 8, paddingVertical: 2, alignItems: "center" },
  centerLoader: { paddingVertical: 36, alignItems: "center", justifyContent: "center" },
  companionSheetScroll: { maxHeight: 320 },
  companionSheetList: { gap: 8, paddingBottom: 18 },
  companionOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.cardInner,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    backgroundColor: ui.white,
  },
  companionOptionActive: {
    backgroundColor: ui.primaryFill,
    borderColor: ui.primaryBorder,
  },
  companionOptionText: { flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: "600", color: ui.ink },
  companionOptionTextActive: { color: ui.primaryInk },
  filterChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADIUS.chip,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    justifyContent: "center",
  },
  filterChipActive: { backgroundColor: ui.primaryFill, borderColor: ui.primaryBorder },
  filterChipInner: { flexDirection: "row", alignItems: "center", gap: 5 },
  filterChipText: { fontSize: 13, fontWeight: "600", color: ui.accentInk },
  filterChipTextActive: { color: ui.primaryInk, fontWeight: "700" },
  masonryRow: { flexDirection: "row", gap: SPACING.gridGap, alignItems: "flex-start" },
  masonryColumn: { flex: 1, minWidth: 0, gap: SPACING.gridGap },
  singleColumnList: { gap: SPACING.gridGap },
  embeddedContent: { paddingTop: 2 },
  embeddedCompactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 38,
  },
  embeddedChips: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 4,
  },
  singleColumnPress: {
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  skillCard: { borderRadius: RADIUS.cardOuter, padding: 14, gap: 6, shadowOpacity: 0, elevation: 0 },
  singleColumnCard: {
    borderRadius: RADIUS.cardOuter,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 8,
    overflow: "hidden",
  },
  byline: { flexShrink: 1, minWidth: 0 },
  singleCardFooter: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  actionHint: { fontSize: 12.5, fontWeight: "600", color: ui.accentInk },
  cardBadgeRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 },
  cardTag: {
    fontSize: 11, fontWeight: "600", color: ui.muted, backgroundColor: ui.accentWash,
    borderRadius: RADIUS.cardInner, paddingHorizontal: 8, paddingVertical: 3, overflow: "hidden",
  },
  enabledPill: {
    fontSize: 11, fontWeight: "700", color: ui.primaryInk, backgroundColor: ui.primaryFill,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.primaryBorder,
    borderRadius: RADIUS.chip, paddingHorizontal: 8, paddingVertical: 3, overflow: "hidden",
  },
  skillTitle: { color: ui.ink, fontSize: 15, fontWeight: "700", flexShrink: 1 },
  summary: { color: ui.ink, fontSize: 13.5, lineHeight: 19 },
  detailSection: { gap: 6 },
  toggleRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12,
    padding: 12, borderRadius: RADIUS.cardInner, backgroundColor: ui.accentWash,
  },
  toggleCopy: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.7 },
});
