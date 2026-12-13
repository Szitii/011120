import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PersonaTemplate, SharedSkill } from "../../../contracts/chat";
import { safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { PressableScale } from "../components/PressableScale";
import { SubPageHeader } from "../components/SubPageHeader";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { OwnerCompanionSummary } from "../contracts";
import { useCommunityStyles } from "./components";
import { SkillHallScreen } from "./SkillHallScreen";
import type { SkillHallClient } from "./skill-hall";

type PlazaTab = "featured" | "appearance" | "skills" | "characters";

const PLAZA_TABS = [
  { key: "featured", label: "精选" },
  { key: "appearance", label: "外观" },
  { key: "skills", label: "技能" },
  { key: "characters", label: "角色" },
] as const;

export function CreationPlazaScreen({
  visible,
  communityRevision,
  companions,
  initialCompanionId,
  skillHallClient,
  listPersonaTemplates,
  onBack,
  onOpenSearch,
  onCompose,
  onOpenTopic,
  onOpenAuthor,
  onOpenCompanionSkills,
  onOpenBringCompanion,
}: {
  visible: boolean;
  communityRevision: number;
  companions: OwnerCompanionSummary[];
  initialCompanionId?: string;
  skillHallClient?: SkillHallClient;
  listPersonaTemplates?: () => Promise<{ items: PersonaTemplate[] }>;
  onBack: () => void;
  onOpenSearch?: () => void;
  onCompose?: (topic?: string) => void;
  onOpenTopic?: (topic: string) => void;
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
  }, [listPersonaTemplates, skillHallClient]);

  useEffect(() => {
    if (!visible) return;
    void loadData();
  }, [visible, communityRevision, loadData]);

  const loadingAny = templatesLoading || skillsLoading;
  const featuredEmpty = !loadingAny && featuredSkills.length === 0 && templates.length === 0;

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
              {onCompose && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="发布创作动态"
                  onPress={() => onCompose(tab === "appearance" ? "外观分享" : undefined)}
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
                  <View style={styles.skeletonCard}>
                    <View style={[styles.skeletonLine, styles.skeletonShort]} />
                    <View style={styles.skeletonLine} />
                    <View style={[styles.skeletonLine, styles.skeletonMedium]} />
                  </View>
                  <View style={styles.skeletonCard}>
                    <View style={[styles.skeletonLine, styles.skeletonShort]} />
                    <View style={styles.skeletonLine} />
                  </View>
                </View>
              ) : featuredEmpty ? (
                <GlassEmptyState
                  icon="sparkles-outline"
                  title={skillsError || templatesError || "还没有公开创作内容"}
                  subtitle="可以去技能页投稿自写技能，或发帖带上 #外观分享、#晒小家 与大家交流"
                  actionLabel={onCompose ? "去发布第一条" : "重试加载"}
                  actionIcon={onCompose ? "add-outline" : "refresh-outline"}
                  onAction={() => {
                    if (onCompose) {
                      onCompose("晒小家");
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
                            contentStyle={[s.card, styles.singleActionCard]}
                          >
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
                          <View key={tpl.id} style={[s.card, styles.singleActionCard]}>
                            <View style={styles.badgeRow}>
                              <Text style={styles.badgeText}>公开模板</Text>
                              <Text style={styles.metaText}>仅作新建起点，不涉私人家机</Text>
                            </View>
                            <Text style={styles.itemTitle} numberOfLines={1}>{tpl.title}</Text>
                            <Text style={styles.itemSummary} numberOfLines={2}>{tpl.summary}</Text>
                            {onOpenBringCompanion && (
                              <View style={styles.cardActions}>
                                <PressableScale
                                  haptic="selection"
                                  onPress={onOpenBringCompanion}
                                  style={styles.inlinePrimaryBtn}
                                >
                                  <Text style={styles.inlinePrimaryText}>用此模板创建家机</Text>
                                </PressableScale>
                              </View>
                            )}
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>小家与外观话题</Text>
                    <View style={styles.topicRow}>
                      {(["晒小家", "外观分享", "小家教程", "小家求助"] as const).map(topic => (
                        <PressableScale
                          key={topic}
                          haptic="selection"
                          onPress={() => onOpenTopic?.(topic)}
                          style={styles.topicChip}
                        >
                          <Text style={styles.topicChipText}>#{topic}</Text>
                        </PressableScale>
                      ))}
                    </View>
                  </View>
                </>
              )}
            </>
          )}

          {tab === "appearance" && (
            <View style={styles.section}>
              <GlassEmptyState
                icon="color-palette-outline"
                title="暂无官方外观包上架"
                subtitle="目前可在社区通过 #外观分享 与 #晒小家 浏览大家的小家搭配与装修灵感"
                actionLabel={onOpenTopic ? "浏览 #外观分享" : onCompose ? "发布外观分享" : undefined}
                actionIcon={onOpenTopic ? "pricetag-outline" : "add-outline"}
                onAction={onOpenTopic ? () => onOpenTopic("外观分享") : onCompose ? () => onCompose("外观分享") : undefined}
              />
              {onCompose && (
                <View style={styles.appearanceGuide}>
                  <PressableScale
                    haptic="selection"
                    onPress={() => onCompose("外观分享")}
                    style={styles.secondaryWideBtn}
                  >
                    <Ionicons name="add-circle-outline" size={16} color={ui.accentInk} />
                    <Text style={styles.secondaryWideText}>带 #外观分享 发一条动态</Text>
                  </PressableScale>
                </View>
              )}
            </View>
          )}

          {tab === "characters" && (
            <View style={styles.section}>
              <View style={styles.boundaryNote}>
                <Ionicons name="shield-checkmark-outline" size={15} color={ui.accentInk} />
                <Text style={styles.boundaryNoteText}>
                  此处仅展示平台公开人设模板，用于新建家机起点；私人家机主页不提供复制或同款功能。
                </Text>
              </View>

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
                    <View key={tpl.id} style={[s.card, styles.singleActionCard]}>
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
                            style={styles.inlinePrimaryBtn}
                          >
                            <Text style={styles.inlinePrimaryText}>用此模板创建家机</Text>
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
    </View>
  );
}

const HEADER_BTN_SIZE = 38;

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
  skeletonCard: {
    borderRadius: RADIUS.cardOuter,
    padding: 16,
    gap: 10,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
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
  cardList: {
    gap: SPACING.gridGap,
  },
  singleActionCard: {
    borderRadius: RADIUS.cardOuter,
    padding: 15,
    gap: 8,
    shadowOpacity: 0,
    elevation: 0,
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
  inlinePrimaryBtn: {
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.primaryFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.primaryBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  inlinePrimaryText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: ui.primaryInk,
  },
  topicRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  topicChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
    alignItems: "center",
    justifyContent: "center",
  },
  topicChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: ui.accentInk,
  },
  appearanceGuide: {
    alignItems: "center",
  },
  secondaryWideBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  secondaryWideText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: ui.accentInk,
  },
  boundaryNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 12,
    borderRadius: RADIUS.cardInner,
    backgroundColor: ui.accentWash,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.line,
  },
  boundaryNoteText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: ui.muted,
  },
});
