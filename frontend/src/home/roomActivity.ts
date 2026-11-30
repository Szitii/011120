import type { ActorFrame } from "../room/roomEngine.ts";

const ACTIVITY_LABELS = {
  IDLE: "在房间里",
  WALK: "在房间走动",
  SLEEP: "在睡觉",
  DUO: "正在互动",
} as const;

export function roomActivityLabel(actor: Pick<ActorFrame, "phase" | "furniture">): string {
  if (actor.phase === "SIT") return actor.furniture === "bed" ? "在床上休息" : "坐在沙发上";
  return ACTIVITY_LABELS[actor.phase];
}
