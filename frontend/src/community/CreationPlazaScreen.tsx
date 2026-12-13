import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PersonaTemplate, SharedSkill } from "../../../contracts/chat";
import type { ActorContext, CommunityPost } from "../../../contracts/community";
import { safeClientMessage } from "../adapters/real-api";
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
import { AuthPostImage, useCommunityStyles } from "./components";
import { SkillHallScreen } from "./SkillHallScreen";
import type { SkillHallClient } from "./skill-hall";

type PlazaTab = "featured" | "appearance" | "skills" | "characters";

const PLAZA_TABS = [
  { key: "featured", label: "精选" },
  { key: "appearance", label: "外观" },
  { key: "skills", label: "技能" },
  { key: "characters", label: "角色" },
] as const;

const HEADER_BTN_SIZE = 38;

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
  onOpenSearch,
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
  onOpenSearch?: () => void;
  onCompose?: (topic?: string) => void;
  onOpenTopic?: (topic: string) => void;
  onOpenPost?: (postId: string) => void;
  onOpenAuthor: (actorId: string) => void;
  onOpenCompanionSkills?: (companionId: string) => void;
  onOpenBringCompanion?: () => void;
}) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [tab, setTab] = useState<PlazaTab>("featured");
  const [templates, setTemplates] = useState<PersonaTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(Boolean(listPersonaTemplates));
  const [templatesError, setTemplatesError] = useState("");
  const [featuredSkills, setFeaturedSkills] = useState<SharedSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(Boolean(skillHallClient));
  const [skillsError, setSkillsError] = useState("");
  const [appearancePosts, setAppearancePosts] = useState<CommunityPost[]>([]);
  const [appearanceLoading, setAppearanceLoading] = useState(Boolean(communityClient && viewer));
  const [composeSheetOpen, setComposeSheetOpen] = useState(false);
  const [characterGuideOpen, setCharacterGuideOpen] = useState(false);
  const [skillSubmitTrigger, setSkillSubmitTrigger] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const loadData = useCallback(async () => {
    if (listPersonaTemplates) {
      setTemplatesLoading(true);
      setTemplatesError("");
      try {
        const res = await listPersonaTemplates();
        if (alive.current) setTemplates(res.items ?? []);
      } catch (err) {
        if (alive.current) setTemplatesError(safeClientMessage(err).title || "暂时读取不到公开角色模板");
      } finally {
        if (alive.current) setTemplatesLoading(false);
      }
    } else {
      setTemplatesLoading(false);
    }

    if (skillHallClient) {
      setSkillsLoading(true);
      setSkillsError("");
      try {
        const res = await skillHallClient.listSharedSkills();
        if (alive.current) setFeaturedSkills(res.items ?? []);
      } catch (err) {
        if (alive.current) setSkillsError(safeClientMessage(err).title || "暂时读取不到广场技能");
      } finally {
        if (alive.current) setSkillsLoading(false);
      }
    } else {
      setSkillsLoading(false);
    }

    if (communityClient && viewer) {
      setAppearanceLoading(true);
      try {
        const res = await communityClient.feed(viewer, { topic: "外观分享" });
        if (alive.current) {
          setAppearancePosts((res.items ?? []).filter(post => (post.media?.length ?? 0) > 0));
        }
      } catch {
        if (alive.current) setAppearancePosts([]);
      } finally {
        if (alive.current) setAppearanceLoading(false);
      }
    } else {
      setAppearanceLoading(false);
    }
  }, [communityClient, listPersonaTemplates, skillHallClient, viewer]);

  useEffect(() => {
    if (!visible) return;
    void loadData();
  }, [visible, communityRevision, loadData]);

  const appearanceColumns = useMemo<[CommunityPost[], CommunityPost[]]>(() => {
    const cols: [CommunityPost[], CommunityPost[]] = [[], []];
    appearancePosts.forEach((post, idx) => cols[idx % 2]!.push(post));
    return cols;
  }, [appearancePosts]);

  function handleHeaderCompose() {
    if (tab === "featured") {
      setComposeSheetOpen(true);
      return;
    }
    if (tab === "appearance") {
      onCompose?.("外观分享");
      return;
    }
    if (tab === "skills") {
      setSkillSubmitTrigger(v => v + 1);
      return;
    }
    setCharacterGuideOpen(true);
  }

  const composeChoices: GlassAction[] = [
    ...(onCompose ? [{
      key: "appearance",
      label: "发布外观",
      icon: "color-palette-outline" as const,
      onPress: () => {
        setComposeSheetOpen(false);
        onCompose("外观分享");
      },
    }] : []),
    ...(skillHallClient ? [{
      key: "skill",
      label: "投稿技能",
      icon: "layers-outline" as const,
      onPress: () => {
        setComposeSheetOpen(false);
        setTab("skills");
        setSkillSubmitTrigger(v => v + 1);
      },
    }] : []),
    {
      key: "character",
      label: "发布角色模板",
      icon: "people-outline" as const,
      onPress: () => {
        setComposeSheetOpen(false);
        setCharacterGuideOpen(true);
      },
    },
  ];

  const loadingAny = templatesLoading || skillsLoading;
  const featuredEmpty = !loadingAny && featuredSkills.length === 0 && templates.length === 0;
  const showHeaderPlus = Boolean(
    onCompose || skillHallClient || onOpenBringCompanion || tab === "featured" || tab === "characters",
  );

  return (
    <View style={[s.page, styles.root]}>
      <View style={styles.headerWrap}>
        <SubPageHeader
          title="创作广场"
          onBack={onBack}
          right={
            <View style={styles.headerRight}>
              {onOpenSearch && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="搜索创作与话题"
                  onPress={onOpenSearch}
                  style={styles.circleBtn}
                  contentStyle={styles.circleBtnInner}
                >
                  <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                  <Ionicons name="search-outline" size={18} color={ui.ink} />
                </PressableScale>
              )}
              {showHeaderPlus && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="发布创作"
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
        <LiquidSegmentedControl items={PLAZA_TABS} selected={tab} onSelect={setTab} />
      </View>

      {tab === "skills" ? (
        skillHallClient ? (
          <View style={styles.flexBody}>
            <SkillHallScreen
              embedded
              singleColumn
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
          style={styles.flexBody}
          contentContainerStyle={[s.content, styles.scrollContent]}
          keyboardShouldPersistTaps="handled"
        >
          {tab === "featured" && (
            <>
              {loadingAny && featuredSkills.length === 0 && templates.length === 0 ? (
                <View style={styles.skeletonStack}>
                  <View style={styles.loaderHeader}>
                    <DewdropLoader size="sm" accessibilityLabel="正在加载创作广场" />
                    <Text style={styles.loaderCaption}>正在同步公开创作资源…</Text>
                  </View>
                  <View style={styles.glassCard}>
                    <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
                    <View style={[styles.skeletonLine, styles.skeletonShort]} />
                    <View style={styles.skeletonLine} />
                    <View style={[styles.skeletonLine, styles.skeletonMedium]} />
                  </View>
                  <View style={styles.glassCard}>
                    <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
                    <View style={[styles.skeletonLine, styles.skeletonShort]} />
                    <View style={styles.skeletonLine} />
                  </View>
                </View>
              ) : featuredEmpty ? (
                <GlassEmptyState
                  icon="sparkles-outline"
                  title={skillsError || templatesError || "还没有公开创作内容"}
                  subtitle="点击右上角 + 可发布外观、投稿技能或查看公开角色模板"
                  actionLabel={onCompose ? "去发布第一条" : "重试加载"}
                  actionIcon={onCompose ? "add-outline" : "refresh-outline"}
                  onAction={() => {
                    if (onCompose) {
                      setComposeSheetOpen(true);
                    } else {
                      void loadData();
                    }
                  }}
                />
              ) : (
                <>
                  {featuredSkills.length > 0 && (
                    <View style={styles.section}>
                      <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>公开技能</Text>
                        <PressableScale haptic="selection" onPress={() => setTab("skills")}>
                          <Text style={styles.sectionAction}>查看全部</Text>
                        </PressableScale>
                      </View>
                      <View style={styles.cardList}>
                        {featuredSkills.slice(0, 3).map(skill => (
                          <PressableScale
                            key={skill.id}
                            variant="card"
                            haptic="selection"
                            onPress={() => setTab("skills")}
                            style={styles.glassCardPress}
                            contentStyle={styles.glassCard}
                          >
                            <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
                            <View style={styles.badgeRow}>
                              <Text style={styles.badgeText}>公开技能</Text>
                              <Text style={styles.metaText}>{skill.usedBy} 个家机在用</Text>
                            </View>
                            <Text style={styles.itemTitle} numberOfLines={1}>{skill.title}</Text>
                            <Text style={styles.itemSummary} numberOfLines={2}>{skill.summary}</Text>
                          </PressableScale>
                        ))}
                      </View>
                    </View>
                  )}

                  {templates.length > 0 && (
                    <View style={styles.section}>
                      <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>公开角色模板</Text>
                        <PressableScale haptic="selection" onPress={() => setTab("characters")}>
                          <Text style={styles.sectionAction}>查看全部</Text>
                        </PressableScale>
                      </View>
                      <View style={styles.cardList}>
                        {templates.slice(0, 3).map(tpl => (
                          <View key={tpl.id} style={styles.glassCard}>
                            <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
                            <View style={styles.badgeRow}>
                              <Text style={styles.badgeText}>公开模板</Text>
                            </View>
                            <Text style={styles.itemTitle} numberOfLines={1}>{tpl.title}</Text>
                            <Text style={styles.itemSummary} numberOfLines={2}>{tpl.summary}</Text>
                            {onOpenBringCompanion && (
                              <View style={styles.cardActions}>
                                <PressableScale
                                  haptic="selection"
                                  onPress={onOpenBringCompanion}
                                  style={styles.inlineSoftBtn}
                                >
                                  <Text style={styles.inlineSoftText}>用此模板创建家机</Text>
                                </PressableScale>
                              </View>
                            )}
                          </View>
                        ))}
                      </View>
                    </View>
                  )}
                </>
              )}
            </>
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
                        return (
                          <PressableScale
                            key={post.id}
                            variant="card"
                            haptic="selection"
                            onPress={() => onOpenPost?.(post.id)}
                            style={styles.appearanceCard}
                            contentStyle={styles.appearanceCardInner}
                          >
                            {cover?.path && (
                              <AuthPostImage
                                path={cover.path}
                                alt={cover.alt}
                                postId={post.id}
                                publicMedia={post.visibility === "PUBLIC"}
                                resolveMedia={communityClient?.postMediaSource}
                                style={styles.appearanceImage}
                              />
                            )}
                            <Text style={styles.appearanceTitle} numberOfLines={2}>
                              {post.body || "#外观分享"}
                            </Text>
                            <Text style={styles.metaText} numberOfLines={1}>
                              {post.author.displayName}
                            </Text>
                          </PressableScale>
                        );
                      })}
                    </View>
                  ))}
                </View>
              ) : (
                <GlassEmptyState
                  icon="color-palette-outline"
                  title="暂无外观分享作品"
                  subtitle="带上 #外观分享 与实机效果图发一条动态，就会展示在这里"
                  actionLabel={onOpenTopic ? "浏览 #外观分享" : undefined}
                  actionIcon="pricetag-outline"
                  onAction={onOpenTopic ? () => onOpenTopic("外观分享") : undefined}
                />
              )}
            </View>
          )}

          {tab === "characters" && (
            <View style={styles.section}>
              <Text style={styles.helperLine}>
                仅展示平台公开人设模板，用于新建家机起点；私人家机不提供复制或同款功能。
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
                  onAction={() => void loadData()}
                />
              ) : templates.length === 0 ? (
                <GlassEmptyState
                  icon="people-outline"
                  title="暂时没有公开角色模板"
                  subtitle="你可以直接在小家页面从零创建或导入自己的家机"
                  actionLabel={onOpenBringCompanion ? "去创建家机" : undefined}
                  actionIcon="add-outline"
                  onAction={onOpenBringCompanion}
                />
              ) : (
                <View style={styles.cardList}>
                  {templates.map(tpl => (
                    <View key={tpl.id} style={styles.glassCard}>
                      <LiquidGlassSurface glass variant="sheet" borderRadius={RADIUS.cardOuter} style={StyleSheet.absoluteFill} />
                      <View style={styles.badgeRow}>
                        <Text style={styles.badgeText}>公开模板</Text>
                        <Text style={styles.metaText}>可自定义名称</Text>
                      </View>
                      <Text style={styles.itemTitle} numberOfLines={1}>{tpl.title}</Text>
                      <Text style={styles.itemSummary} numberOfLines={3}>{tpl.summary}</Text>
                      {onOpenBringCompanion && (
                        <View style={styles.cardActions}>
                          <PressableScale
                            haptic="selection"
                            onPress={onOpenBringCompanion}
                            style={styles.inlineSoftBtn}
                          >
                            <Text style={styles.inlineSoftText}>用此模板创建家机</Text>
                          </PressableScale>
                        </View>
                      )}
                    </View>
                  ))}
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
        <GlassActionGroups main={composeChoices} />
      </BottomSheet>

      <BottomSheet
        glass
        visible={characterGuideOpen}
        onClose={() => setCharacterGuideOpen(false)}
        title="公开角色模板"
      >
        <View style={styles.guideSheetBody}>
          <Text style={styles.itemSummary}>
            目前广场仅开放平台审核的公开人设模板作为新建起点；你的私人家机设定与记忆均严格受保护，不支持从个人主页被复制或同款。
          </Text>
          {onOpenBringCompanion && (
            <PressableScale
              haptic="selection"
              onPress={() => {
                setCharacterGuideOpen(false);
                onOpenBringCompanion();
              }}
              style={styles.guidePrimaryBtn}
            >
              <Text style={styles.guidePrimaryText}>去创建或导入家机</Text>
            </PressableScale>
          )}
        </View>
      </BottomSheet>
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  root: {
    flex: 1,
  },
  headerWrap: {
    paddingHorizontal: SPACING.screenInset,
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
  skeletonStack: {
    gap: 12,
  },
  loaderHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  loaderCaption: {
    fontSize: 13,
    color: ui.muted,
  },
  skeletonLine: {
    height: 12,
    borderRadius: RADIUS.chip,
    backgroundColor: ui.accentWash,
    width: "88%",
  },
  skeletonShort: {
    width: "34%",
    height: 10,
  },
  skeletonMedium: {
    width: "62%",
  },
  section: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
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
  glassCardPress: {
    borderRadius: RADIUS.cardOuter,
    overflow: "hidden",
  },
  glassCard: {
    borderRadius: RADIUS.cardOuter,
    padding: 15,
    gap: 8,
    overflow: "hidden",
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
    color: ui.accentInk,
    backgroundColor: ui.accentWash,
    borderRadius: RADIUS.chip,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: "hidden",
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
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineSoftText: {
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
  guideSheetBody: {
    gap: 16,
    paddingBottom: 12,
  },
  guidePrimaryBtn: {
    minHeight: 42,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.primaryFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.primaryBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  guidePrimaryText: {
    fontSize: 14,
    fontWeight: "700",
    color: ui.primaryInk,
  },
});
