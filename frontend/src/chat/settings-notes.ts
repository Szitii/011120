import type { CompanionMode } from "../onboarding/companion-setup.ts";

const TOLD: readonly string[] = ["memory", "world", "skills"];
const DONE_HERE: readonly string[] = ["rules", "voice", "title"];

/**
 * What a settings page changes and nobody reads, because the user's own service or an Agent on their computer answers.
 * The Agent only takes the private chat: group chats stay with the connection below it.
 */
export function unusedSettingsNote(page: string | undefined, mode: Pick<CompanionMode, "base" | "local"> | undefined): string | undefined {
  if (!page || !mode) return;
  const local = !!mode.local && mode.local !== "missing-permissions", persona = page === "persona", told = persona || TOLD.includes(page);
  if (page === "reminders") return local ? "私聊现在由你电脑上的 Agent 回复，在私聊里说「提醒我」不会建提醒。" : undefined;
  const outside = mode.base === "EXTERNAL" && told;
  if (local && (told || DONE_HERE.includes(page))) {
    return `私聊现在由你电脑上的 Agent 回复，用不到${persona ? "这里的人设" : "这一页的设置"}。${outside ? "群聊由你自己的服务回复，它也收不到。" : "群聊里照旧会用。"}`;
  }
  // For the user's own service the persona page says so itself: its diary and posts do get the persona.
  return outside && !persona ? "现在由你自己的服务回复，它收不到这一页的内容。" : undefined;
}

export function deleteChatMessage(direct: boolean): string {
  return `删除后无法恢复这段聊天记录。${direct ? "还没到时间的提醒，和 TA 对更早聊天的小结，也会一起删掉。" : ""}`;
}

/** The album is on this phone only and opens from the Companion's home, so it cannot be opened once the Companion is gone. */
export function deleteCompanionMessage(photos: number): string {
  return `删除后，这位家机的聊天、日记和记忆无法恢复，社区动态也会撤下。${photos ? `相册里的 ${photos} 张照片只存在这台手机上，删除后在 App 里打不开，要留的请先存到系统相册。` : ""}人设和头像在 App 里看不到了，但服务器上还留着，见隐私政策第 8 节。`;
}
