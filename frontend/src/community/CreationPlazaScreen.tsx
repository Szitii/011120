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

type PlazaTab = "featured" | "appearance" | "skills" | "characters";

const PLAZA_TABS = [
  { key: "featured", label: "总览" },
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
  const [tab, setTab] = useState<PlazaTab>("featured");
  const { width, fontScale } = useWindowDimensions();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedSkill, setSelectedSkill] = useState<SharedSkill>();
  const [composeSheetOpen, setComposeSheetOpen] = useState(false);
  const [skillSubmitTrigger, setSkillSubmitTrigger] = useState(0);
  const selectTab = (next: PlazaTab, skill?: SharedSkill) => {
    setQuery("");
    setSearching(false);
    setSelectedSkill(skill);
    setSkillSubmitTrigger(0);
    setTab(next);
  };
  const readTemplates = useMemo(() => listPersonaTemplates && (() => listPersonaTemplates()), [listPersonaTemplates]);
  const readSkills = useMemo(() => skillHallClient && (() => skillHallClient.listSharedSkills()), [skillHallClient]);
  const readPosts = useMemo(() => communityClient && viewer && (async (cursor?: string) => {
    const page = await communityClient.feed(viewer, { topic: APPEARANCE_TOPIC, cursor });
    return { items: page.items.filter(isAppearanceWork), nextCursor: page.nextCursor };
  }), [communityClient, viewer]);
  const roles = useSection(readTemplates, visible && (tab === "featured" || tab === "characters"), communityRevision);
  const skills = useSection(readSkills, visible && tab === "featured", communityRevision);
  const covers = useSection(readPosts, visible && (tab === "featured" || tab === "appearance"), communityRevision);
  const keyword = query.trim().normalize("NFKC").toLowerCase();
  const matches = (...parts: string[]) => parts.join(" ").normalize("NFKC").toLowerCase().includes(keyword);
  const templates = roles.items.filter(t => matches(t.title, t.summary));
  const featuredSkills = skills.items.filter(t => matches(t.title, t.summary));
  const appearancePosts = covers.items.filter(t => matches(t.body, t.author.displayName));
  const appearanceColumns: CommunityPost[][] = width / fontScale < 345 ? [[]] : [[], []];
  const displayed = tab === "featured" && !keyword ? appearancePosts.slice(0, 4) : appearancePosts;
  displayed.forEach((post, index) => appearanceColumns[index % appearanceColumns.length].push(post));
  const templatesLoading = roles.loading;
  const templatesError = roles.error;
  const appearanceLoading = covers.loading;
  const loadingAny = roles.loading || skills.loading || covers.loading;
  const noResults = !templates.length && !featuredSkills.length && !appearancePosts.length;
  const showHeaderPlus = (tab === "featured" && !!(onCompose || skillHallClient))
    || (tab === "appearance" && !!onCompose) || (tab === "skills" && !!skillHallClient);
  const searchLabel = tab === "appearance" ? "搜索已加载的外观和作者"
    : tab === "characters" ? "搜索公开角色模板" : tab === "skills" ? "搜索技能" : "搜索已加载的作品";

  function handleHeaderCompose() {
    if (tab === "featured") {
      if (composeChoices.length === 1) {
        composeChoices[0].onPress();
        return;
      }
      setComposeSheetOpen(true);
      return;
    }
    if (tab === "appearance") {
      onCompose?.(APPEARANCE_TOPIC);
      return;
    }
    if (tab === "skills") {
      setSkillSubmitTrigger(v => v + 1);
    }
  }

  const composeChoices: GlassAction[] = [
    ...(onCompose ? [{
      key: "appearance",
      label: "发布外观",
      icon: "color-palette-outline" as const,
      onPress: () => {
        onCompose(APPEARANCE_TOPIC);
      },
    }] : []),
    ...(skillHallClient ? [{
      key: "skill",
      label: "投稿技能",
      icon: "layers-outline" as const,
      onPress: () => {
        selectTab("skills");
        setSkillSubmitTrigger(v => v + 1);
      },
    }] : []),
  ];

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
        <Text style={styles.itemSummary} numberOfLines={tab === "featured" ? 3 : undefined}>{tpl.summary}</Text>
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

      {searching && tab !== "skills" && <TextInput autoFocus accessibilityLabel={searchLabel}
        placeholder={searchLabel} placeholderTextColor={ui.placeholder} value={query} onChangeText={setQuery}
        clearButtonMode="while-editing" returnKeyType="search" style={styles.search} />}
      {tab === "skills" ? (
        skillHallClient ? (
          <View style={styles.flexBody}>
            <SkillHallScreen
              embedded
              singleColumn
              initialSharedSkill={selectedSkill}
              embeddedSearch={searching}
              submitTrigger={skillSubmitTrigger}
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
          {(tab === "featured" || tab === "appearance") && covers.error && (
            <GlassEmptyState compact icon="cloud-offline-outline" title="外观分享暂时无法加载" actionLabel="重试外观" onAction={covers.retry} />
          )}
          {tab === "featured" && <>
            {skills.error && <GlassEmptyState compact icon="cloud-offline-outline" title="技能暂时无法加载" actionLabel="重试技能" onAction={skills.retry} />}
            {roles.error && <GlassEmptyState compact icon="cloud-offline-outline" title="模板暂时无法加载" actionLabel="重试模板" onAction={roles.retry} />}
            {loadingAny && noResults && <DewdropLoader size="sm" accessibilityLabel="正在读取作品" />}
            {!loadingAny && noResults && !covers.hasMore && !skills.error && !roles.error && !covers.error &&
              <GlassEmptyState icon="albums-outline" title={keyword ? "没有匹配的作品" : "暂时没有公开作品"} />}
          </>}
          {(tab === "appearance" || (tab === "featured" && (appearancePosts.length > 0 || covers.hasMore))) && (
            <View style={styles.section}>
              {tab === "featured" && sectionHeading("外观分享", "appearance")}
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
                  actionLabel={onOpenTopic ? "浏览 #外观分享" : undefined}
                  actionIcon="pricetag-outline"
                  onAction={onOpenTopic ? () => onOpenTopic(APPEARANCE_TOPIC) : undefined}
                />
              )}
              {covers.hasMore && !covers.error && (tab === "appearance" || keyword || !appearancePosts.length) &&
                <CommunityButton label={covers.loading ? "正在查找…" : keyword ? "继续查找外观" : "浏览更多外观"}
                  disabled={covers.loading} onPress={covers.more} />}
            </View>
          )}

          {tab === "featured" && featuredSkills.length > 0 && (
            <View style={styles.section}>
              {sectionHeading("公开技能", "skills")}
              <View style={styles.skillList}>
                {(keyword ? featuredSkills : featuredSkills.slice(0, 3)).map(skill => (
                  <PressableScale key={skill.id} accessibilityRole="button" haptic="selection"
                    onPress={() => selectTab("skills", skill)} contentStyle={styles.skillRow}>
                    <View style={styles.skillText}>
                      <Text style={styles.itemTitle}>{skill.title}</Text>
                      <Text style={styles.itemSummary} numberOfLines={2}>{skill.summary}</Text>
                      <Text style={styles.metaText}>{skill.usedBy} 个家机在用</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={ui.secondaryIcon} />
                  </PressableScale>
                ))}
              </View>
            </View>
          )}
          {tab === "featured" && templates.length > 0 && (
            <View style={styles.section}>
              {sectionHeading("公开角色模板", "characters")}
              <View style={styles.cardList}>
                {(keyword ? templates : templates.slice(0, 3)).map(templateCard)}
              </View>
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

      <BottomSheet
        glass
        visible={composeSheetOpen}
        onClose={() => setComposeSheetOpen(false)}
        title="选择创作类型"
      >
        {dismiss => <GlassActionGroups main={composeChoices.map(action => ({
          ...action, onPress: () => dismiss(action.onPress),
        }))} />}
      </BottomSheet>

    </View>
  );
}

const SECTION_FRESH_MS = 15_000;

function useSection<T extends { id: string }>(
  read: ((cursor?: string) => Promise<PlazaPage<T>>) | undefined, visible: boolean, revision: number,
) {
  type Snapshot = { read: typeof read; revision: number; results: PlazaResults<T>; at: number };
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!read);
  const [attempt, setAttempt] = useState(0);
  const completed = useRef<Snapshot | undefined>(undefined);
  const append = useRef(false);
  const currentPage = snapshot?.read === read && snapshot?.revision === revision ? snapshot.results : undefined;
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
    void read(cursor ?? undefined).then(result => {
      if (!current) return;
      const results = mergePlazaPage(cursor ? previous?.results : undefined, result);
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
  }, [read, visible, revision, attempt]);
  const retry = () => setAttempt(n => n + 1);
  return { items: currentPage?.items ?? [], error, loading, retry, hasMore: !!currentPage?.nextCursor,
    more: () => { if (!loading && currentPage?.nextCursor) { append.current = true; retry(); } } };
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  search: {
    color: ui.ink, backgroundColor: ui.accentWash, minHeight: 44,
    marginHorizontal: SPACING.screenInset, marginVertical: SPACING.concentricPadding,
    paddingHorizontal: SPACING.gridGap, borderRadius: RADIUS.control,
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
