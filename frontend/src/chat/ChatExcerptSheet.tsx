import { captureFileUri, captureSize } from "./captureSize";
import { useCallback, useRef, useState, type ComponentRef } from "react";
import { PixelRatio, Platform, StyleSheet, Text, View } from "react-native";
import { captureRef, releaseCapture } from "react-native-view-shot";
import type { ChatMessage } from "../../../contracts/chat";
import { exportImageToLibrary } from "../album/mediaFiles";
import { BottomSheet } from "../components/BottomSheet";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { addAlbumPhoto } from "../album/store";
import { CommunityButton } from "../community/components";
import { useSkin } from "../theme/SkinProvider";
import { TopGlassToast } from "../components/TopGlassToast";
import { SPACING } from "../theme/layoutTokens";
import { excerptLines } from "./excerpt";

export function ChatExcerptSheet({ messages, ids, unavailable, album, albumName, renderChat, onClose }: {
  messages: ChatMessage[];
  ids: string[];
  unavailable: (id: string) => boolean;
  albumName?: string;
  album?: { ownerId: string; companionId: string };
  renderChat: (items: ChatMessage[], selection: Map<string, string>, anonymous: boolean,
    onReady: (path: string) => void) => React.ReactNode;
  onClose: () => void;
}) {
  const { ui } = useSkin();
  const lines = excerptLines(messages, ids, unavailable);
  const selection = new Map(lines.map(line => [line.id, line.text]));
  const saved = useRef(false);
  const layout = useRef<{ width: number; height: number } | undefined>(undefined);
  const clearNotice = useCallback(() => setNotice(""), []);
  const [anonymous, setAnonymous] = useState(true);
  const [ready, setReady] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<"share" | "phone" | "home">();
  const [notice, setNotice] = useState("");
  const capture = useRef<ComponentRef<typeof View>>(null);
  const lock = useRef(false);
  const reviewed = !!ids.length && ids.length === lines.length && ids.length === selection.size;
  const imagesReady = messages.every(message => message.images?.every(image => ready.has(image.path)) ?? true);
  const signature = reviewed ? JSON.stringify([anonymous, album, messages, [...selection]]) : "";
  const latest = useRef({ signature, unavailable });
  latest.current = { signature, unavailable };

  async function output(target: "share" | "phone" | "home") {
    const view = capture.current;
    const current = () => !!view && capture.current === view && signature === latest.current.signature
      && lines.every(line => !latest.current.unavailable(line.id));
    if ((target === "home" && saved.current) || lock.current || !imagesReady || !reviewed || !view || !current()) return;
    const bounds = layout.current;
    const size = bounds && captureSize(bounds.width, bounds.height, PixelRatio.get(), Platform.OS === "ios");
    if (!size) {
      setNotice(bounds ? "截图过长，请减少选择后重试。" : "预览正在排版，请稍后重试。");
      return;
    }
    lock.current = true;
    setBusy(target);
    setNotice("");
    let temporary: string | undefined;
    try {
      const web = Platform.OS === "web";
      temporary = await captureRef(view, { ...size, format: "png", result: web ? "data-uri" : "tmpfile" });
      const uri = captureFileUri(temporary);
      if (!current()) return;
      if (target === "home") {
        if (!album) return;
        await addAlbumPhoto(album, "local_photo", uri, "png");
        saved.current = true;
        setNotice(`已存到 ${albumName ?? "家机"} 的小家相册`);
      } else if (web) {
        const link = document.createElement("a");
        link.href = uri;
        link.download = "chat.png";
        link.click();
        setNotice("已请求下载图片。");
      } else if (target === "share") {
        const sharing = await import("expo-sharing");
        if (!await sharing.isAvailableAsync()) { setNotice("当前无法打开分享面板，可以先保存图片。"); return; }
        if (current()) await sharing.shareAsync(uri, { mimeType: "image/png", UTI: "public.png" });
      } else {
        const result = await exportImageToLibrary(() => current() ? uri : undefined);
        setNotice(result.status === "saved" ? "已保存到系统相册。" :
          result.status === "denied" ? "请允许添加照片后再试。" : "未能保存，请重试。");
      }
    } catch {
      setNotice("图片导出失败，请缩短摘录后重试。");
    } finally {
      lock.current = false;
      setBusy(undefined);
      if (temporary && Platform.OS !== "web") releaseCapture(temporary);
    }
  }

  const disabled = !!busy || !imagesReady;
  return <BottomSheet visible onClose={() => { if (!lock.current) onClose(); }}
    overlay={<TopGlassToast message={notice || undefined} onHide={clearNotice}
      icon={saved.current && notice.startsWith("已存到") ? "checkmark-circle-outline" : "information-circle-outline"} />}
    headerContent={<View style={styles.toggle}>
      <Text style={{ color: ui.ink }}>匿名模式</Text>
      <ElasticSwitch accessibilityLabel="匿名模式" value={anonymous} disabled={!!busy} onValueChange={setAnonymous} />
    </View>}
    actions={reviewed && <View style={styles.actions}>
      {album && <CommunityButton label={saved.current ? "已保存" : busy === "home" ? "保存中…" : "存到小家相册"} disabled={disabled || saved.current}
        onPress={() => void output("home")} />}
      <CommunityButton label={Platform.OS === "web" ? "下载" : "存到手机"} disabled={disabled} onPress={() => void output("phone")} />
      {Platform.OS !== "web" && <CommunityButton label="分享图片" primary disabled={disabled} onPress={() => void output("share")} />}
    </View>}>
    {reviewed && !imagesReady && <Text style={{ color: ui.muted }}>图片加载完成后可保存或分享。</Text>}
    {reviewed ? <View ref={capture} collapsable={false} onLayout={({ nativeEvent }) => {
      layout.current = nativeEvent.layout;
    }}>
      {renderChat(messages, selection, anonymous, path =>
        setReady(previous => previous.has(path) ? previous : new Set(previous).add(path)))}
    </View> : <Text style={{ color: ui.muted }}>消息已失效，请返回重新选择。</Text>}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  toggle: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: SPACING.gridGap },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.concentricPadding },
});
