import type { DiaryEntry, HomeChange, HomeChanges, HomeWeek } from "../../../contracts/chat.ts";

export function relationshipChanges(items: readonly HomeChange[]) {
  return items.filter(item => {
    switch (item.kind) {
      case "DIARY": return item.count > 0 && !!item.entryId;
      case "MESSAGES": return item.count > 0 && !!item.chatId;
      case "MEMORIES": return item.count > 0;
      default: return false;
    }
  });
}

/** An entry the user has read on this phone. */
export type DiaryMark = Pick<DiaryEntry, "id" | "writtenAt">;
const MARKS = 30;

export function readDiaryMarks(raw: string | null): DiaryMark[] {
  try {
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is DiaryMark => typeof item?.id === "string" && typeof item.writtenAt === "string") : [];
  } catch {
    return [];
  }
}

/** The newest ones are enough: the home page only speaks of what was written since it was last looked at. */
export function addDiaryRead(marks: readonly DiaryMark[], mark: DiaryMark): DiaryMark[] {
  return [mark, ...marks.filter(item => item.id !== mark.id)].sort((a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt)).slice(0, MARKS);
}

/** The server counts every entry written since `since`; the ones already read here are no news. The newest one is, until it was read itself. */
export function withoutReadDiary(changes: HomeChanges, marks: readonly DiaryMark[]): HomeChanges {
  const read = marks.filter(mark => Date.parse(mark.writtenAt) > Date.parse(changes.since));
  return { ...changes, items: changes.items.flatMap(item => {
    if (item.kind !== "DIARY") return item;
    const count = Math.max(item.count - read.length, read.some(mark => mark.id === item.entryId) ? 0 : 1);
    return count > 0 ? { ...item, count } : [];
  }) };
}

export function homeChangeLabel(item: HomeChange, name?: string): string | undefined {
  switch (item.kind) {
    case "MESSAGES": return name
      ? (item.count === 1 ? `${name}给你发了消息` : `${name}给你发了 ${item.count} 条消息`)
      : `收到 ${item.count} 条消息`;
    case "DIARY": return name ? `${name}写了 ${item.count} 篇日记` : `${item.count} 篇新日记`;
    case "MEMORIES": return `${item.count} 条新记忆`;
    case "DRAFTS":
    case "POSTS":
    case "REACTIONS": return undefined;
  }
}

export function weekSummary(week: HomeWeek) {
  const lines: string[] = [];
  if (week.chatDays) lines.push(`这周你们聊了 ${week.chatDays} 天`);
  if (week.ownerMessages) lines.push(`你发了 ${week.ownerMessages} 条消息`);
  if (week.diaryEntries) lines.push(`小家多了 ${week.diaryEntries} 篇日记`);
  if (week.memoriesAdded) lines.push(`新增了 ${week.memoriesAdded} 条记忆`);
  return lines.length ? lines.join("，") + "。" : "";
}

export function hasWeekActivity(week: HomeWeek): boolean {
  return Boolean(week.diaryOpening || weekSummary(week));
}

export function recapIsVisible(top: number, height: number, offset: number, viewport: number): boolean {
  return height > 0 && viewport > 0 && top >= offset && top + height <= offset + viewport;
}
