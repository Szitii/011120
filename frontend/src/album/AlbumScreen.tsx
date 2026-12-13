import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Share, StyleSheet, Text, View } from "react-native";
import { setStringAsync } from "expo-clipboard";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassPopover, type GlassPopoverItem } from "../components/GlassPopover";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { LiquidSegmentedControl } from "../components/LiquidSegmentedControl";
import { MediaLightbox } from "../components/MediaLightbox";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { SubPageHeader } from "../components/SubPageHeader";
import { TopGlassToast } from "../components/TopGlassToast";
import type { HomeScope } from "../home/keys";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import {
  canUseWebShare,
  formatQuoteShareText,
  getExportFeedback,
  getShareFeedback,
  isShareAbortError,
  shareTextOnWeb,
  type AlbumPhotoKind,
} from "./actions";
import {
  formatAlbumDotDate,
  groupPhotosByMonth,
  resolveAlbumAttribution,
  type AlbumMonthGroup,
  type AlbumPhotoEntry,
  type AlbumQuoteEntry,
} from "./album-layout";
import { exportMedia, findMedia, shareMedia } from "./mediaFiles";
import { addAlbumPhoto, deleteAlbumEntry, listAlbum, type AlbumAttribution, type AlbumEntry, type QuoteInput } from "./store";

type AlbumTab = "photos" | "quotes";

const ALBUM_TABS = [
  { key: "photos", label: "照片" },
  { key: "quotes", label: "原话" },
] as const;

type AlbumProps = { scope: HomeScope; onBack?: () => void };

export function AlbumScreen(props: AlbumProps) {
  const { ownerId, companionId } = props.scope;
  return <ScopedAlbum key={JSON.stringify([ownerId, companionId])} {...props} />;
}

function ScopedAlbum({ scope, onBack }: AlbumProps) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [tab, setTab] = useState<AlbumTab>("photos");
  const [items, setItems] = useState<AlbumEntry[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuId, setMenuId] = useState<string>();
  const [deleteTargetId, setDeleteTargetId] = useState<string>();
  const [toast, setToast] = useState("");
  const request = useRef(0);
  const [quoteActionKey, setQuoteActionKey] = useState<string>();
  const pending = useRef(false);
  const quotePending = useRef(false);
  const active = useRef(false);
  const canShareQuote = Platform.OS !== "web" || canUseWebShare();

  async function refresh() {
    const version = ++request.current;
    try {
      const entries = await listAlbum(scope);
      if (active.current && request.current === version) {
        setItems(entries);
        setError("");
      }
    } catch {
      if (active.current && request.current === version) setError("相册暂时读不到。");
    }
  }

  useEffect(() => {
    active.current = true;
    setItems(undefined);
    setError("");
    setMenuId(undefined);
    setDeleteTargetId(undefined);
    void refresh();
    return () => { active.current = false; };
  }, [scope.ownerId, scope.companionId]);

  async function change(operation: () => Promise<void>, failure: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
      if (active.current) {
        setDeleteTargetId(undefined);
        await refresh();
      }
    } catch {
      if (active.current) setError(failure);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function importPhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    if (result.canceled || !active.current) return;
    const [asset] = result.assets;
    const extension = asset.fileName?.split(".").at(-1) ?? asset.mimeType?.split("/").at(-1) ?? "jpg";
    await addAlbumPhoto(scope, "local_photo", asset.uri, extension);
  }

  async function copyQuote(entryId: string, quote: QuoteInput) {
    if (quotePending.current) return;
    quotePending.current = true;
    setQuoteActionKey(`${entryId}:copy`);
    let copied = false;
    try {
      copied = await setStringAsync(formatQuoteShareText(quote));
    } catch {
      copied = false;
    } finally {
      quotePending.current = false;
      if (active.current) {
        setQuoteActionKey(undefined);
        setToast(copied ? "已复制到剪贴板" : "复制失败，请长按手动复制");
      }
    }
  }

  async function shareQuote(entryId: string, quote: QuoteInput) {
    if (quotePending.current) return;
    const message = formatQuoteShareText(quote);
    quotePending.current = true;
    setQuoteActionKey(`${entryId}:share`);
    try {
      if (Platform.OS === "web") {
        const shared = await shareTextOnWeb(message);
        if (!shared && active.current) setToast("当前浏览器不支持系统分享");
      } else {
        await Share.share({ message });
      }
    } catch (shareError) {
      if (active.current && !isShareAbortError(shareError)) {
        setToast("未能调起系统分享");
      }
    } finally {
      quotePending.current = false;
      if (active.current) setQuoteActionKey(undefined);
    }
  }

  const quoteBusy = quoteActionKey !== undefined;
  const monthGroups = useMemo<AlbumMonthGroup[]>(
    () => groupPhotosByMonth(items ?? [], 3),
    [items],
  );
  const quoteItems = useMemo<AlbumQuoteEntry[]>(
    () => (items ?? []).filter((item): item is AlbumQuoteEntry => item.kind === "chat_quote"),
    [items],
  );

  const headerNode = (
    <View style={styles.headerBlock}>
      <View style={styles.headerPad}>
        <SubPageHeader
          title="相册"
          onBack={onBack}
          right={
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="添加照片"
              disabled={busy || !items}
              onPress={() => void change(importPhoto, "照片没保存成功，请再试一次。")}
              style={styles.circleHeaderBtn}
              contentStyle={styles.circleHeaderBtnInner}
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={22} style={StyleSheet.absoluteFill} />
              <Ionicons name="add" size={20} color={ui.ink} />
            </PressableScale>
          }
        />
      </View>
      <View style={styles.segmentWrap}>
        <LiquidSegmentedControl items={ALBUM_TABS} selected={tab} onSelect={setTab} />
      </View>
      {error !== "" && (
        <View accessibilityRole="alert" style={styles.errorBox}>
          <Text style={s.error}>{error}</Text>
          <CommunityButton label="重新加载" onPress={() => { setError(""); void refresh(); }} />
        </View>
      )}
    </View>
  );

  const footerNode = items ? <Text style={styles.deviceFootnote}>仅保存于当前设备</Text> : undefined;

  return (
    <>
      <TopGlassToast message={toast || undefined} topOffset={58} onHide={() => setToast("")} />
      {tab === "photos" ? (
        <FlatList
          style={s.page}
          contentContainerStyle={styles.listContent}
          data={monthGroups}
          keyExtractor={group => group.monthKey}
          ListHeaderComponent={headerNode}
          ListFooterComponent={footerNode}
          ListEmptyComponent={error ? undefined : items ? (
            <View style={styles.emptyPad}>
              <GlassEmptyState
                icon="images-outline"
                title="暂无照片"
                subtitle="在小家拍一张照片，或点右上角 + 导入"
                actionLabel="添加照片"
                actionIcon="add-outline"
                onAction={() => void change(importPhoto, "照片没保存成功，请再试一次。")}
              />
            </View>
          ) : (
            <View style={styles.centerLoader}>
              <DewdropLoader size="sm" accessibilityLabel="正在读取相册" />
            </View>
          )}
          renderItem={({ item: group }) => (
            <View style={styles.monthSection}>
              <View style={styles.monthHeader}>
                <Text style={styles.monthTitle}>{group.monthKey}</Text>
                <Text style={styles.monthCount}>{group.count}</Text>
              </View>
              <View style={styles.gridWrap}>
                {group.rows.map((row, rowIdx) => (
                  <View key={`${group.monthKey}:${rowIdx}`} style={styles.gridRow}>
                    {row.map(photo => (
                      <View key={photo.id} style={styles.gridCell}>
                        <AlbumPhotoCell
                          entry={photo}
                          onDeleteRequest={() => setDeleteTargetId(photo.id)}
                        />
                      </View>
                    ))}
                    {row.length < 3 && Array.from({ length: 3 - row.length }).map((_, emptyIdx) => (
                      <View key={`pad:${emptyIdx}`} style={styles.gridCell} />
                    ))}
                  </View>
                ))}
              </View>
            </View>
          )}
        />
      ) : (
        <FlatList
          style={s.page}
          contentContainerStyle={styles.listContent}
          data={quoteItems}
          keyExtractor={item => item.id}
          ListHeaderComponent={headerNode}
          ListFooterComponent={footerNode}
          ListEmptyComponent={error ? undefined : items ? (
            <View style={styles.emptyPad}>
              <GlassEmptyState
                icon="chatbubble-ellipses-outline"
                title="暂无原话"
                subtitle="在聊天中长按喜欢的句子即可收藏到这里"
              />
            </View>
          ) : (
            <View style={styles.centerLoader}>
              <DewdropLoader size="sm" accessibilityLabel="正在读取原话" />
            </View>
          )}
          renderItem={({ item, index }) => {
            const dateLabel = formatAlbumDotDate(item.quote.sentAt);
            const popoverItems: GlassPopoverItem[] = [
              {
                key: "copy",
                label: quoteActionKey === `${item.id}:copy` ? "复制中…" : "复制",
                icon: "copy-outline",
                disabled: busy || quoteBusy,
                onPress: () => void copyQuote(item.id, item.quote),
              },
              ...(canShareQuote ? [{
                key: "share",
                label: quoteActionKey === `${item.id}:share` ? "分享中…" : "分享",
                icon: "share-outline" as const,
                disabled: busy || quoteBusy,
                onPress: () => void shareQuote(item.id, item.quote),
              }] : []),
              {
                key: "delete",
                label: "删除",
                icon: "trash-outline",
                destructive: true,
                disabled: busy || quoteBusy,
                onPress: () => setDeleteTargetId(item.id),
              },
            ];
            return (
              <View
                style={[
                  styles.quoteRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.line },
                ]}
              >
                <View style={styles.quoteContent}>
                  <Text selectable style={styles.quoteText}>{item.quote.text}</Text>
                  <Text style={styles.quoteMeta}>{`${item.quote.speaker} · ${dateLabel}`}</Text>
                </View>
                <View>
                  <PressableScale
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel="更多操作"
                    onPress={() => setMenuId(item.id)}
                    style={styles.moreBtn}
                    contentStyle={styles.moreBtnInner}
                  >
                    <Ionicons name="ellipsis-horizontal" size={16} color={ui.muted} />
                  </PressableScale>
                  <GlassPopover
                    visible={menuId === item.id}
                    onClose={() => setMenuId(prev => prev === item.id ? undefined : prev)}
                    items={popoverItems}
                  />
                </View>
              </View>
            );
          }}
        />
      )}

      <GlassConfirmSheet
        visible={Boolean(deleteTargetId)}
        title="确认删除？"
        message="删除后仅从当前设备移除，无法恢复。"
        confirmLabel="删除"
        onClose={() => { if (!busy) setDeleteTargetId(undefined); }}
        onConfirm={() => {
          if (deleteTargetId) {
            void change(() => deleteAlbumEntry(scope, deleteTargetId), "这条留念没能删除。");
          }
        }}
      />
    </>
  );
}

function AlbumPhotoCell({
  entry,
  onDeleteRequest,
}: {
  entry: AlbumPhotoEntry;
  onDeleteRequest: () => void;
}) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { skin, ui } = useSkin();
  const [preview, setPreview] = useState(false);
  const [uri, setUri] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const activeAttempt = useRef(0);
  const [photoAction, setPhotoAction] = useState<"export" | "share">();
  const [exportFeedback, setExportFeedback] = useState<{ message: string; isError: boolean }>();
  const actionPending = useRef(false);
  const mounted = useRef(true);
  const isWeb = Platform.OS === "web";
  const isNativePhotoSupported = Platform.OS === "ios" || Platform.OS === "android";

  const attr: AlbumAttribution = resolveAlbumAttribution(entry);
  const dotDate = formatAlbumDotDate(entry.createdAt);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let url: string | undefined;
    function release() { if (Platform.OS === "web" && url) URL.revokeObjectURL(url); }
    void findMedia(entry.localPath).then(value => {
      url = value;
      if (!active || activeAttempt.current !== attempt) { release(); return; }
      setUri(value);
      if (!value) setFailed(true);
    }).catch(() => { if (active && activeAttempt.current === attempt) setFailed(true); });
    return () => { active = false; release(); };
  }, [attempt, entry.localPath]);

  const retryPhoto = () => {
    activeAttempt.current++;
    setAttempt(activeAttempt.current);
    setUri(undefined);
    setFailed(false);
    setPreviewFailed(false);
  };

  async function handleExport() {
    if (actionPending.current) return;
    actionPending.current = true;
    setPhotoAction("export");
    setExportFeedback(undefined);
    try {
      const result = await exportMedia(entry.localPath, {
        kind: entry.kind as AlbumPhotoKind,
        createdAt: entry.createdAt,
        entryId: entry.id,
      });
      if (!mounted.current) return;
      setExportFeedback(getExportFeedback(result, isWeb));
    } catch {
      if (mounted.current) {
        setExportFeedback({
          message: isWeb ? "照片导出失败，请稍后重试。" : "保存到系统相册失败，请稍后重试。",
          isError: true,
        });
      }
    } finally {
      actionPending.current = false;
      if (mounted.current) setPhotoAction(undefined);
    }
  }

  async function handleShare() {
    if (actionPending.current) return;
    actionPending.current = true;
    setPhotoAction("share");
    setExportFeedback(undefined);
    try {
      const result = await shareMedia(entry.localPath, {
        kind: entry.kind as AlbumPhotoKind,
        createdAt: entry.createdAt,
        entryId: entry.id,
      });
      if (!mounted.current) return;
      setExportFeedback(getShareFeedback(result));
    } catch {
      if (mounted.current) {
        setExportFeedback({ message: "未能调起系统分享，请稍后重试。", isError: true });
      }
    } finally {
      actionPending.current = false;
      if (mounted.current) setPhotoAction(undefined);
    }
  }

  const photoBusy = photoAction !== undefined;
  const photoReady = !!uri && !failed && !previewFailed;

  return (
    <>
      {failed ? (
        <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="重试加载照片" onPress={retryPhoto} style={styles.squareTile} contentStyle={styles.tileFallback}>
          <Ionicons name="refresh-outline" size={18} color={ui.muted} />
        </PressableScale>
      ) : uri ? (
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={`查看照片 ${dotDate}`}
          onPress={() => { setExportFeedback(undefined); setPreviewFailed(false); setPreview(true); }}
          style={styles.squareTile}
          contentStyle={styles.squareTileInner}
        >
          <Image
            key={attempt}
            source={{ uri }}
            contentFit="cover"
            transition={0}
            cachePolicy="memory-disk"
            style={styles.tileImage}
            onError={() => { if (activeAttempt.current === attempt) setFailed(true); }}
          />
          {attr.kind === "COMPANION" && (
            <View style={[styles.cornerBadge, { borderColor: ui.onDark }]}>
              <StableAvatar entityId={attr.id} name={attr.name ?? "家机"} role="companion" uri={attr.avatar} size={18} />
            </View>
          )}
        </PressableScale>
      ) : (
        <View style={[styles.squareTile, styles.tilePlaceholder]} />
      )}

      <MediaLightbox
        visible={preview}
        frostedBackdrop
        title=""
        closeLabel="关闭大图"
        onClose={() => { if (!actionPending.current) setPreview(false); }}
        headerActions={
          <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={styles.previewCapsule}>
            <View style={styles.previewActions}>
              {isWeb && (
                <PressableScale
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={photoAction === "export" ? "导出中" : "下载原图"}
                  disabled={photoBusy || !photoReady}
                  onPress={() => void handleExport()}
                  style={[styles.capsuleAction, (photoBusy || !photoReady) && styles.capsuleActionDisabled]}
                >
                  <Ionicons name="download-outline" size={16} color={skin.colors.ink} />
                  <Text style={[styles.capsuleActionText, { color: skin.colors.ink }]}>
                    {photoAction === "export" ? "导出中…" : "下载"}
                  </Text>
                </PressableScale>
              )}
              {isNativePhotoSupported && (
                <>
                  <PressableScale
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel={photoAction === "share" ? "分享中" : "分享图片"}
                    disabled={photoBusy || !photoReady}
                    onPress={() => void handleShare()}
                    style={[styles.capsuleAction, (photoBusy || !photoReady) && styles.capsuleActionDisabled]}
                  >
                    <Ionicons name="share-outline" size={16} color={skin.colors.ink} />
                    <Text style={[styles.capsuleActionText, { color: skin.colors.ink }]}>
                      {photoAction === "share" ? "分享中…" : "分享"}
                    </Text>
                  </PressableScale>
                  <PressableScale
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel={photoAction === "export" ? "保存中" : "保存图片"}
                    disabled={photoBusy || !photoReady}
                    onPress={() => void handleExport()}
                    style={[styles.capsuleAction, (photoBusy || !photoReady) && styles.capsuleActionDisabled]}
                  >
                    <Ionicons name="download-outline" size={16} color={skin.colors.ink} />
                    <Text style={[styles.capsuleActionText, { color: skin.colors.ink }]}>
                      {photoAction === "export" ? "保存中…" : "保存"}
                    </Text>
                  </PressableScale>
                </>
              )}
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="删除"
                disabled={photoBusy}
                onPress={() => {
                  if (!actionPending.current) setPreview(false);
                  onDeleteRequest();
                }}
                style={[styles.capsuleAction, photoBusy && styles.capsuleActionDisabled]}
              >
                <Ionicons name="trash-outline" size={16} color={ui.danger} />
                <Text style={[styles.capsuleActionText, { color: ui.danger }]}>删除</Text>
              </PressableScale>
            </View>
          </LiquidGlassSurface>
        }
        notice={exportFeedback ? (
          <Text
            accessibilityLiveRegion="polite"
            accessibilityRole={exportFeedback.isError ? "alert" : undefined}
            style={[s.meta, styles.previewNotice, { color: exportFeedback.isError ? ui.danger : skin.colors.inkSub }]}
          >
            {exportFeedback.message}
          </Text>
        ) : undefined}
        items={[{
          key: `album:${attempt}`,
          canZoom: photoReady,
          render: () => (
            failed || previewFailed ? (
              <View style={styles.previewFailure}>
                <Text accessibilityRole="alert" style={[s.body, { color: skin.colors.ink }]}>照片加载失败</Text>
                <CommunityButton label="重试加载照片" disabled={photoBusy} onPress={retryPhoto} />
              </View>
            ) : uri ? (
              <View style={styles.lightboxPhotoWrap}>
                <Image
                  key={attempt}
                  accessibilityLabel={`照片 ${dotDate}`}
                  source={{ uri }}
                  contentFit="contain"
                  transition={0}
                  cachePolicy="memory-disk"
                  style={styles.fullPhoto}
                  onError={() => { if (activeAttempt.current === attempt) setPreviewFailed(true); }}
                />
                <View style={styles.lightboxAttrRow}>
                  {attr.kind === "COMPANION" ? (
                    <>
                      <StableAvatar entityId={attr.id} name={attr.name ?? "家机"} role="companion" uri={attr.avatar} size={18} />
                      <Text style={[styles.lightboxAttrText, { color: ui.onDark }]}>
                        {attr.name}存入 · {dotDate}
                      </Text>
                    </>
                  ) : (
                    <Text style={[styles.lightboxAttrText, { color: ui.onDark }]}>
                      你存入 · {dotDate}
                    </Text>
                  )}
                </View>
              </View>
            ) : (
              <DewdropLoader size="sm" style={styles.fullPhoto} accessibilityLabel="正在读取照片" />
            )
          ),
        }]}
      />
    </>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  listContent: { paddingBottom: 48 },
  headerBlock: { gap: 10, paddingBottom: 12 },
  headerPad: { paddingHorizontal: CHROME.screenInset },
  segmentWrap: { paddingHorizontal: CHROME.screenInset },
  circleHeaderBtn: { width: 44, height: 44, borderRadius: 22, overflow: "hidden" },
  circleHeaderBtnInner: { flex: 1, alignItems: "center", justifyContent: "center" },
  errorBox: { paddingHorizontal: CHROME.screenInset, gap: 8 },
  emptyPad: { paddingHorizontal: CHROME.screenInset, paddingTop: 24 },
  centerLoader: { paddingVertical: 40, alignItems: "center", justifyContent: "center" },
  monthSection: { marginBottom: 14 },
  monthHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: 8,
  },
  monthTitle: { fontSize: 13.5, fontWeight: "600", color: ui.ink, fontVariant: ["tabular-nums"] },
  monthCount: { fontSize: 12.5, color: ui.muted, fontVariant: ["tabular-nums"] },
  gridWrap: { gap: 2 },
  gridRow: { flexDirection: "row", gap: 2 },
  gridCell: { flex: 1, aspectRatio: 1 },
  squareTile: { width: "100%", height: "100%", borderRadius: 2, overflow: "hidden" },
  squareTileInner: { width: "100%", height: "100%" },
  tileImage: { width: "100%", height: "100%" },
  tilePlaceholder: { backgroundColor: ui.accentWash },
  tileFallback: { width: "100%", height: "100%", backgroundColor: ui.accentWash, alignItems: "center", justifyContent: "center" },
  cornerBadge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  quoteRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: 16,
    gap: 12,
  },
  quoteContent: { flex: 1, minWidth: 0, gap: 6 },
  quoteText: { fontSize: 16, lineHeight: 24, color: ui.ink },
  quoteMeta: { fontSize: 12, color: ui.muted, fontVariant: ["tabular-nums"] },
  moreBtn: { width: 36, height: 36, borderRadius: RADIUS.chip },
  moreBtnInner: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  deviceFootnote: {
    textAlign: "center",
    fontSize: 12,
    color: ui.muted,
    paddingTop: 18,
  },
  previewCapsule: { borderRadius: RADIUS.pill },
  previewActions: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, minHeight: 40 },
  capsuleAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, minHeight: 40 },
  capsuleActionDisabled: { opacity: 0.45 },
  capsuleActionText: { fontSize: 13, fontWeight: "600" },
  previewNotice: { paddingHorizontal: 16, paddingBottom: 6 },
  previewFailure: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
  lightboxPhotoWrap: { flex: 1, width: "100%", justifyContent: "center", gap: 12 },
  fullPhoto: { flex: 1, width: "100%" },
  lightboxAttrRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingBottom: 12,
  },
  lightboxAttrText: { fontSize: 12.5, fontVariant: ["tabular-nums"] },
});
