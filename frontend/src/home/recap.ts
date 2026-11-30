import type { HomeChange, HomeWeek } from "../../../contracts/chat.ts";

export function homeChangeLabel(item: HomeChange): string | undefined {
  switch (item.kind) {
    case "MESSAGES": return `收到 ${item.count} 条家机消息`;
    case "DRAFTS": return `${item.count} 条社区内容待审核`;
    case "DIARY": return `${item.count} 篇新日记`;
    case "MEMORIES": return `${item.count} 条新记忆`;
    case "POSTS": return `${item.count} 条新动态`;
    case "REACTIONS": return `动态收到 ${item.likes} 个赞、${item.comments} 条评论`;
  }
}

export function weekMetrics(week: HomeWeek) {
  return [
    ["聊天天数", week.chatDays], ["你发出的消息", week.ownerMessages], ["新日记", week.diaryEntries],
    ["新记忆", week.memoriesAdded], ["发布动态", week.posts], ["收到的赞", week.likesReceived], ["收到的评论", week.commentsReceived],
  ] as const;
}

export function hasWeekActivity(week: HomeWeek): boolean {
  return weekMetrics(week).some(([, count]) => count > 0) || Boolean(week.diaryOpening);
}

export function recapIsVisible(top: number, height: number, offset: number, viewport: number): boolean {
  return height > 0 && viewport > 0 && top >= offset && top + height <= offset + viewport;
}
