import { APPEARANCE_TOPIC, isAppearanceWork, mergePlazaPage, singleColumnPlaza, type PlazaPage, type PlazaResults } from "./creation";
import { isExplicitOwnerProxy } from "./postSource";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PersonaTemplate } from "../../../contracts/chat";
import type { ActorContext, CommunityPost } from "../../../contracts/community";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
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
import { OFFICIAL_ROOM_ART, type OfficialRoomArtwork } from "../home/roomOfficialArtwork";
import { ROOM_SLOTS } from "../room/roomSlots";
import { SkillHallScreen } from "./SkillHallScreen";
import type { SkillHallClient } from "./skill-hall";

type PlazaTab = "appearance" | "skills" | "characters";
type AppearanceFilter = "all" | "looks" | "window" | "rug" | "art" | "furniture";

const APPEARANCE_FILTERS: readonly { id: AppearanceFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "looks", label: "整套搭配" },
  { id: "window", label: "窗户" },
  { id: "rug", label: "地毯" },
  { id: "art", label: "挂画" },
  { id: "furniture", label: "家具" },
];

function slotAsset(id: string): number {
  return ROOM_SLOTS.find(slot => slot.id === id)!.source;
}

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
  onPreviewHomeLayout,
  onPreviewOfficialArtwork,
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
  onPreviewHomeLayout?: () => void;
  onPreviewOfficialArtwork?: (work: OfficialRoomArtwork) => void;
  onOpenPost?: (postId: string) => void;
  onOpenAuthor: (actorId: string) => void;
  onOpenCompanionSkills?: (companionId: string) => void;
  onOpenBringCompanion?: (templateId?: string) => void;
}) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [tab, setTab] = useState<PlazaTab>("appearance");
  const [appearanceFilter, setAppearanceFilter] = useState<AppearanceFilter>("all");
  const { width, fontScale } = useWindowDimensions();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [skillSubmitTrigger, setSkillSubmitTrigger] = useState(0);
  const [skillMineTrigger, setSkillMineTrigger] = useState(0);
  const selectTab = (next: PlazaTab) => {
    setQuery("");
    setSearching(false);
    setSkillMineTrigger(0);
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
  const appearanceColumns: CommunityPost[][] = singleColumnPlaza(width, fontScale) ? [[]] : [[], []];
  appearancePosts.forEach((post, index) => appearanceColumns[index % appearanceColumns.length].push(post));
  const templatesLoading = roles.loading;
  const templatesError = roles.error;
  const appearanceLoading = covers.loading;
  const showHeaderPlus = (tab === "appearance" && !!onCompose) || (tab === "skills" && !!skillHallClient && companions.length > 0);
  const canSearch = tab === "skills" ? !!skillHallClient : tab === "characters" ? !!listPersonaTemplates : !!readPosts;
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

  function templateCard(tpl: PersonaTemplate) {
    const content = <View style={styles.templateBody}>
      <Text style={styles.itemTitle}>{tpl.title}</Text>
      <Text style={styles.itemSummary}>{tpl.summary}</Text>
    </View>;
    if (!onOpenBringCompanion) return <View key={tpl.id} style={styles.template}>{content}</View>;
    return (
      <PressableScale key={tpl.id} accessibilityRole="button"
        accessibilityLabel={`${tpl.title}，${tpl.summary}，用此模板创建家机`}
        haptic="selection" onPress={() => onOpenBringCompanion(tpl.id)}
        contentStyle={styles.template}>
        {content}
        <Ionicons name="chevron-forward" size={16} color={ui.muted} />
      </PressableScale>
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
              {canSearch && <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={searching ? "关闭搜索" : searchLabel}
                onPress={() => { setQuery(""); setSearching(!searching); }}
                style={styles.circleBtn}
                contentStyle={styles.circleBtnInner}
              >
                <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
                <Ionicons name={searching ? "close" : "search-outline"} size={18} color={ui.ink} />
              </PressableScale>}
              {tab === "skills" && skillHallClient && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel="我的投稿"
                  onPress={() => { setSearching(false); setSkillMineTrigger(v => v + 1); }}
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

      {canSearch && searching && tab !== "skills" && (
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
              subtitle={viewer?.kind === "COMPANION" ? "请切换到用户身份后再试。" : undefined}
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
          {tab === "appearance" && (() => {
            const officialItems = [
              {
                id: "official-simple",
                title: "简约小家",
                slotLabel: "整套搭配",
                filter: "looks" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_sofa"),
                onTry: onPreviewHomeLayout,
              },
              {
                id: "official-moon",
                title: OFFICIAL_ROOM_ART.moon.title,
                slotLabel: "窗户",
                filter: "window" as AppearanceFilter,
                author: "官方",
                image: OFFICIAL_ROOM_ART.moon.sources.slot_window,
                onTry: onPreviewOfficialArtwork ? () => onPreviewOfficialArtwork("moon") : undefined,
              },
              {
                id: "official-morning",
                title: OFFICIAL_ROOM_ART.morning.title,
                slotLabel: "整套搭配",
                filter: "looks" as AppearanceFilter,
                author: "官方",
                image: OFFICIAL_ROOM_ART.morning.sources.slot_window,
                onTry: onPreviewOfficialArtwork ? () => onPreviewOfficialArtwork("morning") : undefined,
              },
              {
                id: "official-window",
                title: "经典暖阳窗",
                slotLabel: "窗户",
                filter: "window" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_window"),
                onTry: onPreviewHomeLayout,
              },
              {
                id: "official-rug",
                title: "云朵绒毯",
                slotLabel: "地毯",
                filter: "rug" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_rug"),
                onTry: onPreviewHomeLayout,
              },
              {
                id: "official-art-left",
                title: "山岚挂画",
                slotLabel: "挂画",
                filter: "art" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_art_left"),
                onTry: onPreviewHomeLayout,
              },
              {
                id: "official-sofa",
                title: "米白布艺沙发",
                slotLabel: "家具",
                filter: "furniture" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_sofa"),
                onTry: onPreviewHomeLayout,
              },
              {
                id: "official-cabinet",
                title: "黑胶唱片边柜",
                slotLabel: "家具",
                filter: "furniture" as AppearanceFilter,
                author: "官方",
                image: slotAsset("slot_cabinet"),
                onTry: onPreviewHomeLayout,
              },
            ].filter(item =>
              (appearanceFilter === "all" || item.filter === appearanceFilter)
              && matches(item.title, item.slotLabel, "官方免费小家素材"),
            );
            const officialColumns = [
              officialItems.filter((_, idx) => idx % 2 === 0),
              officialItems.filter((_, idx) => idx % 2 === 1),
            ];
            return (
              <View style={styles.section}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {APPEARANCE_FILTERS.map(item => (
                    <CommunityButton
                      key={item.id}
                      label={item.label}
                      selected={appearanceFilter === item.id}
                      onPress={() => setAppearanceFilter(item.id)}
                    />
                  ))}
                </ScrollView>
                {officialItems.length > 0 && (
                  <View style={styles.masonryRow}>
                    {officialColumns.map((col, colIdx) => (
                      <View key={colIdx} style={styles.masonryColumn}>
                        {col.map(item => (
                          <PressableScale
                            key={item.id}
                            variant="card"
                            haptic="selection"
                            accessibilityRole="button"
                            disabled={!item.onTry}
                            accessibilityLabel={`${item.title}，${item.slotLabel}，${item.author}`}
                            onPress={item.onTry}
                            style={styles.appearanceCard}
                            contentStyle={styles.appearanceCardInner}
                          >
                            <View style={styles.officialCoverBox}>
                              <Image source={item.image} style={styles.officialCoverImg} contentFit="contain"
                                transition={0} cachePolicy="memory-disk" />
                              <View style={[styles.slotTag, { backgroundColor: ui.readingSurface }]}>
                                <Text style={[styles.slotTagText, { color: ui.ink }]}>{item.slotLabel}</Text>
                              </View>
                            </View>
                            <Text style={styles.appearanceTitle} numberOfLines={1}>{item.title}</Text>
                            <View style={styles.officialFooter}>
                              <Text style={styles.metaText} numberOfLines={1}>{item.author}</Text>
                              {item.onTry && <Text style={[styles.tryLabel, { color: ui.accentInk }]}>试一试</Text>}
                            </View>
                          </PressableScale>
                        ))}
                      </View>
                    ))}
                  </View>
                )}
                {readPosts && appearanceLoading && appearancePosts.length === 0 ? (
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
                ) : keyword && officialItems.length === 0 ? (
                  <GlassEmptyState icon="search-outline" title="没有匹配的外观作品" actionLabel="清空搜索" onAction={() => setQuery("")} />
                ) : null}
                {covers.hasMore && !covers.error &&
                  <CommunityButton label={covers.loading ? "正在查找…" : keyword ? "继续查找外观" : "浏览更多外观"}
                    disabled={covers.loading} onPress={covers.more} />}
                {onCompose && (
                  <PressableScale variant="card" haptic="selection" accessibilityRole="button"
                    onPress={() => onCompose(APPEARANCE_TOPIC)} style={[styles.composeHintCard, { borderColor: ui.line, backgroundColor: ui.readingSurface }]}
                    contentStyle={styles.composeHintInner}>
                    <View style={styles.composeHintCopy}>
                      <Text style={styles.appearanceTitle}>分享我的小家搭配</Text>
                      <Text style={styles.metaText}>发帖带上 #外观分享，第一张图即为作品封面</Text>
                    </View>
                    <Ionicons name="add-circle-outline" size={20} color={ui.accentInk} />
                  </PressableScale>
                )}
              </View>
            );
          })()}
          {tab === "characters" && (
            <View style={styles.section}>
              <Text style={styles.helperLine}>
                {onOpenBringCompanion ? "选一个角色开始，名字和设定都可以改。" : "公开角色模板"}
              </Text>

              {!!templatesError && templates.length > 0 && (
                <GlassEmptyState compact icon="cloud-offline-outline" title="角色模板未更新" actionLabel="重试" onAction={roles.retry} />
              )}
              {!listPersonaTemplates ? (
                <GlassEmptyState icon="people-outline" title="当前模式暂不支持浏览角色模板"
                  actionLabel={onOpenBringCompanion ? "去创建家机" : undefined} onAction={onOpenBringCompanion ? () => onOpenBringCompanion() : undefined} />
              ) : templatesLoading && templates.length === 0 ? (
                <View style={styles.centerLoader}>
                  <DewdropLoader size="md" accessibilityLabel="正在加载角色模板" />
                </View>
              ) : templatesError && !templates.length ? (
                <GlassEmptyState
                  icon="cloud-offline-outline"
                  title={templatesError}
                  actionLabel="重试"
                  onAction={roles.retry}
                />
              ) : !templates.length && keyword ? <GlassEmptyState icon="search-outline" title="没有匹配的角色模板" actionLabel="清空搜索" onAction={() => setQuery("")} /> : templates.length === 0 ? (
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
      if (!sameSource || (problem instanceof ApiProblemError && [401, 403, 404].includes(problem.status))) {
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
  helperLine: {
    fontSize: 12.5,
    lineHeight: 18,
    color: ui.muted,
    paddingHorizontal: 2,
  },
  cardList: { paddingHorizontal: SPACING.concentricPadding },
  template: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: SPACING.screenInset,
    gap: SPACING.gridGap,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.line,
  },
  templateBody: { flex: 1, gap: SPACING.concentricPadding },
  metaText: {
    fontSize: 12,
    color: ui.muted,
  },
  itemTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: ui.ink,
  },
  itemSummary: {
    fontSize: 14,
    lineHeight: 21,
    color: ui.muted,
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
  filterRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  officialCoverBox: {
    width: "100%",
    aspectRatio: 1.05,
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.accentWash,
    padding: 10,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  officialCoverImg: { width: "100%", height: "100%" },
  slotTag: { position: "absolute", left: 8, top: 8, borderRadius: RADIUS.chip, paddingHorizontal: 7, paddingVertical: 2 },
  slotTagText: { fontSize: 10.5, fontWeight: "600" },
  officialFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  tryLabel: { fontSize: 12, fontWeight: "600" },
  composeHintCard: { borderRadius: RADIUS.cardOuter, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  composeHintInner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  composeHintCopy: { flex: 1, gap: 2 },
});
