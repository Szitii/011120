import { useEffect, useRef, useState, type ComponentRef } from "react";
import type { View } from "react-native";
import { takeRoomCapture, type RoomCapture } from "../album/capture";
import { addAlbumPhoto } from "../album/store";
import type { ImmersiveViewportCropRatio, RoomCameraOffset, RoomCameraPosition } from "../room/roomCamera";
import type { HomeScope } from "./keys";

export function useRoomPhoto(scope: HomeScope | undefined, active: boolean) {
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<RoomCapture>();
  const [notice, setNotice] = useState("");
  const photo = useRef<RoomCapture | undefined>(undefined);
  const captureBusy = useRef(false);
  const savingPhoto = useRef<RoomCapture | undefined>(undefined);
  const revision = useRef(0);
  const scopeKey = scope ? JSON.stringify([scope.ownerId, scope.companionId]) : undefined;
  const latest = useRef({ scopeKey, active });
  latest.current = { scopeKey, active };

  function discard() {
    const current = photo.current;
    photo.current = undefined;
    if (current && current !== savingPhoto.current) current.release();
  }

  useEffect(() => {
    setPreview(undefined);
    setNotice("");
    return () => {
      revision.current++;
      discard();
    };
  }, [scopeKey, active]);

  function valid(request: number) {
    return revision.current === request && latest.current.active && latest.current.scopeKey === scopeKey;
  }

  async function capture(
    scene: ComponentRef<typeof View>,
    camera?: RoomCameraPosition,
    cameraOffset?: RoomCameraOffset,
    immersiveCrop?: ImmersiveViewportCropRatio,
  ) {
    if (!scope || !active || captureBusy.current || photo.current || savingPhoto.current) return;
    const request = revision.current;
    captureBusy.current = true;
    setCapturing(true);
    setNotice("");
    try {
      // Let the room commit the speech-free capture state before reading its pixels.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!valid(request)) return;
      const result = await takeRoomCapture(scene, camera, cameraOffset, immersiveCrop);
      if (!valid(request)) {
        result.release();
        return;
      }
      photo.current = result;
      setPreview(result);
    } catch {
      if (valid(request)) setNotice("这张照片没拍成功，请再试一次。");
    } finally {
      captureBusy.current = false;
      setCapturing(false);
    }
  }

  function close() {
    discard();
    setPreview(undefined);
    setNotice("");
  }

  async function save() {
    const current = photo.current;
    if (!scope || !active || !current || savingPhoto.current) return;
    const request = revision.current;
    savingPhoto.current = current;
    setSaving(true);
    setNotice("");
    try {
      await addAlbumPhoto(scope, "room_snapshot", current.uri, "png");
      if (photo.current === current) photo.current = undefined;
      current.release();
      if (valid(request)) {
        setPreview(undefined);
        setNotice("已存入相册。");
      }
    } catch {
      const canRetry = photo.current === current;
      if (!canRetry) current.release();
      if (valid(request)) setNotice(canRetry ? "这张照片没保存成功，可以重试。" : "这张照片没保存成功，请再拍一次。");
    } finally {
      savingPhoto.current = undefined;
      setSaving(false);
    }
  }

  return { capture, capturing, close, notice, save, saving, setNotice, uri: preview?.uri, camera: preview?.camera };
}
