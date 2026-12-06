import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { Image } from "expo-image";
import type { ChatImage } from "../../../contracts/chat";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import type { ChatImageStorage } from "./chat-images";

export function ChatHistoryImage({ image, storage, onOpen }: { image: ChatImage; storage?: ChatImageStorage; onOpen?: (uri: string) => void }) {
  const { ui } = useSkin();
  const [uri, setUri] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!storage) return;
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
  }, [attempt, image.path, storage]);

  const aspectRatio = image.width && image.height ? Math.min(2, Math.max(0.75, image.width / image.height)) : 1;
  return <View style={{ gap: 4 }}>
    {!storage ? <Text style={{ color: ui.ink }}>无法读取这张私聊图片</Text>
      : failed ? <Pressable accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}
        onPress={() => retry(value => value + 1)}>
        <Text style={{ color: ui.accentInk }}>图片加载失败，点此重试</Text>
      </Pressable>
      : uri ? (
        onOpen ? (
          <Pressable accessibilityRole="button" accessibilityLabel="查看大图" onPress={() => onOpen(uri)}>
            <Image accessible accessibilityLabel="聊天图片" source={{ uri }} cachePolicy="none" contentFit="contain"
              onError={() => setFailed(true)} style={{ width: 168, maxWidth: "100%", aspectRatio, borderRadius: RADIUS.bubbleTail }} />
          </Pressable>
        ) : (
          <Image accessible accessibilityLabel="聊天图片" source={{ uri }} cachePolicy="none" contentFit="contain"
            onError={() => setFailed(true)} style={{ width: 168, maxWidth: "100%", aspectRatio, borderRadius: RADIUS.bubbleTail }} />
        )
      )
      : <DewdropLoader size="sm" accessibilityLabel="正在加载聊天图片" />}
    {image.seen === false && <Text style={{ color: ui.ink }}>TA 看不到这张图</Text>}
  </View>;
}
