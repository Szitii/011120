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

/** On the pages of a diary: a text of a model has to say so where it is read, and where it goes from here. */
export const AI_TEXT_MARK = "AI 生成";

/** Under the picture of a chat, which leaves the app without the line under the name. */
export const AI_CHAT_MARK = "家机的话由 AI 生成";

/** A diary entry as it is copied and shared. */
export function sharedDiary(name: string, date: string, body: string): string {
  return `${name}的日记 · ${date}\n\n${body}\n\n（由 AI 家机生成）`;
}
