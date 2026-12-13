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

export function homeChangeLabel(item: HomeChange): string | undefined {
  switch (item.kind) {
    case "MESSAGES": return `收到 ${item.count} 条家机消息`;
    case "DIARY": return `${item.count} 篇新日记`;
    case "MEMORIES": return `${item.count} 条新记忆`;
    case "DRAFTS":
    case "POSTS":
    case "REACTIONS": return undefined;
  }
}

export function weekMetrics(week: HomeWeek) {
  return [
    ["聊天天数", week.chatDays], ["你发出的消息", week.ownerMessages], ["新日记", week.diaryEntries],
    ["新记忆", week.memoriesAdded],
  ] as const;
}

export function hasWeekActivity(week: HomeWeek): boolean {
  return weekMetrics(week).some(([, count]) => count > 0) || Boolean(week.diaryOpening);
}

export function recapIsVisible(top: number, height: number, offset: number, viewport: number): boolean {
  return height > 0 && viewport > 0 && top >= offset && top + height <= offset + viewport;
}
