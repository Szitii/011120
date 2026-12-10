import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { Image } from "expo-image";
import type { ChatImage } from "../../../contracts/chat";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import type { ChatImageStorage } from "./chat-images";

const STICKER_SIZE = 132;

export function ChatHistoryImage({ image, storage, onOpen, onLongPress, previewUri, sticker, pending }: {
  image: ChatImage;
  storage?: ChatImageStorage;
  onOpen?: (uri: string) => void;
  onLongPress?: () => void;
  previewUri?: string;
  sticker?: boolean;
  pending?: boolean;
}) {
  const { ui } = useSkin();
  const [uri, setUri] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!storage || previewUri) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    let reader: FileReader | undefined;
    setFailed(false);
    setUri(undefined);
    const fail = () => { if (!controller.signal.aborted) setFailed(true); };
    void storage.read(image.path, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (Platform.OS === "web") {
        objectUrl = URL.createObjectURL(blob);
        setUri(objectUrl);
        return;
      }
      reader = new FileReader();
      reader.onerror = fail;
      reader.onload = () => {
        if (!controller.signal.aborted && typeof reader?.result === "string") setUri(reader.result);
      };
      reader.readAsDataURL(blob);
    }).catch(fail);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (reader) { reader.onload = null; reader.onerror = null; }
    };
  }, [attempt, image.path, previewUri, storage]);

  const aspectRatio = image.width && image.height ? Math.min(2, Math.max(0.75, image.width / image.height)) : 1;
  const source = previewUri ?? (failed ? undefined : uri);
  const picture = source ? (
    <Image accessible accessibilityLabel={sticker ? "收藏表情" : "聊天图片"} source={{ uri: source }} cachePolicy="none"
      contentFit="contain" transition={0} onError={previewUri ? undefined : () => setFailed(true)}
      style={{ width: sticker ? STICKER_SIZE : 168, maxWidth: "100%", aspectRatio: sticker ? 1 : aspectRatio,
        borderRadius: sticker ? 0 : RADIUS.bubbleTail }} />
  ) : undefined;
  return <View style={{ gap: 4, opacity: pending ? 0.55 : 1 }} accessibilityState={{ busy: pending }}>
    {source && picture ? (
      onOpen || onLongPress ? <Pressable accessibilityRole="button" accessibilityLabel="查看大图"
        accessibilityActions={onLongPress ? [{ name: "menu", label: "图片操作" }] : undefined}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === "menu") onLongPress?.(); }}
        onPress={() => onOpen?.(source)} onLongPress={onLongPress}>{picture}</Pressable> : picture
    ) : !storage ? <Text style={{ color: ui.ink }}>无法读取这张私聊图片</Text>
      : failed ? <Pressable accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}
          onPress={() => retry(value => value + 1)} onLongPress={onLongPress}>
          <Text style={{ color: ui.accentInk }}>图片加载失败，点此重试</Text>
        </Pressable>
        : <DewdropLoader size="sm" accessibilityLabel="正在加载聊天图片" />}
    {image.seen === false && <Text style={{ color: ui.ink }}>TA 看不到这张图</Text>}
  </View>;
}
