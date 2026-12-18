import type { ComponentRef } from "react";
import { Platform, type View } from "react-native";
import { captureRef, releaseCapture } from "react-native-view-shot";

export function takeRoomCapture(scene: ComponentRef<typeof View>): Promise<string> {
  return captureRef(scene, {
    width: 720,
    height: 900,
    format: "png",
    result: Platform.OS === "web" ? "data-uri" : "tmpfile",
  });
}

export function releaseRoomCapture(uri: string): void {
  if (Platform.OS !== "web") releaseCapture(uri);
}
