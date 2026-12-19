export const ROOM_CAMERA_POSITIONS = [
  { id: "left", label: "左侧" },
  { id: "center", label: "人物" },
  { id: "right", label: "右侧" },
] as const;

export type RoomCameraPosition = typeof ROOM_CAMERA_POSITIONS[number]["id"];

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
