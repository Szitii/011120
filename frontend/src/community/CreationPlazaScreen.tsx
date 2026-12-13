import { APPEARANCE_TOPIC, isAppearanceWork, mergePlazaPage, type PlazaPage, type PlazaResults } from "./creation";
import { isExplicitOwnerProxy } from "./postSource";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PersonaTemplate, SharedSkill } from "../../../contracts/chat";
import type { ActorContext, CommunityPost } from "../../../contracts/community";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { BottomSheet } from "../components/BottomSheet";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassActionGroups, type GlassAction } from "../components/GlassActionGroups";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { SubPageHeader } from "../components/SubPageHeader";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { OwnerCompanionSummary } from "../contracts";
import type { CommunityClient } from "./client";
import { AuthPostImage, CommunityButton, useCommunityStyles } from "./components";
import { SkillHallScreen } from "./SkillHallScreen";
import type { SkillHallClient } from "./skill-hall";

type PlazaTab = "appearance" | "skills" | "characters";

const PLAZA_TABS = [
  { key: "appearance", label: "外观" },
  { key: "skills", label: "技能" },
  { key: "characters", label: "角色" },
] as const;

const HEADER_BTN_SIZE = 44;

export function CreationPlazaScreen({
  visible,
  communityRevision,
  companions,
  initialCompanionId,
  viewer,
  communityClient,
  skillHallClient,
  listPersonaTemplates,
  onBack,
  onCompose,
  onOpenTopic,
  onOpenPost,
  onOpenAuthor,
  onOpenCompanionSkills,
  onOpenBringCompanion,
}: {
  visible: boolean;
  communityRevision: number;
  companions: OwnerCompanionSummary[];
  initialCompanionId?: string;
  viewer?: ActorContext;
  communityClient?: CommunityClient;
  skillHallClient?: SkillHallClient;
  listPersonaTemplates?: () => Promise<{ items: PersonaTemplate[] }>;
  onBack: () => void;
  onCompose?: (topic?: string) => void;
  onOpenTopic?: (topic: string) => void;
  onOpenPost?: (postId: string) => void;
  onOpenAuthor: (actorId: string) => void;
  onOpenCompanionSkills?: (companionId: string) => void;
  onOpenBringCompanion?: (templateId?: string) => void;
}) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [tab, setTab] = useState<PlazaTab>("appearance");
  const { width, fontScale } = useWindowDimensions();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedSkill, setSelectedSkill] = useState<SharedSkill>();
  const [skillSubmitTrigger, setSkillSubmitTrigger] = useState(0);
  const [skillMineTrigger, setSkillMineTrigger] = useState(0);
  const selectTab = (next: PlazaTab, skill?: SharedSkill) => {
    setQuery("");
    setSearching(false);
    setSelectedSkill(skill);
    setSkillSubmitTrigger(0);
    setTab(next);
  };
  const readPosts = useMemo(() => communityClient && viewer && ((cursor?: string) =>
    communityClient.feed(viewer, { topic: APPEARANCE_TOPIC, cursor })), [communityClient, viewer]);
  const roles = useSection(listPersonaTemplates, visible && tab === "characters", communityRevision);
  const covers = useSection<CommunityPost>(readPosts, visible && tab === "appearance",
    communityRevision, isAppearanceWork);
  const keyword = query.trim().normalize("NFKC").toLowerCase();
  const matches = (...parts: string[]) => parts.join(" ").normalize("NFKC").toLowerCase().includes(keyword);
  const templates = !keyword ? roles.items : roles.items.filter(t => matches(t.title, t.summary));
  const appearancePosts = !keyword ? covers.items : covers.items.filter(t => matches(t.body, t.author.displayName));
  const appearanceColumns: CommunityPost[][] = width / fontScale < 345 ? [[]] : [[], []];
  appearancePosts.forEach((post, index) => appearanceColumns[index % appearanceColumns.length].push(post));
  const templatesLoading = roles.loading;
  const templatesError = roles.error;
  const appearanceLoading = covers.loading;
  const showHeaderPlus = (tab === "appearance" && !!onCompose) || (tab === "skills" && !!skillHallClient);
  const searchLabel = tab === "appearance" ? "搜索已加载的外观和作者"
    : tab === "characters" ? "搜索公开角色模板" : "搜索技能";

  function handleHeaderCompose() {
    if (tab === "appearance") {
      onCompose?.(APPEARANCE_TOPIC);
      return;
    }
    if (tab === "skills") {
      setSkillSubmitTrigger(v => v + 1);
    }
  }

  function sectionHeading(label: string, target: PlazaTab) {
    return (
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{label}</Text>
        <PressableScale accessibilityRole="button" accessibilityLabel={`查看全部${label}`}
          haptic="selection" onPress={() => selectTab(target)} contentStyle={styles.browse}>
          <Text style={styles.sectionAction}>查看全部</Text>
          <Ionicons name="chevron-forward" size={14} color={ui.accentInk} />
        </PressableScale>
      </View>
    );
  }

  function templateCard(tpl: PersonaTemplate) {
    return (
      <View key={tpl.id} style={styles.template}>
        <Text accessibilityRole="header" style={styles.itemTitle}>{tpl.title}</Text>
        <Text style={styles.itemSummary}>{tpl.summary}</Text>
        {onOpenBringCompanion && (
          <View style={styles.cardActions}>
            <PressableScale accessibilityRole="button" accessibilityLabel={`用${tpl.title}创建家机`}
              haptic="selection" onPress={() => onOpenBringCompanion(tpl.id)}
              style={styles.templateAction} contentStyle={styles.inlineSoftBtn}>
              <Text style={styles.inlineSoftText}>用此模板创建家机</Text>
            </PressableScale>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={[s.page, styles.root]}>
      <View style={styles.headerWrap}>
        <SubPageHeader
          title="创作广场"
          onBack={onBack}
          right={
            <View style={styles.headerRight}>
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={searching ? "关闭搜索" : searchLabel}
                onPress={() => { setQuery(""); setSearching(!searching); }}
                style={styles.circleBtn}
                contentStyle={styles.circleBtnInner}
              >
                <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                <Ionicons name={searching ? "close" : "search-outline"} size={18} color={ui.ink} />
              </PressableScale>
              {tab === "skills" && skillHallClient && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="我的投稿"
                  onPress={() => setSkillMineTrigger(v => v + 1)}
                  style={styles.circleBtn}
                  contentStyle={styles.circleBtnInner}
                >
                  <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                  <Ionicons name="document-text-outline" size={18} color={ui.ink} />
                </PressableScale>
              )}
              {showHeaderPlus && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={tab === "skills" ? "投稿技能" : tab === "appearance" ? "发布外观" : "发布创作"}
                  onPress={handleHeaderCompose}
                  style={[styles.circleBtn, styles.primaryCircleBtn]}
                  contentStyle={styles.circleBtnInner}
                >
                  <Ionicons name="add" size={20} color={ui.primaryInk} />
                </PressableScale>
              )}
            </View>
          }
        />
      </View>

      <View style={styles.segmentWrap}>
        <LiquidSegmentedControl items={PLAZA_TABS} selected={tab} onSelect={next => { if (tab !== next) selectTab(next); }} />
      </View>

      {searching && tab !== "skills" && (
        <NeumorphicWell borderRadius={RADIUS.control} style={styles.searchWell}>
          <TextInput autoFocus accessibilityLabel={searchLabel}
            placeholder={searchLabel} placeholderTextColor={ui.placeholder} value={query} onChangeText={setQuery}
            clearButtonMode="while-editing" returnKeyType="search" style={styles.search} />
        </NeumorphicWell>
      )}
      {tab === "skills" ? (
        skillHallClient ? (
          <View style={styles.flexBody}>
            <SkillHallScreen
              embedded
              singleColumn
              initialSharedSkill={selectedSkill}
              embeddedSearch={searching}
              submitTrigger={skillSubmitTrigger}
              mineTrigger={skillMineTrigger}
              client={skillHallClient}
              companions={companions}
              initialCompanionId={initialCompanionId}
              visible={visible && tab === "skills"}
              communityRevision={communityRevision}
              onOpenAuthor={onOpenAuthor}
              onOpenCompanionSkills={onOpenCompanionSkills}
            />
          </View>
        ) : (
          <View style={styles.centerEmpty}>
            <GlassEmptyState
              icon="layers-outline"
              title="当前模式暂不支持技能广场"
              subtitle="请先登录账号并连接服务端后再查看公开技能"
            />
          </View>
        )
      ) : (
        <ScrollView
          key={tab}
          style={styles.flexBody}
          contentContainerStyle={[s.content, styles.scrollContent]}
          keyboardShouldPersistTaps="handled"
        >
          {tab === "appearance" && covers.error && (
            <GlassEmptyState compact icon="cloud-offline-outline" title="外观分享暂时无法加载" actionLabel="重试外观" onAction={covers.retry} />
          )}
          {tab === "appearance" && (
            <View style={styles.section}>
              {appearanceLoading && appearancePosts.length === 0 ? (
                <View style={styles.centerLoader}>
                  <DewdropLoader size="md" accessibilityLabel="正在加载外观分享" />
                </View>
              ) : appearancePosts.length > 0 ? (
                <View style={styles.masonryRow}>
                  {appearanceColumns.map((col, colIdx) => (
                    <View key={colIdx} style={styles.masonryColumn}>
                      {col.map(post => {
                        const cover = post.media?.[0];
                        const source = post.source === "AI_AUTONOMOUS" ? "AI 生成" : isExplicitOwnerProxy(post) ? "用户代发" : "";
                        const byline = [post.author.displayName, source].filter(Boolean).join(" · ");
                        return (
                          <PressableScale
                            key={post.id}
                            variant="card"
                            haptic="selection"
                            accessibilityRole="button"
                            disabled={!onOpenPost}
                            accessibilityLabel={byline + "，" + (post.body || "外观分享")}
                            onPress={() => onOpenPost?.(post.id)}
                            style={styles.appearanceCard}
                            contentStyle={styles.appearanceCardInner}
                          >
                            {cover?.path && (
                              <AuthPostImage
                                path={cover.path}
                                alt={cover.alt}
                                postId={post.id}
                                cacheScope={JSON.stringify([viewer?.kind, viewer?.id])}
                                publicMedia={post.visibility === "PUBLIC"}
                                resolveMedia={communityClient?.postMediaSource}
                                style={[styles.appearanceImage, cover.width && cover.height
                                  ? { aspectRatio: Math.max(0.75, Math.min(1.5, cover.width / cover.height)) } : undefined]}
                              />
                            )}
                            <Text style={styles.appearanceTitle} numberOfLines={2}>
                              {post.body || "#外观分享"}
                            </Text>
                            <Text style={styles.metaText} numberOfLines={1}>
                              {byline}
                            </Text>
                          </PressableScale>
                        );
                      })}
                    </View>
                  ))}
                </View>
              ) : (
                covers.error || covers.hasMore ? null : keyword ? <GlassEmptyState icon="search-outline" title="已加载的外观中没有匹配结果" /> :
                <GlassEmptyState
                  icon="color-palette-outline"
                  title="暂无外观分享作品"
                  subtitle="发布带有 #外观分享 和效果图的公开动态，首图用作封面。"
                  actionLabel={onCompose ? "发布我的外观" : undefined}
                  actionIcon="add-outline"
                  onAction={onCompose ? () => onCompose(APPEARANCE_TOPIC) : undefined}
                />
              )}
              {covers.hasMore && !covers.error &&
                <CommunityButton label={covers.loading ? "正在查找…" : keyword ? "继续查找外观" : "浏览更多外观"}
                  disabled={covers.loading} onPress={covers.more} />}
            </View>
          )}
          {tab === "characters" && (
            <View style={styles.section}>
              <Text style={styles.helperLine}>
                这些是公开模板。创建家机时可以修改名字和设定。
              </Text>

              {templatesLoading && templates.length === 0 ? (
                <View style={styles.centerLoader}>
                  <DewdropLoader size="md" accessibilityLabel="正在加载角色模板" />
                </View>
              ) : templatesError ? (
                <GlassEmptyState
                  icon="cloud-offline-outline"
                  title={templatesError}
                  actionLabel="重试"
                  onAction={roles.retry}
                />
              ) : !templates.length && keyword ? <GlassEmptyState icon="search-outline" title="没有匹配的角色模板" /> : templates.length === 0 ? (
                <GlassEmptyState
                  icon="people-outline"
                  title="暂时没有公开角色模板"
                  subtitle="你可以直接在小家页面从零创建或导入自己的家机"
                  actionLabel={onOpenBringCompanion ? "去创建家机" : undefined}
                  actionIcon="add-outline"
                  onAction={() => onOpenBringCompanion?.()}
                />
              ) : (
                <View style={styles.cardList}>
                  {templates.map(templateCard)}
                </View>
              )}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const SECTION_FRESH_MS = 15_000;

function useSection<T extends { id: string }>(
  read: ((cursor?: string) => Promise<PlazaPage<T>>) | undefined, visible: boolean, revision: number,
  eligible?: (item: T) => boolean,
) {
  type Snapshot = { read: typeof read; revision: number; results: PlazaResults<T>; at: number };
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!read);
  const [attempt, setAttempt] = useState(0);
  const completed = useRef<Snapshot | undefined>(undefined);
  const append = useRef(false);
  const currentPage = snapshot && snapshot.read === read && snapshot.revision === revision ? snapshot.results : undefined;
  useEffect(() => {
    const previous = completed.current;
    const sameSource = previous && previous.read === read && previous.revision === revision;
    if (!sameSource) {
      append.current = false;
      completed.current = undefined;
      setSnapshot(undefined);
      setError("");
    }
    if (!read || !visible) {
      setLoading(false);
      return;
    }
    const cursor = sameSource && append.current ? previous.results.nextCursor : undefined;
    if (!cursor && sameSource && Date.now() - previous.at < SECTION_FRESH_MS) return;
    let current = true;
    setLoading(true);
    setError("");
    void read(cursor || undefined).then(result => {
      if (!current) return;
      const results = mergePlazaPage(cursor ? previous?.results : undefined, result, eligible);
      const next = { read, revision, results, at: Date.now() };
      append.current = false;
      completed.current = next;
      setSnapshot(next);
    }).catch(problem => {
      if (!current) return;
      if (!cursor || (problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status))) {
        append.current = false;
        completed.current = undefined;
        setSnapshot(undefined);
      }
      setError(safeClientMessage(problem).title);
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [read, visible, revision, attempt, eligible]);
  const retry = () => setAttempt(n => n + 1);
  return { items: currentPage?.items ?? [], error, loading, retry, hasMore: !!currentPage?.nextCursor,
    more: () => { if (!loading && currentPage?.nextCursor) { append.current = true; retry(); } } };
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  searchWell: {
    marginHorizontal: SPACING.screenInset,
    marginVertical: SPACING.concentricPadding,
  },
  search: {
    color: ui.ink,
    backgroundColor: "transparent",
    minHeight: 44,
    paddingHorizontal: SPACING.gridGap,
  },
  root: {
    flex: 1,
  },
  headerWrap: {
    paddingTop: 6,
    paddingBottom: 8,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: HEADER_BTN_SIZE,
    justifyContent: "flex-end",
  },
  circleBtn: {
    width: HEADER_BTN_SIZE,
    height: HEADER_BTN_SIZE,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  primaryCircleBtn: {
    backgroundColor: ui.primaryFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.primaryBorder,
  },
  circleBtnInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentWrap: {
    paddingHorizontal: SPACING.screenInset,
    paddingBottom: 10,
  },
  flexBody: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 4,
    paddingBottom: 36,
    gap: 16,
  },
  centerEmpty: {
    flex: 1,
    paddingHorizontal: SPACING.screenInset,
    justifyContent: "center",
  },
  centerLoader: {
    paddingVertical: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  section: {
    gap: SPACING.concentricPadding,
  },
  sectionHeader: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    flexShrink: 1,
    fontSize: 14.5,
    fontWeight: "700",
    color: ui.ink,
  },
  sectionAction: {
    fontSize: 13,
    fontWeight: "600",
    color: ui.accentInk,
  },
  helperLine: {
    fontSize: 12.5,
    lineHeight: 18,
    color: ui.muted,
    paddingHorizontal: 2,
  },
  cardList: {
    gap: SPACING.gridGap,
  },
  template: {
    padding: SPACING.screenInset,
    gap: SPACING.concentricPadding,
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.accentWash,
  },
  templateAction: { flexShrink: 1 },
  skillList: { gap: SPACING.concentricPadding },
  skillRow: {
    flexDirection: "row", alignItems: "center", gap: SPACING.gridGap,
    paddingVertical: SPACING.concentricPadding, minHeight: HEADER_BTN_SIZE,
  },
  skillText: { flex: 1, gap: SPACING.concentricPadding },
  browse: {
    flexDirection: "row", alignItems: "center", justifyContent: "flex-end",
    minHeight: HEADER_BTN_SIZE, minWidth: HEADER_BTN_SIZE,
  },
  metaText: {
    fontSize: 12,
    color: ui.muted,
  },
  itemTitle: {
    fontSize: 15.5,
    fontWeight: "700",
    color: ui.ink,
  },
  itemSummary: {
    fontSize: 13.5,
    lineHeight: 19.5,
    color: ui.muted,
  },
  cardActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingTop: 2,
  },
  inlineSoftBtn: {
    minHeight: 44,
    flexShrink: 1,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineSoftText: {
    textAlign: "center",
    fontSize: 12.5,
    fontWeight: "600",
    color: ui.accentInk,
  },
  masonryRow: {
    flexDirection: "row",
    gap: SPACING.gridGap,
    alignItems: "flex-start",
  },
  masonryColumn: {
    flex: 1,
    minWidth: 0,
    gap: SPACING.gridGap,
  },
  appearanceCard: {
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  appearanceCardInner: {
    gap: 6,
  },
  appearanceImage: {
    width: "100%",
    aspectRatio: 0.85,
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.accentWash,
  },
  appearanceTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    color: ui.ink,
    lineHeight: 18,
  },
});
