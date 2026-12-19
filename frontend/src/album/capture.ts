import type { ComponentRef } from "react";
import { Platform, type View } from "react-native";
import { captureRef, releaseCapture } from "react-native-view-shot";
import { File } from "expo-file-system";
import {
  ROOM_PHOTO_SIZE,
  roomPhotoCrop,
  roomPhotoSourceSize,
  type ImmersiveViewportCropRatio,
  type RoomCameraOffset,
  type RoomCameraPosition,
} from "../room/roomCamera";

export type RoomCapture = { uri: string; camera?: RoomCameraPosition; release: () => void };

function makeCapture(uri: string, dispose: () => void, camera?: RoomCameraPosition): RoomCapture {
  let released = false;
  return { uri, camera, release() {
    if (released) return;
    released = true;
    try { dispose(); } catch { /* Cache cleanup must not change the save result. */ }
  } };
}

export async function takeRoomCapture(
  scene: ComponentRef<typeof View>,
  camera?: RoomCameraPosition,
  cameraOffset?: RoomCameraOffset,
  immersiveCrop?: ImmersiveViewportCropRatio,
): Promise<RoomCapture> {
  const web = Platform.OS === "web";
  const source = await captureRef(scene, {
    ...(immersiveCrop ? { width: 1080, height: 1350 } : roomPhotoSourceSize(camera)),
    format: "png",
    result: web ? "data-uri" : "tmpfile",
  });
  const fullPhoto = makeCapture(source, () => {
    if (!web) releaseCapture(source);
    else if (source.startsWith("blob:")) URL.revokeObjectURL(source);
  });
  if (!camera && !immersiveCrop) return fullPhoto;

  try {
    const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
    const context = ImageManipulator.manipulate(source);
    let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
    try {
      image = await context.renderAsync();
      const crop = immersiveCrop ? {
        originX: Math.max(0, Math.round(immersiveCrop.leftRatio * image.width)),
        originY: Math.max(0, Math.round(immersiveCrop.topRatio * image.height)),
        width: Math.max(1, Math.min(image.width, Math.round(immersiveCrop.widthRatio * image.width))),
        height: Math.max(1, Math.min(image.height, Math.round(immersiveCrop.heightRatio * image.height))),
      } : roomPhotoCrop(camera!, image.width, image.height, cameraOffset);
      context.crop(crop);
      if (!immersiveCrop && (crop.width !== ROOM_PHOTO_SIZE.width || crop.height !== ROOM_PHOTO_SIZE.height)) {
        context.resize(ROOM_PHOTO_SIZE);
      }
      const input = image;
      image = undefined;
      input.release();
      image = await context.renderAsync();
      const output = await image.saveAsync({ format: SaveFormat.PNG });
      return makeCapture(output.uri, () => {
        if (!web) new File(output.uri).delete();
        else if (output.uri.startsWith("blob:")) URL.revokeObjectURL(output.uri);
      }, camera);
    } finally {
      try { image?.release(); } finally { context.release(); }
    }
  } finally {
    fullPhoto.release();
  }
}
