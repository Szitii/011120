export const ROOM_CAMERA_POSITIONS = [
  { id: "left", label: "左侧" },
  { id: "center", label: "人物" },
  { id: "right", label: "右侧" },
] as const;

export type RoomCameraPosition = typeof ROOM_CAMERA_POSITIONS[number]["id"];
export type RoomCameraOffset = { leftPct: number; topPct: number };
export const ROOM_PHOTO_SIZE = { width: 720, height: 900 } as const;

export const IMMERSIVE_MIN_SCALE = 1;
export const IMMERSIVE_MAX_SCALE = 1.6;
export const IMMERSIVE_DOUBLE_TAP_SCALE = 1.45;
const ROOM_ASPECT_RATIO = 0.8;

export function computeAspectFillRoomSize(viewportWidth: number, viewportHeight: number): {
  width: number;
  height: number;
} {
  "worklet";
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight) || viewportWidth <= 0 || viewportHeight <= 0) {
    return { width: 320, height: 400 };
  }
  const heightBasedWidth = viewportHeight * ROOM_ASPECT_RATIO;
  if (heightBasedWidth >= viewportWidth) {
    return { width: heightBasedWidth, height: viewportHeight };
  }
  return { width: viewportWidth, height: viewportWidth / ROOM_ASPECT_RATIO };
}

export function computeMaxCameraPan(
  baseWidth: number,
  baseHeight: number,
  scale: number,
  viewportWidth: number,
  viewportHeight: number,
): { maxX: number; maxY: number } {
  "worklet";
  const safeScale = Number.isFinite(scale) ? Math.max(IMMERSIVE_MIN_SCALE, scale) : IMMERSIVE_MIN_SCALE;
  return {
    maxX: Math.max(0, (baseWidth * safeScale - viewportWidth) / 2),
    maxY: Math.max(0, (baseHeight * safeScale - viewportHeight) / 2),
  };
}

export function clampCameraTranslation(
  x: number,
  y: number,
  maxX: number,
  maxY: number,
): { x: number; y: number } {
  "worklet";
  const safeMaxX = Number.isFinite(maxX) && maxX > 0 ? maxX : 0;
  const safeMaxY = Number.isFinite(maxY) && maxY > 0 ? maxY : 0;
  const clampAxis = (value: number, limit: number) => {
    const clamped = Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) : 0;
    return clamped === 0 ? 0 : clamped;
  };
  return {
    x: clampAxis(x, safeMaxX),
    y: clampAxis(y, safeMaxY),
  };
}

export function clampCameraScale(scale: number): number {
  "worklet";
  if (!Number.isFinite(scale)) return IMMERSIVE_MIN_SCALE;
  return Math.max(IMMERSIVE_MIN_SCALE, Math.min(IMMERSIVE_MAX_SCALE, scale));
}

export function computeInitialCoupleTranslateX(
  companionNx: number,
  userNx: number,
  roomWidth: number,
  maxX: number,
): number {
  if (!Number.isFinite(companionNx) || !Number.isFinite(userNx) || !Number.isFinite(roomWidth) || roomWidth <= 0) {
    return 0;
  }
  const midNx = Math.max(0, Math.min(1, (companionNx + userNx) / 2));
  const rawX = (0.5 - midNx) * roomWidth;
  return clampCameraTranslation(rawX, 0, maxX, 0).x;
}

export type ImmersiveViewportCropRatio = {
  leftRatio: number;
  topRatio: number;
  widthRatio: number;
  heightRatio: number;
};

export function computeImmersiveViewportCropRatio(
  baseWidth: number,
  baseHeight: number,
  scale: number,
  translateX: number,
  translateY: number,
  viewportWidth: number,
  viewportHeight: number,
): ImmersiveViewportCropRatio {
  if (!Number.isFinite(baseWidth) || !Number.isFinite(baseHeight) || baseWidth <= 0 || baseHeight <= 0
    || !Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight) || viewportWidth <= 0 || viewportHeight <= 0) {
    return { leftRatio: 0, topRatio: 0, widthRatio: 1, heightRatio: 1 };
  }
  const safeScale = clampCameraScale(scale);
  const bounds = computeMaxCameraPan(baseWidth, baseHeight, safeScale, viewportWidth, viewportHeight);
  const clamped = clampCameraTranslation(translateX, translateY, bounds.maxX, bounds.maxY);
  const scaledW = baseWidth * safeScale;
  const scaledH = baseHeight * safeScale;
  const visibleLeft = Math.max(0, (scaledW - viewportWidth) / 2 - clamped.x);
  const visibleTop = Math.max(0, (scaledH - viewportHeight) / 2 - clamped.y);
  const widthRatio = Math.min(1, viewportWidth / scaledW);
  const heightRatio = Math.min(1, viewportHeight / scaledH);
  return {
    leftRatio: Math.max(0, Math.min(1 - widthRatio, visibleLeft / scaledW)),
    topRatio: Math.max(0, Math.min(1 - heightRatio, visibleTop / scaledH)),
    widthRatio,
    heightRatio,
  };
}

// Legacy 125% crop helpers kept compatible for existing tests if referenced.
const ROOM_ZOOM_PERCENT = 125;
const MIN_PAN_PCT = 100 - ROOM_ZOOM_PERCENT;
const CENTER_CROP_LEFT = MIN_PAN_PCT / 2;
const PERSON_FOCUS_TOP = -7.5;
const LEFT_OFFSET: Record<RoomCameraPosition, number> = {
  left: 0,
  center: CENTER_CROP_LEFT,
  right: MIN_PAN_PCT,
};

export function roomCameraDefaultOffset(position: RoomCameraPosition): RoomCameraOffset {
  return { leftPct: LEFT_OFFSET[position], topPct: PERSON_FOCUS_TOP };
}

export function clampRoomCameraOffset(offset: RoomCameraOffset): RoomCameraOffset {
  const clamp = (value: number, fallback: number) =>
    Number.isFinite(value) ? Math.max(MIN_PAN_PCT, Math.min(0, value)) : fallback;
  return {
    leftPct: clamp(offset.leftPct, CENTER_CROP_LEFT),
    topPct: clamp(offset.topPct, PERSON_FOCUS_TOP),
  };
}

export function roomCameraFrame(position: RoomCameraPosition, offset?: RoomCameraOffset) {
  const resolved = offset ? clampRoomCameraOffset(offset) : roomCameraDefaultOffset(position);
  return {
    position: "absolute",
    width: `${ROOM_ZOOM_PERCENT}%`,
    height: `${ROOM_ZOOM_PERCENT}%`,
    left: `${resolved.leftPct}%`,
    top: `${resolved.topPct}%`,
  } as const;
}

export function roomPhotoSourceSize(camera?: RoomCameraPosition) {
  if (!camera) return ROOM_PHOTO_SIZE;
  return {
    width: ROOM_PHOTO_SIZE.width * ROOM_ZOOM_PERCENT / 100,
    height: ROOM_PHOTO_SIZE.height * ROOM_ZOOM_PERCENT / 100,
  };
}

export function roomPhotoCrop(camera: RoomCameraPosition, width: number, height: number, offset?: RoomCameraOffset) {
  const resolved = offset ? clampRoomCameraOffset(offset) : roomCameraDefaultOffset(camera);
  const cropWidth = Math.round(width * 100 / ROOM_ZOOM_PERCENT);
  const cropHeight = Math.round(height * 100 / ROOM_ZOOM_PERCENT);
  return {
    originX: Math.round(Math.abs(resolved.leftPct) * width / ROOM_ZOOM_PERCENT),
    originY: Math.round(Math.abs(resolved.topPct) * height / ROOM_ZOOM_PERCENT),
    width: cropWidth,
    height: cropHeight,
  };
}
