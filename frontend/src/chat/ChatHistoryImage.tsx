import { chatPhotoFrame } from "./photoLayout";
import { useConnectionIssue } from "../state/useConnectionIssue";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import { Image } from "expo-image";
import type { ChatImage } from "../../../contracts/chat";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { useReducedMotion, REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";
import { favoriteDeliveryIndicator, type FavoriteDeliveryStatus } from "./favorite-delivery";
import type { ChatImageStorage } from "./chat-images";

const STICKER_SIZE = 132;
const DELIVERY_SLOT = 20;
const PENDING_IMAGE_OPACITY = 0.55;

export function ChatHistoryImage({ onReady, image, storage, onOpen, onLongPress, previewUri, sticker, delivery, onRetry, onDeliveryShown }: {
  onReady?: () => void;
  image: ChatImage;
  storage?: ChatImageStorage;
  onOpen?: (uri: string) => void;
  onLongPress?: () => void;
  previewUri?: string;
  sticker?: boolean;
  delivery?: FavoriteDeliveryStatus;
  onRetry?: () => void;
  onDeliveryShown?: (path: string) => void;
}) {
  const { ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const indicator = favoriteDeliveryIndicator(delivery);
  const loaderOpacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (delivery !== "sent" || !onDeliveryShown) {
      loaderOpacity.setValue(1);
      return;
    }
    if (reducedMotion) {
      onDeliveryShown(image.path);
      return;
    }
    const fade = Animated.timing(loaderOpacity, {
      toValue: 0, duration: REDUCED_MOTION_FADE_MS, useNativeDriver: Platform.OS !== "web",
    });
    fade.start(({ finished }) => { if (finished) onDeliveryShown(image.path); });
    return () => fade.stop();
  }, [delivery, image.path, loaderOpacity, onDeliveryShown, reducedMotion]);
  const cache = storage?.previews;
  const [uri, setUri] = useState(() => cache?.peek(image.path));
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const offline = useConnectionIssue();
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && failed) retry(value => value + 1);
    wasOffline.current = offline;
  }, [offline, failed]);
  useEffect(() => {
    if (previewUri) { setFailed(false); return; }
    if (!cache) { setFailed(true); return; }
    let live = true;
    setFailed(false);
    void cache.load(image.path).then(value => { if (live) setUri(value); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt, image.path, previewUri, cache]);

  const [natural, setNatural] = useState<{ width: number; height: number }>();
  const source = failed ? undefined : previewUri ?? uri;
  const frame = {
    ...sticker ? { width: STICKER_SIZE, aspectRatio: 1 } :
      chatPhotoFrame(image.width || natural?.width || null, image.height || natural?.height || null),
    maxWidth: "100%" as const, borderRadius: sticker ? 0 : RADIUS.bubbleTail,
  };
  const picture = source ? (
    <Image onLoad={({ source }) => {
      if (!sticker && (!image.width || !image.height)) setNatural({ width: source.width, height: source.height });
      onReady?.();
    }} accessible accessibilityLabel={sticker ? "收藏表情" : "聊天图片"} source={{ uri: source }} cachePolicy="memory"
      contentFit="contain" transition={0} onError={() => {
        if (!previewUri) cache?.forget(image.path);
        setUri(undefined);
        if (!previewUri && !attempt && !offline) retry(1);
        else setFailed(true);
      }} style={frame} />
  ) : undefined;
  return <View style={{ flexDirection: "row", alignItems: "center" }}>
    {indicator.loader && <Animated.View style={{ opacity: delivery === "sent" ? loaderOpacity : 1 }}
      accessibilityElementsHidden={delivery === "sent"} importantForAccessibility={delivery === "sent" ? "no-hide-descendants" : "auto"}>
      <DewdropLoader size="sm" accessibilityLabel="正在发送收藏表情" />
    </Animated.View>}
    {indicator.retry && <Pressable accessibilityRole="button" accessibilityLabel="处理发送失败的收藏表情"
      accessibilityHint="选择重新发送或删除" onPress={onRetry} disabled={!onRetry}
      style={{ width: DELIVERY_SLOT, minHeight: 44, alignItems: "center", justifyContent: "center" }} hitSlop={12}>
      <Ionicons name="alert-circle" size={21} color={ui.danger} />
    </Pressable>}
    <View style={{ flexShrink: 1, gap: 4, opacity: indicator.fadedImage ? PENDING_IMAGE_OPACITY : 1 }}
      accessibilityState={{ busy: indicator.fadedImage }}>
      {source && picture ? (
        onOpen || onLongPress ? <Pressable accessibilityRole="button" accessibilityLabel="查看大图"
          accessibilityActions={onLongPress ? [{ name: "menu", label: "图片操作" }] : undefined}
          onAccessibilityAction={event => { if (event.nativeEvent.actionName === "menu") onLongPress?.(); }}
          onPress={() => onOpen?.(source)} onLongPress={onLongPress}>{picture}</Pressable> : picture
      ) : <Pressable accessibilityRole="button" accessibilityLabel={failed ? "重新读取图片" : "正在读取图片"}
          disabled={!failed} onPress={() => retry(value => value + 1)} onLongPress={onLongPress}
          style={[frame, { alignItems: "center", justifyContent: "center", backgroundColor: ui.accentWash }]}>
          <Ionicons name={failed ? "cloud-offline-outline" : "image-outline"} size={20} color={ui.muted} />
        </Pressable>}
      {image.seen === false && <Text style={{ color: ui.ink }}>TA 看不到这张图</Text>}
    </View>
  </View>;
}
