import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { findMedia } from "../../album/mediaFiles";
import { DewdropLoader } from "../../components/DewdropLoader";
import { MediaLightbox } from "../../components/MediaLightbox";
import { Pressable } from "../../components/TouchTarget";
import { useSkin, useThemedStyles } from "../../theme/SkinProvider";
import { RADIUS } from "../../theme/layoutTokens";
import type { DraftPhoto } from "../draftBox";
import { createStyles } from "./styles";

/** A picture kept on this phone. `sessionUri`: where it is, when that is known. In a browser its address is given back when the picture goes. */
function useLocalPicture(path: string, sessionUri?: string) {
  const [uri, setUri] = useState(sessionUri);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (sessionUri) {
      setUri(sessionUri);
      setMissing(false);
      return;
    }
    let active = true;
    let found: string | undefined;
    const release = () => { if (Platform.OS === "web" && found) URL.revokeObjectURL(found); };
    void findMedia(path).then(value => {
      found = value;
      if (!active) return release();
      if (value) setUri(value);
      setMissing(!value);
    }).catch(() => { if (active) setMissing(true); });
    return () => {
      active = false;
      release();
    };
  }, [path, sessionUri]);
  return { uri, missing, setMissing };
}

export function DraftThumbnail({ localPath }: { localPath: string }) {
  const { ui } = useSkin();
  const { uri, missing } = useLocalPicture(localPath);
  return (
    <View
      style={{
        width: 44,
        height: 44,
        borderRadius: RADIUS.micro,
        overflow: "hidden",
        backgroundColor: ui.white,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: ui.line,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {uri && !missing ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} />
      ) : (
        <Ionicons name="image-outline" size={18} color={ui.muted} />
      )}
    </View>
  );
}

function DraftLightboxImage({ path, sessionUri }: { path: string; sessionUri?: string }) {
  const { uri, missing } = useLocalPicture(path, sessionUri);
  if (!uri || missing) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <DewdropLoader size="sm" accessibilityLabel="正在读取照片" />
      </View>
    );
  }
  return (
    <Image
      source={{ uri }}
      style={{ width: "100%", height: "100%" }}
      resizeMode="contain"
    />
  );
}

function DraftPhotoPreview({ path, sessionUri, uploading = false }: { path: string; sessionUri?: string; uploading?: boolean }) {
  const { ui } = useSkin();
  const { uri, missing, setMissing } = useLocalPicture(path, sessionUri);
  return (
    <View style={{ width: 82, height: 82, borderRadius: RADIUS.cardInner, overflow: "hidden", justifyContent: "center", alignItems: "center", backgroundColor: ui.background[0] }}>
      {missing ? (
        <Ionicons name="image-outline" size={22} color={ui.muted} />
      ) : uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} onError={() => setMissing(true)} />
      ) : (
        <DewdropLoader size="sm" accessibilityLabel="正在读取照片" />
      )}
      {uploading && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(18, 22, 30, 0.36)", alignItems: "center", justifyContent: "center" }]}>
          <DewdropLoader size="sm" accessibilityLabel="正在上传照片" />
        </View>
      )}
    </View>
  );
}

/** The pictures of the draft that is open: a touch shows one large, the cross takes it out. */
export function DraftPhotos({ photos, disabled, uploading, onRemove }: {
  photos: DraftPhoto[];
  disabled: boolean;
  uploading: (localPath: string) => boolean;
  onRemove: (localPath: string) => Promise<void>;
}) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [previewIndex, setPreviewIndex] = useState<number>();
  return <>
    <View style={s.photoGrid}>
      {photos.map((photo, index) => <View key={photo.localPath} style={{ position: "relative" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`预览第 ${index + 1} 张照片`}
          onPress={() => setPreviewIndex(index)}
        >
          <DraftPhotoPreview path={photo.localPath} sessionUri={photo.sessionUri} uploading={uploading(photo.localPath)} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`移除第 ${index + 1} 张照片`}
          disabled={disabled} style={{ position: "absolute", top: 2, right: 2, backgroundColor: ui.white, borderRadius: 14 }}
          onPress={() => void onRemove(photo.localPath)}><Ionicons name="close-circle-outline" size={22} color={ui.ink} /></Pressable>
      </View>)}
    </View>
    <MediaLightbox
      visible={previewIndex !== undefined}
      initialIndex={previewIndex ?? 0}
      onClose={() => setPreviewIndex(undefined)}
      items={photos.map(photo => ({
        key: photo.localPath,
        render: () => <DraftLightboxImage path={photo.localPath} sessionUri={photo.sessionUri} />,
      }))}
    />
  </>;
}
