import type { HomeChange, HomeWeek } from "../../../contracts/chat.ts";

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
