import { APPEARANCE_TOPIC, isAppearanceWork, mergePlazaPage, singleColumnPlaza, type PlazaPage, type PlazaResults } from "./creation";
import { isExplicitOwnerProxy } from "./postSource";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Modal } from "../components/AppModal";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { PersonaTemplate } from "../../../contracts/chat";
import type { ActorContext, CommunityPost } from "../../../contracts/community";
import { ApiProblemError, safeClientMessage } from "../adapters/real-api";
import { DewdropLoader } from "../components/DewdropLoader";
import { BottomSheet } from "../components/BottomSheet";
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
import { MAX_SLOT_SKIN_BYTES, roomSlotTemplate } from "../home/roomManifest";
import { BED_QUILT_OVERLAY, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT } from "../room/roomSlots";
import { PearlInteractiveRoom } from "../components/PearlInteractiveRoom";
import { ORIGINAL_DECOR } from "../home/roomLayout";
import { plazaAppearanceDraft, previewRoomArtwork, writesRoomArtwork, type RoomAppearanceDraft } from "../home/roomAppearanceDraft";
import type { HomeAppearance } from "../home/useHomeAppearance";
import { KEEPS_ROOM_ARTWORK } from "../home/useRoomLocalArtwork";
import { usePlazaWorkLibrary } from "./usePlazaWorkLibrary";
import type { HomeScope } from "../home/keys";
import { SkillHallScreen } from "./SkillHallScreen";
import type { SkillHallClient } from "./skill-hall";

type PlazaTab = "appearance" | "skills" | "characters";
type AppearanceFilter = "all" | "looks" | "window" | "rug" | "art" | "furniture" | "saved";

const APPEARANCE_UPLOAD_TEMPLATES = [
  { label: "窗景", ...roomSlotTemplate("slot_window") },
  { label: "中央地毯", ...roomSlotTemplate("slot_rug") },
];

const APPEARANCE_FILTERS: readonly { id: AppearanceFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "looks", label: "整套搭配" },
  { id: "window", label: "窗户" },
  { id: "rug", label: "地毯" },
  { id: "art", label: "挂画" },
  { id: "furniture", label: "家具" },
  { id: "saved", label: "作品库" },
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
  appearance,
  libraryOwnerId,
  onContinueHomeEditing,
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
  appearance: HomeAppearance;
  libraryOwnerId?: string;
  onContinueHomeEditing?: (draft: RoomAppearanceDraft) => void;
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
  const [uploadGuideOpen, setUploadGuideOpen] = useState(false);
  const [tryOnItem, setTryOnItem] = useState<PlazaTryOnItem | null>(null);
  const [tryOnMask, setTryOnMask] = useState({ window: true, rug: true, wallArt: true });
  const [tryOnCompare, setTryOnCompare] = useState(false);
  const [tryOnCompareTip, setTryOnCompareTip] = useState(false);
  const [tryOnNotice, setTryOnNotice] = useState<{ id: string; text: string }>();
  const [tryOnApplying, setTryOnApplying] = useState(false);
  const compareHoldTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const compareTipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { layout: roomLayout, artwork: localArtwork } = appearance;
  const library = usePlazaWorkLibrary(libraryOwnerId);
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
  const appearancePosts = appearanceFilter === "saved" ? [] : !keyword ? covers.items : covers.items.filter(t => matches(t.body, t.author.displayName));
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
          {tab === "appearance" && (
            <PressableScale
              accessibilityRole="button"
              haptic="selection"
              onPress={() => setUploadGuideOpen(true)}
              contentStyle={styles.uploadGuideEntry}
            >
              <Ionicons name="book-outline" size={18} color={ui.ink} />
              <Text style={styles.uploadGuideEntryLabel}>素材上传规范</Text>
              <Ionicons name="chevron-forward" size={16} color={ui.muted} />
            </PressableScale>
          )}
          {tab === "appearance" && appearanceFilter !== "saved" && covers.error && (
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
            const officialItems = rawOfficialItems.filter(item => (KEEPS_ROOM_ARTWORK || !(item.slotWindow || item.slotRug)) &&
              (appearanceFilter === "all" || (appearanceFilter === "saved" ? library.ids?.has(item.id) : item.filter === appearanceFilter))
              && matches(item.title, item.slotLabel, "官方免费小家素材"),
            );
            const officialColumns = singleColumnPlaza(width, fontScale) ? [officialItems] : [
              officialItems.filter((_, idx) => idx % 2 === 0),
              officialItems.filter((_, idx) => idx % 2 === 1),
            ];
            const openTryOn = (item: PlazaTryOnItem) => {
              setTryOnMask({ window: true, rug: true, wallArt: true });
              setTryOnCompare(false);
              setTryOnCompareTip(false);
              setTryOnNotice(undefined);
              setTryOnItem(item);
            };
            return (
              <View style={styles.section}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                  {APPEARANCE_FILTERS.filter(item => item.id !== "saved" || !!libraryOwnerId).map(item => {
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
                {appearanceFilter === "saved" && library.loading && <DewdropLoader size="sm" accessibilityLabel="正在读取本机作品库" />}
                {appearanceFilter === "saved" && library.error && <GlassEmptyState compact icon="folder-open-outline"
                  title="无法读取本机作品库" actionLabel="重试" onAction={library.retry} />}
                {appearanceFilter === "saved" && library.ids?.size === 0 && !library.error && <GlassEmptyState compact
                  icon="bookmark-outline" title="作品库暂时为空" subtitle="从试装预览中收藏官方素材，可在本机重新查看。" />}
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
                            accessibilityLabel={`${item.title}，${item.slotLabel}，${item.author}，试一试`}
                            onPress={() => openTryOn(item)}
                            style={styles.appearanceCard}
                            contentStyle={styles.officialCardInner}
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
                            <View style={styles.officialDetails}>
                              <Text style={styles.officialTitle}>{item.title}</Text>
                              <View style={styles.officialFooter}>
                                <Text style={styles.officialByline}>{item.author}</Text>
                                <View style={styles.tryPill}>
                                  <Text style={styles.tryPillText}>试一试</Text>
                                </View>
                              </View>
                            </View>
                          </PressableScale>
                        ))}
                      </View>
                    ))}
                  </View>
                )}
                {appearanceFilter !== "saved" && (readPosts && appearanceLoading && appearancePosts.length === 0 ? (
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
                ) : null)}
                {appearanceFilter !== "saved" && covers.hasMore && !covers.error &&
                  <CommunityButton label={covers.loading ? "正在查找…" : keyword ? "继续查找外观" : "浏览更多外观"}
                    disabled={covers.loading} onPress={covers.more} />}
                {appearanceFilter !== "saved" && onCompose && (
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
      <BottomSheet visible={visible && tab === "appearance" && uploadGuideOpen} title="素材上传规范"
        onClose={() => setUploadGuideOpen(false)}>
        <View style={styles.uploadGuideContent}>
          <View style={styles.uploadGuideSection}>
            <Text accessibilityRole="header" style={styles.uploadGuideHeading}>1. 准备素材</Text>
            <Text style={styles.uploadGuideBody}>导出静态 RGBA 8 位透明 PNG，每张最多 {MAX_SLOT_SKIN_BYTES / 1024 ** 2} MiB。保留完整画布和透明边缘，避免裁边或拉伸。</Text>
            {APPEARANCE_UPLOAD_TEMPLATES.map(({ id, label, width, height }) => (
              <Text key={id} style={styles.uploadGuideBody}>{label} · {width} × {height} 像素</Text>
            ))}
          </View>
          <View style={styles.uploadGuideSection}>
            <Text accessibilityRole="header" style={styles.uploadGuideHeading}>2. 去小家试放</Text>
            <Text style={styles.uploadGuideBody}>{KEEPS_ROOM_ARTWORK ? "" : "在手机 App 里"}进入「布置小家」，在「窗户」或「地毯」分类选择「本机试放」。确认位置和遮挡后，点「保存」应用到当前小家。素材仅保存在本机。</Text>
          </View>
          <View style={styles.uploadGuideSection}>
            <Text accessibilityRole="header" style={styles.uploadGuideHeading}>3. 分享预览图</Text>
            <Text style={styles.uploadGuideBody}>在广场点「＋」，带上 #外观分享。第一张图用作封面，正文可写作品名、作者和素材来源。请分享原创或已获授权的内容，并检查截图里有没有私人信息。</Text>
            <Text style={styles.uploadGuideBody}>目前可以发布展示帖。可供他人装配的素材包投稿和审核暂未开放。</Text>
          </View>
        </View>
      </BottomSheet>
      {tryOnItem && (() => {
        const companion = companions.find(c => c.companionId === initialCompanionId) ?? companions[0];
        const baseDecor = roomLayout.value?.applied ?? ORIGINAL_DECOR;
        const selection = plazaAppearanceDraft(tryOnItem, tryOnMask, baseDecor);
        const baseArtwork = localArtwork.installedUris ?? {};
        const previewArtwork = tryOnCompare ? baseArtwork : previewRoomArtwork(baseArtwork, selection.artwork);
        const needsArtwork = writesRoomArtwork(selection.artwork, localArtwork.installed, localArtwork.readError);
        const canApply = Object.keys(selection.artwork).length > 0 || (!!tryOnItem.simplePreset && (tryOnMask.rug || tryOnMask.wallArt));
        const canWrite = !!homeScope && !!roomLayout.value && (!needsArtwork || (localArtwork.supported && !localArtwork.readError));
        const collected = !!library.ids?.has(tryOnItem.id);
        const applyPreviewToHome = async () => {
          if (!canWrite || !canApply || tryOnApplying || tryOnCompare) return;
          setTryOnApplying(true);
          setTryOnNotice(undefined);
          try {
            const ok = await appearance.apply(selection.decor, selection.artwork);
            setTryOnNotice({ id: tryOnItem.id, text: ok ? "已应用到当前小家。" : "保存失败，原有布置仍保留。请重试。" });
          } finally {
            setTryOnApplying(false);
          }
        };
        const continueInHome = () => {
          setTryOnItem(null);
          onContinueHomeEditing?.(selection);
        };
        return (
          <Modal visible transparent animationType="fade" onRequestClose={() => { if (!tryOnApplying) setTryOnItem(null); }}>
            <View style={styles.tryModalBackdrop}>
              <LiquidGlassSurface glass borderRadius={RADIUS.cardOuter} style={styles.tryModalCard}>
                <View style={styles.tryModalHeader}>
                  <Pressable accessibilityRole="button" accessibilityLabel="关闭试装预览"
                    disabled={tryOnApplying} onPress={() => setTryOnItem(null)} style={styles.tryCloseBtn}>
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
                    decor={tryOnCompare ? baseDecor : selection.decor}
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
                        <CommunityButton label={tryOnMask.window ? "✓ 窗户" : "○ 窗户"} selected={tryOnMask.window} disabled={tryOnApplying}
                          onPress={() => setTryOnMask(m => ({ ...m, window: !m.window }))} />
                        <CommunityButton label={tryOnMask.rug ? "✓ 地毯" : "○ 地毯"} selected={tryOnMask.rug} disabled={tryOnApplying}
                          onPress={() => setTryOnMask(m => ({ ...m, rug: !m.rug }))} />
                      </>
                    )}
                    {tryOnItem.simplePreset && (
                      <>
                        <CommunityButton label={tryOnMask.rug ? "✓ 简洁地毯" : "○ 保留原地毯"} selected={tryOnMask.rug} disabled={tryOnApplying}
                          onPress={() => setTryOnMask(m => ({ ...m, rug: !m.rug }))} />
                        <CommunityButton label={tryOnMask.wallArt ? "✓ 简洁墙面" : "○ 保留原挂画"} selected={tryOnMask.wallArt} disabled={tryOnApplying}
                          onPress={() => setTryOnMask(m => ({ ...m, wallArt: !m.wallArt }))} />
                      </>
                    )}
                  </View>
                )}
                {tryOnNotice?.id === tryOnItem.id && <Text accessibilityLiveRegion="polite" style={[styles.tryNotice, { color: ui.accentInk }]}>{tryOnNotice.text}</Text>}
                <View style={styles.tryActionsRow}>
                  {!!libraryOwnerId && <CommunityButton
                    label={collected ? "移出本机作品库" : "收进本机作品库"}
                    disabled={!library.ids || library.saving || library.error}
                    onPress={async () => {
                      const ok = await library.toggle(tryOnItem.id);
                      setTryOnNotice({ id: tryOnItem.id, text: ok ? (collected ? "已移出本机作品库。" : "已收进本机作品库。") : "作品库保存失败，请重试。" });
                    }}
                  />}
                  {canApply && <CommunityButton
                    label={tryOnApplying ? "应用中…" : "直接应用"}
                    primary disabled={tryOnApplying || tryOnCompare || !canWrite || roomLayout.saving || localArtwork.loading}
                    onPress={() => void applyPreviewToHome()}
                  />}
                </View>
                {canApply && canWrite && onContinueHomeEditing && (
                  <Pressable accessibilityRole="button" disabled={tryOnApplying} onPress={continueInHome} style={styles.trySecondaryLink}>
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
  uploadGuideEntry: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.gridGap,
    paddingVertical: SPACING.gridGap,
    paddingHorizontal: SPACING.concentricPadding,
  },
  uploadGuideEntryLabel: {
    flex: 1,
    color: ui.ink,
    fontSize: 14,
    fontWeight: "600",
  },
  uploadGuideContent: { gap: SPACING.screenInset },
  uploadGuideSection: { gap: SPACING.gridGap },
  uploadGuideHeading: { color: ui.ink, fontSize: 16, fontWeight: "600" },
  uploadGuideBody: { color: ui.ink, fontSize: 14 },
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
  officialCardInner: {
    backgroundColor: ui.readingSurface,
    borderRadius: RADIUS.cardOuter,
  },
  officialDetails: { padding: SPACING.gridGap, gap: 6 },
  officialTitle: { fontSize: 15, fontWeight: "600", color: ui.ink },
  officialByline: { fontSize: 13, color: ui.ink },
  tryPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: RADIUS.pill, backgroundColor: ui.accentWash },
  tryPillText: { fontSize: 13, fontWeight: "600", color: ui.ink },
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
  officialFooter: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 },
  footerText: { lineHeight: 18, includeFontPadding: false },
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
