import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { MediaLightbox } from "../components/MediaLightbox";
import { PressableScale } from "../components/PressableScale";
import { StableAvatar } from "../components/StableAvatar";
import { SubPageHeader } from "../components/SubPageHeader";
import type { HomeScope } from "../home/keys";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import {
  getExportFeedback,
  getShareFeedback,
  type AlbumPhotoKind,
} from "./actions";
import {
  formatAlbumDateTime,
  formatAlbumDotDate,
  albumRows,
  resolveAlbumAttribution,
  type AlbumPhotoEntry,
} from "./album-layout";
import { exportMedia, findMedia, shareMedia } from "./mediaFiles";
import { addAlbumPhoto, deleteAlbumEntry, listAlbum, type AlbumAttribution, type AlbumEntry } from "./store";

type AlbumProps = { scope: HomeScope; onBack?: () => void };

export function AlbumScreen(props: AlbumProps) {
  const { ownerId, companionId } = props.scope;
  return <ScopedAlbum key={JSON.stringify([ownerId, companionId])} {...props} />;
}

function ScopedAlbum({ scope, onBack }: AlbumProps) {
  const s = useCommunityStyles();
  const styles = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [items, setItems] = useState<AlbumEntry[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string>();
  const request = useRef(0);
  const pending = useRef(false);
  const active = useRef(false);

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
      if (active.current) {
        setDeleteTargetId(undefined);
        setError(failure);
      }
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

  const { width, fontScale } = useWindowDimensions();
  const rows = useMemo(() => albumRows(items ?? [], width, fontScale), [items, width, fontScale]);

  const headerNode = (
    <View style={styles.headerBlock}>
      <View style={styles.headerPad}>
        <SubPageHeader inset={false}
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
      {error !== "" && (
        <View accessibilityRole="alert" style={styles.errorBox}>
          <Text style={s.error}>{error}</Text>
          <CommunityButton label="重新加载" onPress={() => { setError(""); void refresh(); }} />
        </View>
      )}
    </View>
  );

  const footerNode = items && rows.length > 0
    ? <Text style={styles.deviceFootnote}>仅保存于当前设备</Text>
    : undefined;

  return (
    <>
      <FlatList
        style={s.page}
        contentContainerStyle={styles.listContent}
        data={rows}
        keyExtractor={row => row.key}
        ListHeaderComponent={headerNode}
        ListFooterComponent={footerNode}
        ListEmptyComponent={error ? undefined : items ? (
          <View style={styles.emptyPad}>
            <GlassEmptyState
              icon="images-outline"
              title="还没有照片"
              subtitle="可以从手机选照片，也可以在小家里拍一张。"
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
        renderItem={({ item: row }) => (
          <View>
            {row.month && <View style={styles.monthHeader}>
              <Text accessibilityRole="header" style={styles.monthTitle}>{row.month}</Text>
              <Text style={styles.monthCount}>{row.count} 张</Text>
            </View>}
            <View style={styles.gridRow}>
              {row.photos.map(photo => (
                <View key={photo.id} style={[styles.gridCell, row.tracks === 1 && styles.solo]}>
                  <AlbumPhotoCell entry={photo} onDeleteRequest={() => setDeleteTargetId(photo.id)} />
                </View>
              ))}
              {Array.from({ length: row.tracks - row.photos.length }, (_, i) =>
                <View key={i} style={styles.gridCell} />)}
            </View>
          </View>
        )}
      />

      <GlassConfirmSheet
        visible={Boolean(deleteTargetId)}
        title="确认删除？"
        message="删除后仅从当前设备移除，无法恢复。"
        confirmLabel="删除"
        danger
        busy={busy}
        onClose={() => { if (!busy) setDeleteTargetId(undefined); }}
        onConfirm={() => {
          if (deleteTargetId) {
            void change(() => deleteAlbumEntry(scope, deleteTargetId), "这张照片没能删除。");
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
  const [chromeVisible, setChromeVisible] = useState(true);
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
  const dateTimeLabel = formatAlbumDateTime(entry.createdAt);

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
        setExportFeedback({ message: "未能打开分享面板，请稍后重试。", isError: true });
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
        <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="重试加载照片"
          accessibilityHint="长按可移除这条相册记录" onLongPress={onDeleteRequest}
          accessibilityActions={[{ name: "delete", label: "删除照片" }]}
          onAccessibilityAction={event => { if (event.nativeEvent.actionName === "delete") onDeleteRequest(); }}
          onPress={retryPhoto} style={styles.squareTile} contentStyle={styles.tileFallback}>
          <Ionicons name="refresh-outline" size={18} color={ui.muted} />
        </PressableScale>
      ) : uri ? (
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={`查看照片 ${dotDate}`}
          onPress={() => {
            setExportFeedback(undefined);
            setPreviewFailed(false);
            setChromeVisible(true);
            setPreview(true);
          }}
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
        chromeVisible={chromeVisible}
        onSingleTap={() => setChromeVisible(v => !v)}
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
                  style={(photoBusy || !photoReady) && styles.capsuleActionDisabled}
                  contentStyle={styles.capsuleAction}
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
                    style={(photoBusy || !photoReady) && styles.capsuleActionDisabled}
                    contentStyle={styles.capsuleAction}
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
                    style={(photoBusy || !photoReady) && styles.capsuleActionDisabled}
                    contentStyle={styles.capsuleAction}
                  >
                    <Ionicons name="download-outline" size={16} color={skin.colors.ink} />
                    <Text style={[styles.capsuleActionText, { color: skin.colors.ink }]}>
                      {photoAction === "export" ? "保存中…" : "保存"}
                    </Text>
                  </PressableScale>
                </>
              )}
            </View>
          </LiquidGlassSurface>
        }
        footer={
          <View style={[styles.lightboxBottomBar, { backgroundColor: ui.scrim }]}>
            <View style={styles.lightboxAttrLeft}>
              {attr.kind === "COMPANION" ? (
                <>
                  <StableAvatar entityId={attr.id} name={attr.name ?? "家机"} role="companion" uri={attr.avatar} size={20} />
                  <Text style={[styles.lightboxAttrText, { color: ui.onDark }]}>
                    {attr.name} · {dateTimeLabel}
                  </Text>
                </>
              ) : (
                <Text style={[styles.lightboxAttrText, { color: ui.onDark }]}>
                  你 · {dateTimeLabel}
                </Text>
              )}
            </View>
            <PressableScale
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel="删除照片"
              disabled={photoBusy}
              onPress={() => {
                if (actionPending.current) return;
                setPreview(false);
                onDeleteRequest();
              }}
              style={styles.lightboxDeleteBtn}
              contentStyle={styles.lightboxDeleteInner}
            >
              <Ionicons name="trash-outline" size={18} color={ui.onDark} />
            </PressableScale>
          </View>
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
  headerBlock: { gap: 10, paddingBottom: 6 },
  headerPad: { paddingHorizontal: CHROME.screenInset },
  circleHeaderBtn: { width: 44, height: 44, borderRadius: 22, overflow: "hidden" },
  circleHeaderBtnInner: { flex: 1, alignItems: "center", justifyContent: "center" },
  errorBox: { paddingHorizontal: CHROME.screenInset, gap: 8 },
  emptyPad: { paddingHorizontal: CHROME.screenInset, paddingTop: 48 },
  centerLoader: { paddingVertical: 40, alignItems: "center", justifyContent: "center" },
  monthHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: CHROME.screenInset,
    flexWrap: "wrap",
    paddingTop: SPACING.sectionGap,
    paddingBottom: SPACING.gridGap,
  },
  monthTitle: { fontSize: 17, fontWeight: "600", color: ui.ink, fontVariant: ["tabular-nums"] },
  monthCount: { fontSize: 12.5, color: ui.muted, fontVariant: ["tabular-nums"] },
  gridRow: {
    flexDirection: "row", gap: SPACING.concentricPadding,
    paddingHorizontal: CHROME.screenInset, paddingBottom: SPACING.concentricPadding,
  },
  solo: { aspectRatio: 4 / 3 },
  gridCell: { flex: 1, aspectRatio: 1 },
  squareTile: { width: "100%", height: "100%", borderRadius: RADIUS.control, overflow: "hidden" },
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
  fullPhoto: { flex: 1, width: "100%" },
  lightboxBottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  lightboxAttrLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  lightboxAttrText: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  lightboxDeleteBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  lightboxDeleteInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
