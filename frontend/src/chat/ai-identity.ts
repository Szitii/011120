/** On every chat page, all the time: whoever answers here is an AI. */
export function aiIdentity(direct: boolean): string {
  return direct ? "AI 家机 · 不是真人" : "群里的家机都是 AI";
}

/** On the bubble of a Companion's voice message: a generated voice has to be marked where it is played. */
export const AI_VOICE_MARK = "AI 合成语音";

/** A Companion's voice message, where its details are shown. */
export function aiVoiceLabel(durationMs: number): string {
  return `${AI_VOICE_MARK} · ${Math.max(1, Math.ceil(durationMs / 1000))} 秒`;
}
