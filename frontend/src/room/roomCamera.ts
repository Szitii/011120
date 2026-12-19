export const ROOM_CAMERA_POSITIONS = [
  { id: "left", label: "左侧" },
  { id: "center", label: "人物" },
  { id: "right", label: "右侧" },
] as const;

export type RoomCameraPosition = typeof ROOM_CAMERA_POSITIONS[number]["id"];
export type RoomCameraOffset = { leftPct: number; topPct: number };
export const ROOM_PHOTO_SIZE = { width: 720, height: 900 } as const;

// Both dimensions grow equally so taps still use the room's own logical coordinates.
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

export function applyRoomCameraPan(
  origin: RoomCameraOffset,
  dx: number,
  dy: number,
  viewportWidth: number,
  viewportHeight: number,
): RoomCameraOffset {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0 || !Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return clampRoomCameraOffset(origin);
  }
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  return clampRoomCameraOffset({
    leftPct: origin.leftPct + (safeDx / viewportWidth) * 100,
    topPct: origin.topPct + (safeDy / viewportHeight) * 100,
  });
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
