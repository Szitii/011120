import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionSkills, SharedSkill, SharedSkillMine, SharedSkillReportInput, SharedSkillSubmission } from "../../../contracts/chat";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import type { OwnerCompanionSummary } from "../contracts";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { ActorLine, CommunityButton as Button, useCommunityStyles } from "./components";
import { ReportFields } from "./ReportForm";
import { CommunityRequestScope } from "./request-scope";
import {
  mergeSharedSkills, SKILL_SEARCH_LIMIT, SKILL_SUMMARY_LIMIT, skillSubmissionLabels, skillSubmissionLimit,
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
const SKILL_VIEWS = [["shelf", "浏览技能"], ["mine", "我的投稿"]] as const;
const CONTROL_ICON_SIZE = 17;

export function SkillHallScreen({
  client, companions, initialCompanionId, initialSkillId, visible, communityRevision, onOpenAuthor,
}: {
  client: SkillHallClient;
  companions: OwnerCompanionSummary[];
  initialCompanionId?: string;
  initialSkillId?: string;
  visible: boolean;
  communityRevision: number;
  onOpenAuthor: (actorId: string) => void;
}) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [view, setView] = useState<"shelf" | "mine">("shelf");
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
  const [panel, setPanel] = useState<Panel | undefined>(initialSkillId ? { type: "submit" } : undefined);
  const [skillId, setSkillId] = useState(initialSkillId);
  const [summary, setSummary] = useState("");
  const [reportReason, setReportReason] = useState<SharedSkillReportInput["reason"]>("SPAM");
  const [reportDetails, setReportDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const readScope = useRef(new CommunityRequestScope());
  const mineScope = useRef(new CommunityRequestScope());
  const alive = useRef(false);
  const mutating = useRef(false);
  const pendingPage = useRef(false);
  const searchLimitReached = skillTextLength(searchText.trim()) > SKILL_SEARCH_LIMIT;
  const submissionLimit = skillSubmissionLimit(mine);

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; mineScope.current.invalidate(); };
  }, []);

  const loadPage = useCallback(async (cursor?: string) => {
    if (pendingPage.current) return;
    pendingPage.current = true;
    const current = readScope.current.begin();
    setShelf(previous => ({
      key: shelfKey, items: cursor && previous?.key === shelfKey ? previous.items : [],
      nextCursor: cursor ?? null, loading: true,
    }));
    try {
      const result = await client.listSharedSkills({ companionId, q: query, cursor });
      if (!current()) return;
      setShelf(previous => ({
        key: shelfKey,
        items: mergeSharedSkills(previous?.key === shelfKey ? previous.items : [], result.items),
        nextCursor: result.nextCursor === cursor ? null : result.nextCursor,
        loading: false,
      }));
    } catch (problem) {
      if (current()) setShelf(previous => previous?.key === shelfKey
        ? { ...previous, error: safeClientMessage(problem).title, loading: false } : previous);
    } finally {
      if (current()) pendingPage.current = false;
    }
  }, [client, companionId, query, shelfKey]);

  useLayoutEffect(() => {
    void loadPage();
    return () => { readScope.current.invalidate(); pendingPage.current = false; };
  }, [loadPage]);

  useLayoutEffect(() => {
    if (!companionId) return;
    let current = true;
    void client.listSkills(companionId).then(skills => {
      if (current) setOwn({ companionId, skills });
    }).catch(problem => {
      if (current) setOwn({ companionId, error: safeClientMessage(problem).title });
    });
    return () => { current = false; };
  }, [client, companionId, ownRevision]);

  const loadMine = useCallback(async () => {
    const current = mineScope.current.begin();
    setMineLoading(true);
    setMineError("");
    try {
      const result = await client.listOwnSubmissions();
      if (current()) setMine(result);
    } catch (problem) {
      if (current()) setMineError(safeClientMessage(problem).title);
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
      setOwn({ companionId, skills: result });
      const activeSkill = result.shared.find(item => item.id === skill.id);
      const updated = activeSkill ?? { ...skill, enabled: false, usedBy: Math.max(0, skill.usedBy - 1) };
      setShelf(previous => previous?.key === shelfKey
        ? { ...previous, items: previous.items.map(item => item.id === updated.id ? updated : item) }
        : previous);
      setPanel(previous => previous?.type === "detail" && previous.skill.id === updated.id
        ? { ...previous, skill: updated } : previous);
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
  const detailEnabled = panel?.type === "detail" && currentSkills?.skills?.shared?.some(item => item.id === panel.skill.id);
  const panelTitle = panel?.type === "detail" ? panel.skill.title : panel?.type === "submit" ? "投稿到广场"
    : panel?.type === "report" ? "举报技能" : panel?.type === "withdraw" ? "撤回投稿" : "选择家机";

  function submitSearch() {
    if (!searchLimitReached) setQuery(searchText.trim());
  }

  return <>
    <ScrollView style={s.page} contentContainerStyle={[s.content, styles.content]} keyboardShouldPersistTaps="handled">
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>技能广场</Text>
        <Button label="投稿" primary onPress={openSubmission} />
      </View>
      <View style={styles.controls}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {SKILL_VIEWS.map(([key, label]) => (
            <Pressable key={key} accessibilityRole="tab" aria-selected={view === key}
              style={[styles.tab, view === key && styles.selectedTab]} onPress={() => {
                setNotice("");
                setView(key);
                if (key === "mine") void loadMine();
              }}>
              <Text style={[styles.tabLabel, view === key && styles.selectedLabel]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {view === "shelf" && (
          <Pressable accessibilityRole="button" accessibilityLabel={companion ? `选择家机，当前为 ${companion.displayName}` : "选择家机"}
            onPress={() => openPanel({ type: "companions" })}
            style={({ pressed }) => [styles.companion, pressed && styles.pressed]}>
            <Text numberOfLines={1} style={styles.companionLabel}>{companion ? companion.displayName : "选择家机"}</Text>
            <Ionicons name="chevron-down" size={CONTROL_ICON_SIZE} color={ui.accentInk} />
          </Pressable>
        )}
      </View>
      {notice !== "" && <Text style={s.body} accessibilityLiveRegion="polite">{notice}</Text>}
      {view === "shelf" ? <>
        <View style={styles.search}>
          <Pressable accessibilityRole="button" accessibilityLabel="搜索" disabled={searchLimitReached}
            onPress={submitSearch} style={({ pressed }) => [styles.searchAction, (pressed || searchLimitReached) && styles.pressed]}>
            <Ionicons name="search-outline" size={CONTROL_ICON_SIZE} color={ui.accentInk} />
          </Pressable>
          <TextInput accessibilityLabel="搜索技能" placeholder="搜索技能名称或介绍" placeholderTextColor={ui.placeholder}
            value={searchText} onChangeText={setSearchText} maxLength={SKILL_SEARCH_LIMIT * 2}
            style={styles.searchInput} returnKeyType="search" onSubmitEditing={submitSearch} />
          {!!searchText && <Pressable accessibilityRole="button" accessibilityLabel="清除搜索词"
            onPress={() => { setSearchText(""); setQuery(""); }}
            style={({ pressed }) => [styles.searchAction, pressed && styles.pressed]}>
            <Ionicons name="close-circle-outline" size={CONTROL_ICON_SIZE} color={ui.placeholder} />
          </Pressable>}
        </View>
        {searchLimitReached && <Text style={s.error}>搜索词最多 {SKILL_SEARCH_LIMIT} 字。</Text>}
        {currentShelf?.items.map(skill => (
          <Pressable key={skill.id} accessibilityRole="button" accessibilityLabel={`查看技能 ${skill.title}`}
            style={({ pressed }) => [s.card, styles.skillCard, pressed && styles.pressed]}
            onPress={() => openPanel({ type: "detail", skill })}>
            <View style={styles.titleRow}>
              <Text style={styles.skillTitle}>{skill.title}</Text>
              <Ionicons name="chevron-forward" size={CONTROL_ICON_SIZE} color={ui.placeholder} />
            </View>
            <Text style={styles.summary}>{skill.summary}</Text>
            <Text style={s.meta}>{skill.author?.displayName ?? "匿名"} · {skill.usedBy} 个家机在用{skill.enabled ? " · 已开启" : ""}</Text>
          </Pressable>
        ))}
        {(currentShelf?.loading || !currentShelf) && <Text style={s.meta} accessibilityLiveRegion="polite">正在加载技能…</Text>}
        {!!currentShelf?.error && <>
          <Text accessibilityRole="alert" style={s.error}>{currentShelf.error}</Text>
          <Button label="重试" onPress={() => void loadPage(currentShelf.nextCursor ?? undefined)} />
        </>}
        {currentShelf && !currentShelf.loading && !currentShelf.error && (
          currentShelf.nextCursor ? <Button label="加载更多" onPress={() => void loadPage(currentShelf.nextCursor!)} />
            : !currentShelf.items.length ? <Text style={s.meta}>{query ? "没有找到符合条件的技能。" : "广场暂时没有上架技能。"}</Text> : null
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
        {mineLoading ? <Text style={s.meta}>正在读取投稿…</Text> : <>
          {!!mineError && <Text style={s.error} accessibilityRole="alert">{mineError}</Text>}
          {mine?.items.length === 0 && <Text style={s.meta}>还没有投稿。</Text>}
          <Button label={mineError ? "重试" : "刷新投稿状态"} onPress={() => void loadMine()} />
        </>}
      </>}
    </ScrollView>

    <BottomSheet glass visible={visible && !!panel} title={panelTitle} avoidKeyboard
      actions={panel?.type === "submit" || panel?.type === "report" ? <>
        {panel.type === "submit" && <Button label={busy ? "正在投稿…" : "提交审核"} primary
          disabled={busy || !selectedSkill || !validSkillSummary(summary) || !!submissionLimit || mineLoading || !!mineError}
          onPress={submit} />}
        {panel.type === "report" && <Button label={busy ? "正在提交…" : "提交举报"} primary
          disabled={busy} onPress={() => report(panel.skill)} />}
      </> : undefined} onClose={() => openPanel()}>
      <View style={s.card}>
        {panel?.type === "companions" && <>
          <Button label="暂不选择，仅浏览" onPress={() => { setCompanionChoice(undefined); openPanel(); }} />
          {companions.map(item => <Button key={item.companionId} label={item.displayName}
            selected={companionId === item.companionId} onPress={() => { setCompanionChoice(item.companionId); openPanel(); }} />)}
          {!companions.length && <Text style={s.meta}>创建家机后即可为 TA 启用技能。</Text>}
        </>}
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
          {companion && currentSkills?.skills ? <Button primary label={detailEnabled ? `为 ${companion.displayName} 关闭` : `为 ${companion.displayName} 启用`}
            disabled={busy || currentShelf?.loading} onPress={() => toggle(panel.skill)} />
            : <Text style={s.meta}>{companion ? "家机技能尚未读取。" : "请先选择家机，再启用技能。"}</Text>}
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
            : <Text style={s.meta}>请先在该家机的技能设置中创建自写技能。</Text>}
          {selectedSkill && <Text selectable style={s.body}>{selectedSkill.body}</Text>}
          <TextInput accessibilityLabel="投稿介绍" placeholder="一句话介绍" placeholderTextColor={ui.muted}
            style={[s.input, layout.lineInput]} value={summary} editable={!busy} onChangeText={value => { setSummary(value); setError(""); }}
            maxLength={SKILL_SUMMARY_LIMIT * 2} />
          <Text style={s.meta}>{skillTextLength(summary.trim())}/{SKILL_SUMMARY_LIMIT} 字，使用一行文字</Text>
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
  content: { paddingHorizontal: CHROME.screenInset, paddingTop: 4, gap: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: ui.ink, fontSize: 19, fontWeight: "700", flexShrink: 1 },
  controls: { flexDirection: "row", gap: 8 },
  tabs: {
    flex: 1, minWidth: 0, flexDirection: "row", padding: 3, borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, backgroundColor: ui.white,
  },
  tab: {
    flex: 1, minHeight: 36, paddingHorizontal: 4, paddingVertical: 6,
    borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center",
  },
  tabLabel: { color: ui.placeholder, fontSize: 13, fontWeight: "600", textAlign: "center" },
  selectedTab: { backgroundColor: ui.accentWash },
  selectedLabel: { color: ui.accentInk, fontWeight: "700" },
  companion: {
    flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "40%", minHeight: 44, paddingHorizontal: 10,
    borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, backgroundColor: ui.white,
  },
  companionLabel: { flexShrink: 1, color: ui.accentInk, fontSize: 13, fontWeight: "600" },
  search: {
    flexDirection: "row", alignItems: "center", borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, backgroundColor: ui.white,
  },
  searchAction: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 8, paddingRight: 8, color: ui.ink, fontSize: 14 },
  skillCard: { paddingHorizontal: 14, paddingVertical: 12, gap: 4, shadowOpacity: 0, elevation: 0 },
  skillTitle: { color: ui.ink, fontSize: 15, fontWeight: "700", flexShrink: 1 },
  summary: { color: ui.ink, fontSize: 14, lineHeight: 20 },
  pressed: { opacity: 0.7 },
});
