import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { createContext, useContext, useLayoutEffect, useState } from "react";
import { Image, Platform, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Image as ExpoImage } from "expo-image";
import { avatarObjectPath } from "./avatar-upload";

type AvatarRole = "owner" | "companion";
type ReadAvatar = (path: string, signal: AbortSignal) => Promise<Blob>;
export const AvatarReadContext = createContext<{ scope: string; read: ReadAvatar } | null>(null);

export const avatarPresets = [
  { value: "preset:pixel_long_hair", label: "长发像素", image: require("../../assets/avatar-owner-pixel.png") },
  { value: "preset:pixel_short_hair", label: "短发像素", image: require("../../assets/avatar-companion-pixel.png") },
] as const;

const pixelAvatars: Record<AvatarRole, ImageSourcePropType> = {
  owner: avatarPresets[0].image,
  companion: avatarPresets[1].image,
};

export function PixelAvatar({
  name,
  role,
  uri,
  previewUri,
  size,
}: {
  name: string;
  role: AvatarRole;
  uri?: string | null;
  previewUri?: string;
  size: number;
}) {
  const styles = useThemedStyles(createStyles);
  const storage = useContext(AvatarReadContext);

  const radius = Math.round(size * 0.34);
  const frame = { width: size, height: size, borderRadius: radius };
  const preset = uri?.startsWith("preset:") ? avatarPresets.find(option => option.value === uri) : undefined;
  const path = avatarObjectPath(uri);

  return (
    <View
      accessibilityLabel={name}
      style={[styles.frame, frame, role === "companion" && styles.companion]}
    >
      <Image
        source={preset?.image ?? pixelAvatars[role]}
        style={styles.image}
        resizeMode="cover"
        fadeDuration={0}
      />
      {previewUri ? <AvatarImage key={previewUri} uri={previewUri} />
        : path && storage ? <AuthenticatedAvatar key={`${storage.scope}:${path}`} path={path} read={storage.read} /> : null}
    </View>
  );
}

function AuthenticatedAvatar({ path, read }: { path: string; read: ReadAvatar }) {
  const [uri, setUri] = useState<string>();
  useLayoutEffect(() => {
    const request = new AbortController();
    let objectUrl: string | undefined;
    let reader: FileReader | undefined;
    setUri(undefined);
    void read(path, request.signal).then(blob => {
      if (request.signal.aborted) return;
      if (Platform.OS === "web") {
        objectUrl = URL.createObjectURL(blob);
        setUri(objectUrl);
        return;
      }
      reader = new FileReader();
      reader.onload = () => {
        if (!request.signal.aborted && typeof reader?.result === "string") setUri(reader.result);
      };
      reader.readAsDataURL(blob);
    }).catch(() => { /* Leave the built-in avatar visible. */ });
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (reader) reader.onload = null;
    };
  }, [path, read]);
  return uri ? <AvatarImage uri={uri} /> : null;
}

function AvatarImage({ uri }: { uri: string }) {
  const styles = useThemedStyles(createStyles);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <ExpoImage source={{ uri }} style={[styles.remoteImage, { opacity: ready ? 1 : 0 }]}
    cachePolicy="none" contentFit="cover" transition={120} onLoad={() => setReady(true)} onError={() => setFailed(true)} />;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  frame: {
    backgroundColor: ui.background[0],
    borderWidth: 1.5,
    borderColor: ui.highlight,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 1,
  },
  companion: {
    backgroundColor: ui.accentWash,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  remoteImage: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: "100%",
    height: "100%",
  },
});
