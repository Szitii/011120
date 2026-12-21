import { Platform } from "react-native";
import { Asset } from "expo-asset";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { checkRoomLocalPng, RoomLocalPngError } from "./roomLocalArtwork";
import { MAX_SLOT_SKIN_BYTES, type RoomManifestSlot } from "./roomManifest";

export async function readRoomArtwork(slot: RoomManifestSlot, source: string | number): Promise<Uint8Array> {
  let uri: string | null = typeof source === "string" ? source : null;
  if (typeof source === "number") {
    const asset = await Asset.fromModule(source).downloadAsync();
    uri = asset.localUri;
    // Packaged Android images can resolve to a bare drawable name.
    if (Platform.OS === "android" && uri && /^[a-z0-9_]+$/.test(uri)) {
      uri = (await Asset.fromURI(`file:///android_res/drawable/${uri}.png`).downloadAsync()).localUri;
    }
  }
  if (!uri || !uri.startsWith("file://")) throw new Error("Room artwork is unavailable locally");
  const file = new File(uri);
  if (!file.exists || !file.size || file.size > MAX_SLOT_SKIN_BYTES) {
    throw new RoomLocalPngError("请选择不超过 2 MiB 的 PNG 文件。");
  }
  const bytes = await file.bytes();
  checkRoomLocalPng(slot, bytes);
  return bytes;
}

export async function pickRoomArtwork(slot: RoomManifestSlot): Promise<string | undefined> {
  const result = await DocumentPicker.getDocumentAsync({ type: ["image/png", "application/octet-stream"],
    multiple: false, copyToCacheDirectory: true });
  if (result.canceled) return;
  const asset = result.assets[0];
  if ((asset.size ?? 0) > MAX_SLOT_SKIN_BYTES) throw new RoomLocalPngError("请选择不超过 2 MiB 的 PNG 文件。");
  await readRoomArtwork(slot, asset.uri);
  const decoded = await Image.loadAsync({ uri: asset.uri });
  decoded.release();
  return asset.uri;
}
