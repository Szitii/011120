import { useEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions, FlatList, Platform, Share, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { setStringAsync } from "expo-clipboard";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CommunityButton, useCommunityStyles } from "../community/components";
import { GlassPopover, type GlassPopoverItem } from "../components/GlassPopover";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { SubPageHeader } from "../components/SubPageHeader";
import { CHROME, RADIUS, SOFT_SURFACE_SHADOW, SPACING } from "../theme/layoutTokens";
import { MediaLightbox } from "../components/MediaLightbox";
import { useSkin } from "../theme/SkinProvider";
import type { HomeScope } from "../home/keys";
import {
  canUseWebShare,
  formatAlbumDate,
  formatQuoteShareText,
  getExportFeedback,
  getShareFeedback,
  isShareAbortError,
  shareTextOnWeb,
  type AlbumPhotoKind,
} from "./actions";
import { addAlbumPhoto, deleteAlbumEntry, listAlbum, type AlbumEntry, type QuoteInput } from "./store";
import { exportMedia, findMedia, shareMedia } from "./mediaFiles";

interface InlineFeedback {
  id: string;
  message: string;
  isError: boolean;
}

function albumRows(items: AlbumEntry[], singleColumn: boolean): AlbumEntry[][] {
  const rows: AlbumEntry[][] = [];
  for (const entry of items) {
    const last = rows.at(-1);
    if (!singleColumn && entry.kind !== "chat_quote" && last?.length === 1 && last[0]?.kind !== "chat_quote") last.push(entry);
    else rows.push([entry]);
  }
  return rows;
}

type AlbumProps = { scope: HomeScope; onBack?: () => void };

export function AlbumScreen(props: AlbumProps) {
  const { ownerId, companionId } = props.scope;
  return <ScopedAlbum key={JSON.stringify([ownerId, companionId])} {...props} />;
}

function ScopedAlbum({ scope, onBack }: AlbumProps) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const [items, setItems] = useState<AlbumEntry[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState<{ kind: "menu" | "confirm"; id: string }>();
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = width < 360 || fontScale > 1.25;
  const request = useRef(0);
  const [quoteActionKey, setQuoteActionKey] = useState<string>();
  const [quoteFeedback, setQuoteFeedback] = useState<InlineFeedback>();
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
    setOverlay(undefined);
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
        setOverlay(prev => prev?.kind === "confirm" ? undefined : prev);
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
    setQuoteFeedback(undefined);
    let copied = false;
    try {
      copied = await setStringAsync(formatQuoteShareText(quote));
    } catch {
      copied = false;
    } finally {
      quotePending.current = false;
      if (active.current) {
        setQuoteActionKey(undefined);
        setQuoteFeedback({
          id: entryId,
          message: copied ? "金句已复制到剪贴板。" : "复制失败，请长按文字手动复制。",
          isError: !copied,
        });
      }
    }
  }

  async function shareQuote(entryId: string, quote: QuoteInput) {
    if (quotePending.current) return;
    const message = formatQuoteShareText(quote);
    quotePending.current = true;
    setQuoteActionKey(`${entryId}:share`);
    setQuoteFeedback(undefined);
    try {
      if (Platform.OS === "web") {
        const shared = await shareTextOnWeb(message);
        if (!shared && active.current) {
          setQuoteFeedback({ id: entryId, message: "当前浏览器不支持系统分享，请使用复制。", isError: true });
        }
      } else {
        await Share.share({ message });
      }
    } catch (shareError) {
      if (active.current && !isShareAbortError(shareError)) {
        setQuoteFeedback({
          id: entryId,
          message: Platform.OS === "web" ? "未能调起系统分享，请改用复制。" : "未能调起系统分享，请稍后重试。",
          isError: true,
        });
      }
    } finally {
      quotePending.current = false;
      if (active.current) setQuoteActionKey(undefined);
    }
  }

  const quoteBusy = quoteActionKey !== undefined;
  const rows = useMemo(() => albumRows(items ?? [], singleColumn), [items, singleColumn]);

  return (
    <FlatList
      style={s.page}
      contentContainerStyle={styles.listContent}
      data={rows}
      keyExtractor={row => row[0]!.id}
      ListHeaderComponent={<View style={styles.header}>
        <SubPageHeader
          title="相册"
          onBack={onBack}
          right={
            <CommunityButton primary label="添加照片" disabled={busy || !items}
              onPress={() => void change(importPhoto, "照片没保存成功，请再试一次。")} />
          }
        />
        <Text style={[s.meta, styles.headerSub]}>照片与珍藏瞬间都保存在当前设备。</Text>
        {error !== "" && <View accessibilityRole="alert" style={styles.headerSub}>
          <Text style={s.body}>{error}</Text>
          <CommunityButton label="重新加载" onPress={() => { setError(""); void refresh(); }} />
        </View>}
      </View>}
      ListEmptyComponent={error ? undefined : items ? <View style={[s.card, styles.empty]}>
          <Image source={require("../../assets/album-polaroid.png")} style={styles.emptyIcon} contentFit="contain" />
          <Text style={s.author}>还没有留念</Text>
          <Text style={s.meta}>可以在小家拍张照片，或从聊天里留下一句话。</Text>
        </View>
        : <DewdropLoader size="sm" accessibilityLabel="正在读取相册" />}
      renderItem={({ item: row }) => <View style={styles.gridRow}>
        {row.map(item => {
          const cardTitle = item.kind === "room_snapshot" ? "小家拍立得" : item.kind === "local_photo" ? "照片" : "珍藏瞬间";
          const dateLabel = formatAlbumDate(item.kind === "chat_quote" ? item.quote.sentAt : item.createdAt);
          const popoverItems: GlassPopoverItem[] = [];
          if (item.kind === "chat_quote") {
            popoverItems.push({
              key: "copy",
              label: quoteActionKey === `${item.id}:copy` ? "复制中…" : "复制金句",
              icon: "copy-outline",
              disabled: busy || quoteBusy,
              onPress: () => void copyQuote(item.id, item.quote),
            });
            if (canShareQuote) {
              popoverItems.push({
                key: "share",
                label: quoteActionKey === `${item.id}:share` ? "分享中…" : "分享",
                icon: "share-outline",
                disabled: busy || quoteBusy,
                onPress: () => void shareQuote(item.id, item.quote),
              });
            }
          }
          popoverItems.push({
            key: "delete",
            label: "删除",
            icon: "trash-outline",
            destructive: true,
            disabled: busy || quoteBusy,
            onPress: () => setOverlay({ kind: "confirm", id: item.id }),
          });

          return (
            <View key={item.id} style={[s.card, styles.albumCard]}>
              {item.kind === "chat_quote" ? (
                <View style={styles.quoteWrap}>
                  <View style={styles.polaroidMetaRow}>
                    <Text style={[s.author, { flexShrink: 1 }]}>{cardTitle}</Text>
                    <PressableScale
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityLabel="更多操作"
                      onPress={() => setOverlay({ kind: "menu", id: item.id })}
                      style={styles.moreBtn}
                      contentStyle={styles.moreBtnInner}
                    >
                      <Ionicons name="ellipsis-horizontal" size={16} color={ui.muted} />
                    </PressableScale>
                  </View>
                  <Text selectable style={s.body}>{item.quote.text}</Text>
                  <Text style={s.meta}>{`${item.quote.speaker} · ${dateLabel}`}</Text>
                </View>
              ) : (
                <>
                  <AlbumPhoto
                    entryId={item.id}
                    createdAt={item.createdAt}
                    kind={item.kind}
                    path={item.localPath}
                    onDeleteRequest={() => setOverlay({ kind: "confirm", id: item.id })}
                  />
                  <View style={styles.polaroidFooter}>
                    <View style={styles.polaroidCopy}>
                      <Text style={s.author} numberOfLines={1}>{cardTitle}</Text>
                      <Text style={s.meta} numberOfLines={1}>{dateLabel}</Text>
                    </View>
                    <PressableScale
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityLabel="更多操作"
                      onPress={() => setOverlay({ kind: "menu", id: item.id })}
                      style={styles.moreBtn}
                      contentStyle={styles.moreBtnInner}
                    >
                      <Ionicons name="ellipsis-horizontal" size={16} color={ui.muted} />
                    </PressableScale>
                  </View>
                </>
              )}
              <GlassPopover
                visible={overlay?.kind === "menu" && overlay.id === item.id}
                onClose={() => setOverlay(prev => prev?.kind === "menu" ? undefined : prev)}
                items={popoverItems}
              />
              {overlay?.kind === "confirm" && overlay.id === item.id && (
                <View style={s.row}>
                  <CommunityButton label="确认删除" disabled={busy || quoteBusy}
                    onPress={() => void change(() => deleteAlbumEntry(scope, item.id), "这条留念没能删除。")} />
                  <CommunityButton label="取消" disabled={busy || quoteBusy} onPress={() => setOverlay(prev => prev?.kind === "confirm" ? undefined : prev)} />
                </View>
              )}
              {item.kind === "chat_quote" && quoteFeedback?.id === item.id && (
                <Text
                  accessibilityLiveRegion="polite"
                  accessibilityRole={quoteFeedback.isError ? "alert" : undefined}
                  style={s.meta}
                >
                  {quoteFeedback.message}
                </Text>
              )}
            </View>
          );
        })}
        {!singleColumn && row.length === 1 && row[0]?.kind !== "chat_quote" && <View style={styles.emptyColumn} />}
      </View>}
    />
  );
}

function AlbumPhoto({
  entryId,
  createdAt,
  kind,
  path,
  onDeleteRequest,
}: {
  entryId: string;
  createdAt: string;
  kind: AlbumPhotoKind;
  path: string;
  onDeleteRequest?: () => void;
}) {
  const s = useCommunityStyles();
  const { skin, ui } = useSkin();
  const [preview, setPreview] = useState(false);
  const [uri, setUri] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const activeAttempt = useRef(0);
  const retryPhoto = () => {
    activeAttempt.current++;
    setAttempt(activeAttempt.current);
    setUri(undefined);
    setFailed(false);
    setPreviewFailed(false);
  };
  const [photoAction, setPhotoAction] = useState<"export" | "share">();
  const [exportFeedback, setExportFeedback] = useState<{ message: string; isError: boolean }>();
  const actionPending = useRef(false);
  const mounted = useRef(true);
  const isWeb = Platform.OS === "web";
  const isNativePhotoSupported = Platform.OS === "ios" || Platform.OS === "android";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let url: string | undefined;
    function release() { if (Platform.OS === "web" && url) URL.revokeObjectURL(url); }
    void findMedia(path).then(value => {
      url = value;
      if (!active || activeAttempt.current !== attempt) { release(); return; }
      setUri(value);
      if (!value) setFailed(true);
    }).catch(() => { if (active && activeAttempt.current === attempt) setFailed(true); });
    return () => { active = false; release(); };
  }, [attempt, path]);

  async function handleExport() {
    if (actionPending.current) return;
    actionPending.current = true;
    setPhotoAction("export");
    setExportFeedback(undefined);
    try {
      const result = await exportMedia(path, { kind, createdAt, entryId });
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
      const result = await shareMedia(path, { kind, createdAt, entryId });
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


  const snapshot = kind === "room_snapshot";
  const label = snapshot ? "小家拍立得" : "本地照片";
  const photoBusy = photoAction !== undefined;
  const photoReady = !!uri && !failed && !previewFailed;
  const open = () => {
    setExportFeedback(undefined);
    setPreviewFailed(false);
    setPreview(true);
  };
  const close = () => {
    if (actionPending.current) return;
    setPreview(false);
  };
  return <>
    {failed ? <>
      <Text accessibilityRole="alert" style={s.meta}>这张照片暂时无法读取。</Text>
      <CommunityButton label="重试加载照片" onPress={retryPhoto} />
    </> : uri ? <PressableScale variant="card" haptic="selection" accessibilityRole="button" accessibilityLabel={`查看大图：${label}`} onPress={open}>
      <Image key={attempt} source={{ uri }} contentFit="cover" style={styles.photo}
        onError={() => { if (activeAttempt.current === attempt) setFailed(true); }} />
    </PressableScale> : <DewdropLoader size="sm" accessibilityLabel="正在读取照片" />}
    <MediaLightbox
      visible={preview}
      frostedBackdrop
      title={label}
      closeLabel="关闭大图"
      onClose={close}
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
            {onDeleteRequest && (
              <PressableScale
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="删除"
                disabled={photoBusy}
                onPress={() => {
                  close();
                  onDeleteRequest();
                }}
                style={[styles.capsuleAction, photoBusy && styles.capsuleActionDisabled]}
              >
                <Ionicons name="trash-outline" size={16} color={ui.danger} />
                <Text style={[styles.capsuleActionText, { color: ui.danger }]}>删除</Text>
              </PressableScale>
            )}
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
        render: () => (
          failed || previewFailed ? (
            <View style={styles.previewFailure}>
              <Text accessibilityRole="alert" style={[s.body, { color: skin.colors.ink }]}>照片加载失败</Text>
              <CommunityButton label="重试加载照片" disabled={photoBusy} onPress={retryPhoto} />
            </View>
          ) : uri ? (
            <View style={[styles.polaroidLightboxFrame, SOFT_SURFACE_SHADOW, {
              backgroundColor: skin.isDark ? "#F2F0EC" : "#FAF9F7",
              shadowColor: ui.shadow,
            }]}>
              <Image
                key={attempt}
                accessibilityLabel={label}
                source={{ uri }}
                contentFit="contain"
                style={styles.fullPhoto}
                onError={() => { if (activeAttempt.current === attempt) setPreviewFailed(true); }}
              />
              <View style={styles.polaroidLightboxFooter}>
                <Text style={styles.polaroidLightboxCaption}>{label}</Text>
                <Text style={styles.polaroidLightboxDate}>{formatAlbumDate(createdAt)}</Text>
              </View>
            </View>
          ) : (
            <DewdropLoader size="sm" style={styles.fullPhoto} accessibilityLabel="正在读取照片" />
          )
        ),
      }]}
    />
  </>;
}

const styles = StyleSheet.create({
  listContent: { paddingBottom: 48, gap: CHROME.gridGap },
  header: { gap: 4, marginBottom: 4 },
  headerSub: { paddingHorizontal: CHROME.screenInset },
  gridRow: { flexDirection: "row", gap: CHROME.gridGap, paddingHorizontal: CHROME.screenInset, alignItems: "stretch" },
  albumCard: { flex: 1, minWidth: 0, padding: SPACING.concentricPadding, borderRadius: RADIUS.cardOuter, gap: 8 },
  polaroidFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, paddingHorizontal: 4, paddingBottom: 2 },
  polaroidMetaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  polaroidCopy: { flex: 1, minWidth: 0, gap: 2 },
  quoteWrap: { padding: 4, gap: 6 },
  moreBtn: { width: 32, height: 32, borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  moreBtnInner: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  emptyColumn: { flex: 1, minWidth: 0 },
  photo: { width: "100%", aspectRatio: 1, borderRadius: RADIUS.cardInner },
  empty: { alignItems: "center", paddingVertical: 24 },
  emptyIcon: { width: 52, height: 50 },
  previewCapsule: { borderRadius: RADIUS.pill },
  previewActions: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, minHeight: 40 },
  capsuleAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, minHeight: 40 },
  capsuleActionDisabled: { opacity: 0.45 },
  capsuleActionText: { fontSize: 13, fontWeight: "600" },
  previewNotice: { paddingHorizontal: 16, paddingBottom: 6 },
  previewFailure: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
  polaroidLightboxFrame: {
    flex: 1,
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    padding: 12,
    paddingBottom: 16,
    borderRadius: RADIUS.cardOuter,
    borderWidth: 0.5,
    borderColor: "rgba(226, 232, 242, 0.85)",
    gap: 10,
  },
  polaroidLightboxFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  polaroidLightboxCaption: { fontSize: 13, fontWeight: "600", color: "#3A3A40" },
  polaroidLightboxDate: { fontSize: 12, color: "#7B7A82" },
  fullPhoto: { flex: 1, width: "100%", borderRadius: RADIUS.cardInner },
});
