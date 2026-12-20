import { APPEARANCE_TOPIC, isAppearanceWork, mergePlazaPage, singleColumnPlaza, type PlazaPage, type PlazaResults } from "./creation";
import { isExplicitOwnerProxy } from "./postSource";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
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
import { Pressable } from "../components/TouchTarget";
import { PressableScale } from "../components/PressableScale";
import { SubPageHeader } from "../components/SubPageHeader";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import type { OwnerCompanionSummary } from "../contracts";
import type { CommunityClient } from "./client";
import { AuthPostImage, CommunityButton, useCommunityStyles } from "./components";
import { OFFICIAL_ROOM_ART, type OfficialRoomArtwork } from "../home/roomOfficialArtwork";
import { BED_QUILT_OVERLAY, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT } from "../room/roomSlots";
import { PearlInteractiveRoom } from "../components/PearlInteractiveRoom";
import { ORIGINAL_DECOR, SIMPLE_DECOR, type RoomDecor } from "../home/roomLayout";
import { useRoomLayout } from "../home/useRoomLayout";
import { useRoomLocalArtwork } from "../home/useRoomLocalArtwork";
import type { HomeScope } from "../home/keys";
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

type PlazaTryOnItem = {
  id: string;
  title: string;
  slotLabel: string;
  filter: AppearanceFilter;
  author: string;
  isPreset?: boolean;
  officialArt?: OfficialRoomArtwork;
  simplePreset?: boolean;
  slotWindow?: number | null;
  slotRug?: number | null;
};

function slotAsset(id: string): number {
  return ROOM_SLOTS.find(slot => slot.id === id)!.source;
}

function PresetRoomCompositeCover({ windowSource, rugSource, hideRug, hideWallArt }: {
  windowSource?: number;
  rugSource?: number;
  hideRug?: boolean;
  hideWallArt?: boolean;
}) {
  return (
    <View style={compositeStyles.frame}>
      <Image source={ROOM_BASE_IMAGE} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} cachePolicy="memory-disk" />
      {ROOM_SLOTS.map(slot => {
        if (hideRug && slot.id === "slot_rug") return null;
        if (hideWallArt && (slot.id === "slot_art_left" || slot.id === "slot_art_right")) return null;
        const src = slot.id === "slot_window" && windowSource
          ? windowSource
          : slot.id === "slot_rug" && rugSource
            ? rugSource
            : slot.source;
        return (
          <Image
            key={slot.id}
            source={src}
            style={{
              position: "absolute",
              left: `${slot.left * 100}%`,
              top: `${slot.top * 100}%`,
              width: `${slot.width * 100}%`,
              height: `${slot.height * 100}%`,
              zIndex: slot.layer === "floor_base" ? 2 : slot.layer === "wall_back" ? 6 : Math.round(slot.sortY * 100),
            }}
            contentFit="contain"
            transition={0}
            cachePolicy="memory-disk"
          />
        );
      })}
      <Image source={SOFA_FRONT} style={compositeStyles.sofaFront} contentFit="contain" transition={0} cachePolicy="memory-disk" />
      <Image source={BED_QUILT_OVERLAY} style={compositeStyles.bedQuilt} contentFit="contain" transition={0} cachePolicy="memory-disk" />
    </View>
  );
}

const compositeStyles = StyleSheet.create({
  frame: { width: "100%", height: "100%", position: "relative" },
  sofaFront: { position: "absolute", left: "38%", top: "48%", width: "36%", height: "24%", zIndex: 90 },
  bedQuilt: { position: "absolute", left: "2%", top: "22%", width: "43%", height: "34%", zIndex: 40 },
});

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
  homeScope,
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
  homeScope?: HomeScope;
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
  const [tryOnItem, setTryOnItem] = useState<PlazaTryOnItem | null>(null);
  const [tryOnMask, setTryOnMask] = useState({ window: true, rug: true, wallArt: true });
  const [tryOnCompare, setTryOnCompare] = useState(false);
  const [tryOnCompareTip, setTryOnCompareTip] = useState(false);
  const [tryOnNotice, setTryOnNotice] = useState("");
  const [tryOnCollected, setTryOnCollected] = useState<Record<string, boolean>>({});
  const [tryOnApplying, setTryOnApplying] = useState(false);
  const compareHoldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const compareTipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const roomLayout = useRoomLayout(homeScope);
  const localArtwork = useRoomLocalArtwork(homeScope);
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
            const rawOfficialItems: (PlazaTryOnItem & { image: number })[] = [
              {
                id: "official-simple",
                title: "简约小家",
                slotLabel: "整套搭配",
                filter: "looks",
                author: "官方",
                isPreset: true,
                simplePreset: true,
                image: slotAsset("slot_sofa"),
              },
              {
                id: "official-moon",
                title: OFFICIAL_ROOM_ART.moon.title,
                slotLabel: "窗户",
                filter: "window",
                author: "官方",
                officialArt: "moon",
                slotWindow: OFFICIAL_ROOM_ART.moon.sources.slot_window,
                image: OFFICIAL_ROOM_ART.moon.sources.slot_window,
              },
              {
                id: "official-morning",
                title: OFFICIAL_ROOM_ART.morning.title,
                slotLabel: "整套搭配",
                filter: "looks",
                author: "官方",
                isPreset: true,
                officialArt: "morning",
                slotWindow: OFFICIAL_ROOM_ART.morning.sources.slot_window,
                slotRug: OFFICIAL_ROOM_ART.morning.sources.slot_rug,
                image: OFFICIAL_ROOM_ART.morning.sources.slot_window,
              },
              {
                id: "official-window",
                title: "经典暖阳窗",
                slotLabel: "窗户",
                filter: "window",
                author: "官方",
                slotWindow: null,
                image: slotAsset("slot_window"),
              },
              {
                id: "official-rug",
                title: "云朵绒毯",
                slotLabel: "地毯",
                filter: "rug",
                author: "官方",
                slotRug: null,
                image: slotAsset("slot_rug"),
              },
              {
                id: "official-art-left",
                title: "山岚挂画",
                slotLabel: "挂画",
                filter: "art",
                author: "官方",
                image: slotAsset("slot_art_left"),
              },
              {
                id: "official-sofa",
                title: "米白布艺沙发",
                slotLabel: "家具",
                filter: "furniture",
                author: "官方",
                image: slotAsset("slot_sofa"),
              },
              {
                id: "official-cabinet",
                title: "黑胶唱片边柜",
                slotLabel: "家具",
                filter: "furniture",
                author: "官方",
                image: slotAsset("slot_cabinet"),
              },
            ];
            const officialItems = rawOfficialItems.filter(item =>
              (appearanceFilter === "all" || item.filter === appearanceFilter)
              && matches(item.title, item.slotLabel, "官方免费小家素材"),
            );
            const officialColumns = [
              officialItems.filter((_, idx) => idx % 2 === 0),
              officialItems.filter((_, idx) => idx % 2 === 1),
            ];
            const openTryOn = (item: PlazaTryOnItem) => {
              setTryOnMask({ window: true, rug: true, wallArt: true });
              setTryOnCompare(false);
              setTryOnCompareTip(false);
              setTryOnNotice("");
              setTryOnItem(item);
            };
            return (
              <View style={styles.section}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {APPEARANCE_FILTERS.map(item => {
                    const selected = appearanceFilter === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => setAppearanceFilter(item.id)}
                        style={[
                          styles.filterPill,
                          { backgroundColor: selected ? (ui.muted || "#5A6577") : ui.readingSurface },
                        ]}
                      >
                        <Text style={[styles.filterPillText, { color: selected ? ui.onDark : ui.ink }]}>
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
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
                            accessibilityLabel={`${item.title}，${item.slotLabel}，${item.author}`}
                            onPress={() => openTryOn(item)}
                            style={styles.appearanceCard}
                            contentStyle={styles.appearanceCardInner}
                          >
                            <View style={[styles.officialCoverBox, item.isPreset && styles.presetCoverBox]}>
                              {item.isPreset ? (
                                <PresetRoomCompositeCover
                                  windowSource={item.officialArt === "morning" ? OFFICIAL_ROOM_ART.morning.sources.slot_window : undefined}
                                  rugSource={item.officialArt === "morning" ? OFFICIAL_ROOM_ART.morning.sources.slot_rug : undefined}
                                  hideRug={item.simplePreset}
                                  hideWallArt={item.simplePreset}
                                />
                              ) : (
                                <Image source={item.image} style={styles.officialCoverImg} contentFit="contain"
                                  transition={0} cachePolicy="memory-disk" />
                              )}
                              <View style={[styles.slotTag, { backgroundColor: ui.readingSurface }]}>
                                <Text style={[styles.slotTagText, { color: ui.ink }]}>{item.slotLabel}</Text>
                              </View>
                            </View>
                            <Text style={styles.appearanceTitle} numberOfLines={1}>{item.title}</Text>
                            <View style={styles.officialFooter}>
                              <Text style={[styles.metaText, styles.footerText]} numberOfLines={1}>{item.author}</Text>
                              <Text style={[styles.tryLabel, styles.footerText, { color: ui.accentInk }]}>试一试</Text>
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
      {tryOnItem && (() => {
        const companion = companions.find(c => c.companionId === initialCompanionId) ?? companions[0];
        const baseDecor = roomLayout.value?.applied ?? ORIGINAL_DECOR;
        const previewDecor: RoomDecor = tryOnCompare
          ? baseDecor
          : tryOnItem.simplePreset
            ? {
              rug: tryOnMask.rug ? SIMPLE_DECOR.rug : baseDecor.rug,
              wallArt: tryOnMask.wallArt ? SIMPLE_DECOR.wallArt : baseDecor.wallArt,
              wallArtLeft: tryOnMask.wallArt ? false : baseDecor.wallArtLeft,
              wallArtRight: tryOnMask.wallArt ? false : baseDecor.wallArtRight,
            }
            : tryOnItem.officialArt === "morning" && tryOnMask.rug
              ? { ...baseDecor, rug: true }
              : baseDecor;
        const baseArtwork = localArtwork.installedUris ?? {};
        const previewArtwork: Partial<Record<"slot_window" | "slot_rug", string | number>> = tryOnCompare
          ? baseArtwork
          : {
            ...baseArtwork,
            ...(tryOnItem.slotWindow !== undefined && (!tryOnItem.isPreset || tryOnMask.window)
              ? (tryOnItem.slotWindow ? { slot_window: tryOnItem.slotWindow } : { slot_window: undefined })
              : {}),
            ...(tryOnItem.slotRug !== undefined && (!tryOnItem.isPreset || tryOnMask.rug)
              ? (tryOnItem.slotRug ? { slot_rug: tryOnItem.slotRug } : { slot_rug: undefined })
              : {}),
          };
        const applyPreviewToHome = async () => {
          if (tryOnApplying) return;
          setTryOnApplying(true);
          try {
            let ok = true;
            if (tryOnItem.officialArt) {
              const sample = OFFICIAL_ROOM_ART[tryOnItem.officialArt];
              const modules: { slot: "slot_window" | "slot_rug"; module: number }[] = [
                ...(tryOnMask.window && "slot_window" in sample.sources && sample.sources.slot_window
                  ? [{ slot: "slot_window" as const, module: sample.sources.slot_window }] : []),
                ...(tryOnMask.rug && "slot_rug" in sample.sources && sample.sources.slot_rug
                  ? [{ slot: "slot_rug" as const, module: sample.sources.slot_rug }] : []),
              ];
              const pack: { slot: "slot_window" | "slot_rug"; bytes: Uint8Array }[] = [];
              for (const entry of modules) {
                const asset = Asset.fromModule(entry.module);
                await asset.downloadAsync();
                const uri = asset.localUri ?? asset.uri;
                if (uri) {
                  pack.push({ slot: entry.slot, bytes: await new File(uri).bytes() });
                }
              }
              if (pack.length && localArtwork.installPack) {
                ok = await localArtwork.installPack(pack);
              }
            }
            if (ok && roomLayout.value) {
              ok = await roomLayout.save({ ...roomLayout.value, draft: previewDecor, applied: previewDecor, previous: roomLayout.value.applied });
            }
            setTryOnNotice(ok ? "已应用到当前小家。" : "保存未能完成，请稍后重试。");
          } finally {
            setTryOnApplying(false);
          }
        };
        const continueInHome = () => {
          const item = tryOnItem;
          setTryOnItem(null);
          if (item.officialArt && onPreviewOfficialArtwork) onPreviewOfficialArtwork(item.officialArt);
          else onPreviewHomeLayout?.();
        };
        return (
          <Modal visible transparent animationType="fade" onRequestClose={() => setTryOnItem(null)}>
            <View style={styles.tryModalBackdrop}>
              <LiquidGlassSurface glass borderRadius={RADIUS.cardOuter} style={styles.tryModalCard}>
                <View style={styles.tryModalHeader}>
                  <Pressable accessibilityRole="button" accessibilityLabel="关闭试装预览"
                    onPress={() => setTryOnItem(null)} style={styles.tryCloseBtn}>
                    <Ionicons name="close" size={20} color={ui.ink} />
                    <Text style={[styles.tryHeaderBtnText, { color: ui.ink }]}>返回广场</Text>
                  </Pressable>
                  <Text style={[styles.tryModalTitle, { color: ui.ink }]} numberOfLines={1}>{tryOnItem.title}</Text>
                  <View style={[styles.tryBadge, { backgroundColor: ui.accentWash }]}>
                    <Text style={[styles.tryBadgeText, { color: ui.accentInk }]}>试装预览</Text>
                  </View>
                </View>
                <View style={styles.tryRoomWrap}>
                  <PearlInteractiveRoom
                    isActive={visible && !!tryOnItem}
                    companionName={companion?.displayName ?? "小家"}
                    decor={previewDecor}
                    artwork={previewArtwork}
                    onRetryLoad={() => undefined}
                    overlayBottomRight={
                      <View style={styles.tryCompareWrap} pointerEvents="box-none">
                        {tryOnCompareTip && !tryOnCompare && (
                          <View style={[styles.tryCompareTooltip, { backgroundColor: ui.readingSurface, borderColor: ui.line }]}>
                            <Text style={[styles.tryCompareTipText, { color: ui.ink }]}>长按对比原样</Text>
                          </View>
                        )}
                        <Pressable accessibilityRole="button" accessibilityLabel="长按对比原房间"
                          onPressIn={() => {
                            if (compareHoldTimer.current) clearTimeout(compareHoldTimer.current);
                            compareHoldTimer.current = setTimeout(() => {
                              compareHoldTimer.current = undefined;
                              setTryOnCompareTip(false);
                              setTryOnCompare(true);
                            }, 180);
                          }}
                          onPressOut={() => {
                            if (compareHoldTimer.current) {
                              clearTimeout(compareHoldTimer.current);
                              compareHoldTimer.current = undefined;
                              setTryOnCompareTip(true);
                              if (compareTipTimer.current) clearTimeout(compareTipTimer.current);
                              compareTipTimer.current = setTimeout(() => setTryOnCompareTip(false), 1200);
                            }
                            setTryOnCompare(false);
                          }}
                          style={styles.tryCompareBtn}>
                          <LiquidGlassSurface glass borderRadius={18} style={StyleSheet.absoluteFill} />
                          <Ionicons name="contrast-outline" size={18} color={tryOnCompare ? ui.accent : ui.ink} />
                        </Pressable>
                      </View>
                    }
                  />
                </View>
                {tryOnItem.isPreset && (
                  <View style={styles.tryMaskRow}>
                    <Text style={[styles.metaText, styles.footerText]}>保留单件：</Text>
                    {tryOnItem.officialArt === "morning" && (
                      <>
                        <CommunityButton label={tryOnMask.window ? "✓ 窗户" : "○ 窗户"} selected={tryOnMask.window}
                          onPress={() => setTryOnMask(m => ({ ...m, window: !m.window }))} />
                        <CommunityButton label={tryOnMask.rug ? "✓ 地毯" : "○ 地毯"} selected={tryOnMask.rug}
                          onPress={() => setTryOnMask(m => ({ ...m, rug: !m.rug }))} />
                      </>
                    )}
                    {tryOnItem.simplePreset && (
                      <>
                        <CommunityButton label={tryOnMask.rug ? "✓ 简洁地毯" : "○ 保留原地毯"} selected={tryOnMask.rug}
                          onPress={() => setTryOnMask(m => ({ ...m, rug: !m.rug }))} />
                        <CommunityButton label={tryOnMask.wallArt ? "✓ 简洁墙面" : "○ 保留原挂画"} selected={tryOnMask.wallArt}
                          onPress={() => setTryOnMask(m => ({ ...m, wallArt: !m.wallArt }))} />
                      </>
                    )}
                  </View>
                )}
                {!!tryOnNotice && <Text style={[styles.tryNotice, { color: ui.accentInk }]}>{tryOnNotice}</Text>}
                <View style={styles.tryActionsRow}>
                  <CommunityButton
                    label={tryOnCollected[tryOnItem.id] ? "已收进作品库" : "收进作品库"}
                    disabled={!!tryOnCollected[tryOnItem.id]}
                    onPress={() => {
                      setTryOnCollected(prev => ({ ...prev, [tryOnItem.id]: true }));
                      setTryOnNotice("已收进你的作品库。");
                    }}
                  />
                  <CommunityButton
                    label={tryOnApplying ? "应用中…" : "直接应用"}
                    primary
                    disabled={tryOnApplying || !homeScope}
                    onPress={() => void applyPreviewToHome()}
                  />
                </View>
                {(onPreviewHomeLayout || onPreviewOfficialArtwork) && (
                  <Pressable accessibilityRole="button" onPress={continueInHome} style={styles.trySecondaryLink}>
                    <Text style={[styles.trySecondaryText, { color: ui.muted }]}>去小家继续布置 →</Text>
                  </Pressable>
                )}
              </LiquidGlassSurface>
            </View>
          </Modal>
        );
      })()}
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
  },
  appearanceCardInner: {
    gap: 6,
    paddingBottom: 2,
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
    lineHeight: 20,
    includeFontPadding: false,
  },
  filterRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  filterPill: { minHeight: 34, paddingHorizontal: 13, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  filterPillText: { fontSize: 13, fontWeight: "600", lineHeight: 18, includeFontPadding: false },
  officialCoverBox: {
    width: "100%",
    aspectRatio: 1.05,
    borderRadius: RADIUS.cardOuter,
    backgroundColor: ui.accentWash,
    paddingTop: 28,
    paddingHorizontal: 16,
    paddingBottom: 14,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    overflow: "hidden",
  },
  presetCoverBox: {
    aspectRatio: 0.8,
    paddingTop: 0,
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  officialCoverImg: { width: "100%", height: "100%" },
  slotTag: { position: "absolute", left: 8, top: 8, zIndex: 120, borderRadius: RADIUS.chip, paddingHorizontal: 7, paddingVertical: 3 },
  slotTagText: { fontSize: 10.5, fontWeight: "600", lineHeight: 15, includeFontPadding: false },
  officialFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, paddingVertical: 4 },
  footerText: { lineHeight: 18, includeFontPadding: false },
  tryLabel: { fontSize: 12, fontWeight: "600" },
  composeHintCard: { borderRadius: RADIUS.cardOuter, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  composeHintInner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  composeHintCopy: { flex: 1, gap: 2 },
  tryModalBackdrop: { flex: 1, backgroundColor: "rgba(15,20,28,0.52)", justifyContent: "center", paddingHorizontal: 14, paddingVertical: 28 },
  tryModalCard: { padding: 14, gap: 10, maxHeight: "92%" },
  tryModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  tryCloseBtn: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 36, paddingRight: 6 },
  tryHeaderBtnText: { fontSize: 13.5, fontWeight: "600" },
  tryModalTitle: { flex: 1, fontSize: 15, fontWeight: "700", textAlign: "center" },
  tryBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.chip },
  tryBadgeText: { fontSize: 11, fontWeight: "600" },
  tryRoomWrap: { width: "100%" },
  tryCompareWrap: { alignItems: "flex-end", gap: 6 },
  tryCompareTooltip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: RADIUS.chip, borderWidth: StyleSheet.hairlineWidth },
  tryCompareTipText: { fontSize: 11.5, fontWeight: "600" },
  tryCompareBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  tryMaskRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  tryNotice: { fontSize: 12.5, fontWeight: "600", textAlign: "center" },
  tryActionsRow: { flexDirection: "row", justifyContent: "center", gap: 12 },
  trySecondaryLink: { alignSelf: "center", paddingVertical: 4, paddingHorizontal: 10 },
  trySecondaryText: { fontSize: 12.5, fontWeight: "500" },
});
