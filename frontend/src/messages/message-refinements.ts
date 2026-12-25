import { HIDDEN_CHAT_TOOL_CONTENT, stripChatToolMarkup } from "../chat/chat-content.ts";

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear()
  && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function relativeMessageTime(value?: string | null, now = new Date()): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const clock = [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, "0")).join(":");
  if (sameDay(date, now)) return `今天 ${clock}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return `昨天 ${clock}`;
  const day = `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
  return date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()}年${day}`;
}

/** One row for the drafts of one companion that wait next to each other, and one for all likes of a post, where the latest stands. */
export function groupNotices<T extends { reviewSender?: string; likedPost?: string; readAt?: string | null }>(items: readonly T[]): T[][] {
  const groups: T[][] = [];
  const likes = new Map<string, T[]>();
  for (const item of items) {
    if (item.likedPost) {
      const group = likes.get(item.likedPost);
      if (group) group.push(item);
      else {
        likes.set(item.likedPost, [item]);
        groups.push(likes.get(item.likedPost)!);
      }
      continue;
    }
    const previous = groups.at(-1);
    const first = previous?.[0];
    if (previous && first && item.reviewSender && item.reviewSender === first.reviewSender && !item.readAt && !first.readAt) {
      previous.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups;
}

export function noticeSummary(item: object): string | undefined {
  for (const key of ["summary", "body"] as const) {
    const value = (item as Partial<Record<typeof key, unknown>>)[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const text = stripChatToolMarkup(value).trim().replace(/\s+/g, " ");
    return text || HIDDEN_CHAT_TOOL_CONTENT;
  }
}
