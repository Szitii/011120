export const ROOM_CAMERA_POSITIONS = [
  { id: "left", label: "左侧" },
  { id: "center", label: "人物" },
  { id: "right", label: "右侧" },
] as const;

export type RoomCameraPosition = typeof ROOM_CAMERA_POSITIONS[number]["id"];
export const ROOM_PHOTO_SIZE = { width: 720, height: 900 } as const;

// Both dimensions grow equally so taps still use the room's own logical coordinates.
const ROOM_ZOOM_PERCENT = 125;
const CENTER_CROP_LEFT = (100 - ROOM_ZOOM_PERCENT) / 2;
const PERSON_FOCUS_TOP = -7.5;
const LEFT_OFFSET: Record<RoomCameraPosition, number> = {
  left: 0,
  center: CENTER_CROP_LEFT,
  right: 100 - ROOM_ZOOM_PERCENT,
};

export function roomCameraFrame(position: RoomCameraPosition) {
  return {
    position: "absolute",
    width: `${ROOM_ZOOM_PERCENT}%`,
    height: `${ROOM_ZOOM_PERCENT}%`,
    left: `${LEFT_OFFSET[position]}%`,
    top: `${PERSON_FOCUS_TOP}%`,
  } as const;
}

export function roomPhotoSourceSize(camera?: RoomCameraPosition) {
  if (!camera) return ROOM_PHOTO_SIZE;
  return {
    width: ROOM_PHOTO_SIZE.width * ROOM_ZOOM_PERCENT / 100,
    height: ROOM_PHOTO_SIZE.height * ROOM_ZOOM_PERCENT / 100,
  };
}

export function roomPhotoCrop(camera: RoomCameraPosition, width: number, height: number) {
  const cropWidth = Math.round(width * 100 / ROOM_ZOOM_PERCENT);
  const cropHeight = Math.round(height * 100 / ROOM_ZOOM_PERCENT);
  return {
    originX: Math.round(Math.abs(LEFT_OFFSET[camera]) * width / ROOM_ZOOM_PERCENT),
    originY: Math.round(-PERSON_FOCUS_TOP * height / ROOM_ZOOM_PERCENT),
    width: cropWidth,
    height: cropHeight,
  };
}
