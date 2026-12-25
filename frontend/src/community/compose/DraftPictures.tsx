import { findMedia } from "../../album/mediaFiles";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { DewdropLoader } from "../../components/DewdropLoader";
import { RADIUS } from "../../theme/layoutTokens";
import { useSkin } from "../../theme/SkinProvider";
import type { UiPalette } from "../../theme/skinTokens";

export function DraftThumbnail({ localPath, ui }: { localPath: string; ui: UiPalette }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void findMedia(localPath)
      .then(found => {
        if (!active) {
          if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
          return;
        }
        setUri(found ?? null);
      })
      .catch(() => { if (active) setUri(null); });
    return () => {
      active = false;
      if (Platform.OS === "web" && uri) URL.revokeObjectURL(uri);
    };
  }, [localPath]);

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
      {uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} />
      ) : (
        <Ionicons name="image-outline" size={18} color={ui.muted} />
      )}
    </View>
  );
}

export function DraftLightboxImage({ path, sessionUri }: { path: string; sessionUri?: string }) {
  const [uri, setUri] = useState<string | null>(sessionUri ?? null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    if (sessionUri) {
      setUri(sessionUri);
      return;
    }
    void findMedia(path).then(found => {
      if (!active) {
        if (Platform.OS === "web" && found) URL.revokeObjectURL(found);
        return;
      }
      if (Platform.OS === "web" && found) objectUrl = found;
      setUri(found ?? null);
    }).catch(() => {
      if (active) setUri(null);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, sessionUri]);

  if (!uri) {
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

export function DraftPhotoPreview({
  path,
  sessionUri,
  uploading = false,
}: {
  path: string;
  sessionUri?: string;
  uploading?: boolean;
}) {
  const { ui } = useSkin();
  const [uri, setUri] = useState<string | undefined>(sessionUri);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (sessionUri) {
      setUri(sessionUri);
      setFailed(false);
      return;
    }
    let active = true;
    let resolved: string | undefined;
    const release = () => { if (Platform.OS === "web" && resolved) URL.revokeObjectURL(resolved); };
    void findMedia(path).then(value => {
      resolved = value;
      if (!active) { release(); return; }
      if (value) {
        setUri(value);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; release(); };
  }, [path, sessionUri]);

  return (
    <View style={{ width: 82, height: 82, borderRadius: RADIUS.cardInner, overflow: "hidden", justifyContent: "center", alignItems: "center", backgroundColor: ui.background[0] }}>
      {failed ? (
        <Ionicons name="image-outline" size={22} color={ui.muted} />
      ) : uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} fadeDuration={0} onError={() => setFailed(true)} />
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
