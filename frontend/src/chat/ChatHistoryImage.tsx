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

export function ChatHistoryImage({ image, storage, onOpen, onLongPress, previewUri, sticker, delivery, onRetry, onCancelRetry, onDeliveryShown }: {
  image: ChatImage;
  storage?: ChatImageStorage;
  onOpen?: (uri: string) => void;
  onLongPress?: () => void;
  previewUri?: string;
  sticker?: boolean;
  delivery?: FavoriteDeliveryStatus;
  onRetry?: () => void;
  onCancelRetry?: () => void;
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
  return <View style={{ flexDirection: "row", alignItems: "center" }}>
    {indicator.loader && <Animated.View style={{ opacity: delivery === "sent" ? loaderOpacity : 1 }}
      accessibilityElementsHidden={delivery === "sent"} importantForAccessibility={delivery === "sent" ? "no-hide-descendants" : "auto"}>
      <DewdropLoader size="sm" accessibilityLabel="正在发送收藏表情" />
    </Animated.View>}
    {indicator.retry && <Pressable accessibilityRole="button" accessibilityLabel="重新发送收藏表情"
      accessibilityHint="长按取消发送" accessibilityActions={[{ name: "cancel", label: "取消发送" }]}
      onAccessibilityAction={event => { if (event.nativeEvent.actionName === "cancel") onCancelRetry?.(); }}
      onLongPress={onCancelRetry} onPress={onRetry} disabled={!onRetry}
      style={{ width: DELIVERY_SLOT, minHeight: 44, alignItems: "center", justifyContent: "center" }} hitSlop={8}>
      <Text style={{ color: ui.danger, fontSize: 17, fontWeight: "700" }}>!</Text>
    </Pressable>}
    <View style={{ flexShrink: 1, gap: 4, opacity: indicator.fadedImage ? PENDING_IMAGE_OPACITY : 1 }}
      accessibilityState={{ busy: indicator.fadedImage }}>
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
    </View>
  </View>;
}
